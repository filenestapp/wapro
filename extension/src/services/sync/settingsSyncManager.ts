import { COMPANION_DRAFTS_KEY } from '../companionDrafts';
import type { DbSetting } from '../../types/whatsapp';
import { dbUtils, getCurrentDatabase } from '../../utils/database';
import { isGroupSyncKey, noteChoicesFailed, noteChoicesRead } from '../../utils/groupSync';
import { debugLogger } from '../../utils/debug';
import { authService } from '../authService';
import { remoteDataProvider } from '../dataProviders/remoteProvider';
import type { ModuleSyncResult } from '../appStartupManager';
import { isCloudSyncEnabled } from '../syncTimeManager';
import { watchDeletions } from './deletedHere';
import { STATE_PREFIX } from '../tagLinks/keys';
import { DATABASE_OWNER_KEY, LAST_ACCOUNT_KEY, LEFT_AT_KEY, STARTED_EMPTY_KEY } from '../account';

export interface SettingsSyncResult extends ModuleSyncResult {
  uploaded: number;
  downloaded: number;
  conflicts: number;
}
export interface SettingsSyncPlan {
  toUpload: DbSetting[];
  toDownload: DbSetting[];
  conflicts: number;
}

// These values control local sync bookkeeping and must not be synchronized as user preferences.
const LOCAL_ONLY_SETTING_KEYS = new Set([
  'blockedContactsRead',
  'blockedContactsTextRemoved',
  'cloudSyncEnabled',
  DATABASE_OWNER_KEY,
  LAST_ACCOUNT_KEY,
  STARTED_EMPTY_KEY,
  LEFT_AT_KEY,
  'cloudContactsLastSync',
  'cloudContactsLeftOut',
  'cloudMessagesLastSync',
  'cloudTodosLastSync',
  'cloudKnowledgeLastSync',
  'campaign_last_sync_time',
  'cloudCustomTagsLastSync',
  'cloudActionsLastSync',
  'cloudMediaLastSync',
  'cloudMediaPullCursor',
  'cloudMediaTagsLastSync',
  'cloudAIAnalysisReportsLastSync',
  'cloudAIPromptsLastSync',
  'cloudPluginsLastSync',
  'cloudCallLogsLastSync',
  'cloudTimeBasedRepliesLastSync',
  'chatListLastSync',
  'chatSyncTracking',
  COMPANION_DRAFTS_KEY,
  'sharedContent',
]);

// Database initialization creates these records before the first cloud pull.
// A bootstrap default must not overwrite an existing user preference on the server.
const BOOTSTRAP_DEFAULTS = new Map<string, unknown>([
  ['theme', 'system'],
  ['language', 'en'],
  ['autoSave', true],
  ['notificationsEnabled', true],
  ['messageDelay', 2000],
  ['batchSize', 100],
  ['syncBatchSize', 100],
]);

function isSyncableSetting(setting: Pick<DbSetting, 'key'>): boolean {
  return !LOCAL_ONLY_SETTING_KEYS.has(setting.key) && !setting.key.startsWith(STATE_PREFIX);
}

function getTimestamp(setting: Pick<DbSetting, 'updatedAt'>): number | null {
  if (!setting.updatedAt) {
    return null;
  }

  const timestamp = setting.updatedAt instanceof Date
    ? setting.updatedAt.getTime()
    : new Date(setting.updatedAt).getTime();

  return Number.isFinite(timestamp) ? timestamp : null;
}

/** The order of the keys does not count: the database of the server keeps them in its own. */
function valuesEqual(left: unknown, right: unknown): boolean {
  const sorted = (_key: string, value: unknown) => (value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value);
  return JSON.stringify(left, sorted) === JSON.stringify(right, sorted);
}

function isBootstrapDefault(setting: DbSetting): boolean {
  if (!BOOTSTRAP_DEFAULTS.has(setting.key)) {
    return false;
  }

  return valuesEqual(setting.value, BOOTSTRAP_DEFAULTS.get(setting.key));
}

/**
 * Build a deterministic plan for synchronizing user settings.
 * Server settings win over database bootstrap defaults and over what was copied from another account, which is never
 * uploaded; otherwise the newest
 * valid timestamp wins. A timestamp tie is resolved in favor of the server.
 */
export function planSettingsSync(
  remoteSettings: DbSetting[],
  localSettings: DbSetting[],
): SettingsSyncPlan {
  const remoteByKey = new Map(
    remoteSettings.filter(isSyncableSetting).map(setting => [setting.key, setting]),
  );
  const localByKey = new Map(
    localSettings.filter(isSyncableSetting).map(setting => [setting.key, setting]),
  );

  const toUpload: DbSetting[] = [];
  const toDownload: DbSetting[] = [];
  let conflicts = 0;

  for (const remote of remoteByKey.values()) {
    const local = localByKey.get(remote.key);
    if (!local) {
      toDownload.push(remote);
      continue;
    }

    if (valuesEqual(local.value, remote.value)) {
      continue;
    }

    conflicts += 1;

    if (local.copied || isBootstrapDefault(local)) {
      toDownload.push(remote);
      continue;
    }

    const localTimestamp = getTimestamp(local);
    const remoteTimestamp = getTimestamp(remote);

    if (localTimestamp !== null && (remoteTimestamp === null || localTimestamp > remoteTimestamp)) {
      toUpload.push(local);
    } else {
      toDownload.push(remote);
    }
  }

  for (const local of localByKey.values()) {
    if (!local.copied && !remoteByKey.has(local.key)) {
      toUpload.push(local);
    }
  }

  return { toUpload, toDownload, conflicts };
}

