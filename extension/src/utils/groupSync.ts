import { dbUtils, getCurrentDatabase } from './database';
import { groupsOfMessage, isGroupId } from './groupIds';

/**
 * The messages of a group stay on this device unless the user switched the group on. One setting per group, so that
 * two devices that change different groups do not undo each other's choice.
 */
export interface GroupSync {
  on: boolean;
  /** Seconds. When it was switched on: only what came in since then is uploaded. */
  since?: number;
}

const KEY_PREFIX = 'groupSync:';

export const groupSyncKey = (groupId: string): string => KEY_PREFIX + groupId;
export const isGroupSyncKey = (key: string): boolean => key.startsWith(KEY_PREFIX);

type Settings = Array<{ key: string; value?: any }>;
const groupsWith = (settings: Settings, on: boolean) => new Set(settings
  .filter(({ key, value }) => isGroupSyncKey(key) && value?.on === on).map(({ key }) => key.slice(KEY_PREFIX.length)));

/** The groups that are switched on, from all settings. */
export const syncedGroupsOf = (settings: Settings): Set<string> => groupsWith(settings, true);

/** The groups that were switched on once, and are off now. Their older messages can still be in the cloud. */
export const formerGroupsOf = (settings: Settings): Set<string> => groupsWith(settings, false);

type Database = ReturnType<typeof getCurrentDatabase>;

/** So long the choices of other devices may be unknown here. */
const FRESH_MS = 5 * 60_000;
/** So long an upload waits for them. */
export const CHOICES_WAIT_MS = 15_000;
const PAUSE_AFTER_FAILURE_MS = 60_000;

/**
 * When the choices were last read from the cloud, and into which database. The user may have switched a group off on
 * another device, so no group is uploaded with choices that are older than FRESH_MS or could not be read.
 */
let read: { database: Database; at: number } | undefined;
let pausedUntil = 0;
/** `askedAt`: what was changed elsewhere after that is not known here. */
export const noteChoicesRead = (database: Database, askedAt = Date.now()): void => {
  if (read?.database !== database || read.at < askedAt) read = { database, at: askedAt };
  pausedUntil = 0;
};
export const forgetChoices = (): void => {
  read = undefined;
  pausedUntil = 0;
};
/** The next try is a while later, so that not every message asks again and waits. */
export const noteChoicesFailed = (): void => {
  read = undefined;
  pausedUntil = Date.now() + PAUSE_AFTER_FAILURE_MS;
};
const areChoicesFresh = (): boolean => read?.database === getCurrentDatabase() && Date.now() - read.at < FRESH_MS;

let asking: { database: Database; result: Promise<boolean> } | undefined;

/** Reads the choices from the cloud. After a while it is given up, so that a later try asks again. */
async function askCloud(database: Database): Promise<boolean> {
  if (Date.now() < pausedUntil) return false;
  let isWaiting = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Loaded late, because settingsSyncManager.ts itself needs this file.
  const answer = import('../services/sync/settingsSyncManager').then(({ readGroupChoices }) => readGroupChoices(() => isWaiting));
  const mayAsk = await Promise.race([
    answer.catch(() => true),
    new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), CHOICES_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  isWaiting = false;
  if (areChoicesFresh()) return true;
  // Signed out or without Cloud Sync nothing has failed.
  if (mayAsk && getCurrentDatabase() === database) noteChoicesFailed();
  return false;
}

/** Returns whether the choices are up to date, after reading them again if needed. All who ask at the same time share one request. */
async function refreshChoices(): Promise<boolean> {
  if (areChoicesFresh()) return true;
  const database = getCurrentDatabase();
  if (asking?.database !== database) {
    const run = { database, result: askCloud(database).finally(() => { if (asking === run) asking = undefined; }) };
    asking = run;
  }
  return asking!.result;
}

const stateOf = (groupId: string): Promise<GroupSync | null> => dbUtils.getSetting(groupSyncKey(groupId), null);

/** The time in seconds from which the messages of a chat may be uploaded, or null if they stay on this device. */
export async function uploadsFrom(chatId?: string): Promise<number | null> {
  if (!isGroupId(chatId)) return 0;
  // Only for a group that is switched on here it matters what other devices say.
  if ((await stateOf(chatId!))?.on !== true || !(await refreshChoices())) return null;
  const state = await stateOf(chatId!);
  return state?.on === true && Number(state.since) > 0 ? Number(state.since) : null;
}

/** Whether a group is switched on here, but stays on this device until the choices of other devices can be read. */
export const isChoiceUnsure = async (chatId?: string): Promise<boolean> =>
  isGroupId(chatId) && !areChoicesFresh() && (await stateOf(chatId!))?.on === true;

/** Whether the messages of a chat stay on this device because it is a group that is not switched on. */
export const isGroupOff = async (chatId?: string): Promise<boolean> => (await uploadsFrom(chatId)) === null;

/** Whether something from that time may be uploaded. Without a known time nothing of a group is. */
export const isSince = (from: number | null, timestamp?: number): boolean =>
  from === 0 || (from !== null && Number(timestamp) >= from);

/** Whether a message, or its file, may be uploaded as far as groups are concerned. */
export async function mayUpload({ chatId, messageId, timestamp }: { chatId?: string; messageId?: string; timestamp?: number }): Promise<boolean> {
  for (const group of groupsOfMessage(chatId, messageId)) {
    if (!isSince(await uploadsFrom(group), timestamp)) return false;
  }
  return true;
}