const ACCOUNT_CHANGED = 'The account has changed during the sync of its settings';

type Database = ReturnType<typeof getCurrentDatabase>;

/** Whether a setting is still as it was when the sync read it. The user may have changed it since. */
const isUnchanged = async (database: Database, key: string, before?: DbSetting): Promise<boolean> =>
  valuesEqual((await database.settings.get(key))?.value, before?.value);

/**
 * Saves the switches of the groups that are newer in the cloud, but none that the user has changed since `before` was
 * read. `askedAt` is when the cloud was asked.
 */
async function saveGroupChoices(database: Database, remote: DbSetting[], before: DbSetting[], askedAt: number): Promise<void> {
  const ofGroups = (settings: DbSetting[]) => settings.filter(({ key }) => isGroupSyncKey(key));
  const known = new Map(before.map(setting => [setting.key, setting]));
  const { toDownload } = planSettingsSync(ofGroups(remote), ofGroups(before));
  await database.transaction('rw', database.settings, async () => {
    for (const { key, value, updatedAt } of toDownload) {
      if (await isUnchanged(database, key, known.get(key))) await database.settings.put({ key, value, updatedAt });
    }
  });
  noteChoicesRead(database, askedAt);
}

/** Uploads the switch of a group. If the user changes it meanwhile, the cloud gets the last choice, whatever arrived first. */
async function uploadGroupChoice(database: Database, setting: DbSetting): Promise<boolean> {
  if (!(await isUnchanged(database, setting.key, setting))) return false; // that change is uploaded by itself
  for (let sent = setting; ;) {
    const { key, value, updatedAt } = await remoteDataProvider.settings.set(sent.key, sent.value, false);
    if (getCurrentDatabase() !== database) throw new Error(ACCOUNT_CHANGED);
    const changed = await database.transaction('rw', database.settings, async () => {
      if (await isUnchanged(database, key, sent)) {
        await database.settings.put({ key, value, updatedAt });
        return undefined;
      }
      const present = await database.settings.get(key);
      if (!present) return undefined;
      // Newer than what the cloud has just got. If it cannot be uploaded now, the next sync does it.
      const newer = { ...present, updatedAt: new Date(Math.max(Date.now(), (getTimestamp({ updatedAt }) ?? 0) + 1)) };
      await database.settings.put(newer);
      return newer;
    });
    if (!changed) return true;
    sent = changed;
  }
}

/**
 * For groupSync.ts: reads only the switches of the groups, and uploads nothing. Returns false if the cloud may not be
 * used. An answer that nobody waits for any more is not saved.
 */
export async function readGroupChoices(isWanted: () => boolean): Promise<boolean> {
  if (!authService.isAuthenticated() || !(await isCloudSyncEnabled())) return false;
  const database = getCurrentDatabase();
  const askedAt = Date.now();
  const before = await dbUtils.getSettings();
  const remote = await remoteDataProvider.settings.list(false);
  if (isWanted() && getCurrentDatabase() === database) await saveGroupChoices(database, remote, before, askedAt);
  return true;
}

/**
 * Synchronize settings in both directions using the server's updatedAt value
 * as the durable timestamp after each successful upload/download.
 */
export async function syncUserSettings(): Promise<SettingsSyncResult> {
  const database = getCurrentDatabase();
  const askedAt = Date.now();
  const deletedHere = watchDeletions('setting');
  const localSettings = await dbUtils.getSettings(); // before the cloud is asked, to see what the user changes meanwhile
  const remoteSettings = await remoteDataProvider.settings.list(false).catch(error => {
    if (getCurrentDatabase() === database) noteChoicesFailed();
    throw error;
  });
  if (getCurrentDatabase() !== database) throw new Error(ACCOUNT_CHANGED);
  const plan = planSettingsSync(remoteSettings, localSettings);
  // First, so that a setting that the server refuses does not hold up the groups.
  await saveGroupChoices(database, remoteSettings, localSettings, askedAt);

  let uploaded = 0;
  for (const localSetting of plan.toUpload) {
    if (isGroupSyncKey(localSetting.key)) {
      if (await uploadGroupChoice(database, localSetting)) uploaded += 1;
      continue;
    }
    const syncedSetting = await remoteDataProvider.settings.set(localSetting.key, localSetting.value, false);
    await dbUtils.bulkUpsertSettings([{
      key: syncedSetting.key,
      value: syncedSetting.value,
      updatedAt: syncedSetting.updatedAt,
    }]);
    uploaded += 1;
  }

  const known = new Set(localSettings.map(({ key }) => key));
  const toDownload: DbSetting[] = [];
  for (const setting of plan.toDownload) {
    if (known.has(setting.key) || !(await deletedHere(setting.key))) toDownload.push(setting);
  }
  // The groups are saved already.
  const others = toDownload.filter(({ key }) => !isGroupSyncKey(key));
  if (others.length > 0) {
    await dbUtils.bulkUpsertSettings(others.map(setting => ({
      key: setting.key,
      value: setting.value,
      updatedAt: setting.updatedAt,
    })));
  }

  const result: SettingsSyncResult = {
    status: 'succeeded',
    uploaded,
    downloaded: toDownload.length,
    conflicts: plan.conflicts,
  };
  debugLogger.log('[SettingsSync] Completed settings synchronization:', result);
  return result;
}
