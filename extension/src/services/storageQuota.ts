import { MAX_FILE_BYTES, STORAGE_CHANGED_EVENT } from '../config/uploadLimits';
import { APIError } from './apiClient';
import { authService } from './authService';
import {
  cacheSubscriptionSnapshot, getCachedSubscriptionSnapshot, rereadPlan, type SubscriptionSnapshot,
} from './billingService';

const REMINDER_KEY = 'wapro-storage-reminder';
const REREAD_MS = 10 * 60_000; // while files wait for room
const REFRESH_MS = 5_000; // several files that change together need one answer
const ROOM_AGAIN = 0.9; // of the storage: below it, the next full storage is news

const usageOf = (snapshot: SubscriptionSnapshot) => ({
  used: snapshot.storageUsedBytes ?? 0,
  limit: snapshot.storageLimitMb * 1024 * 1024,
});

/** The snapshot of the signed-in workspace, if its plan has cloud storage and it says how much is used. */
function readSnapshot(): SubscriptionSnapshot | null {
  const snapshot = getCachedSubscriptionSnapshot();
  return snapshot && 'tenantId' in snapshot && typeof snapshot.storageUsedBytes === 'number' &&
    snapshot.features?.cloud_media !== false &&
    snapshot.tenantId === authService.getState().userAuth?.tenant?.id ? snapshot : null;
}

/** The free storage in bytes. Without a known use the server decides. */
export function storageRoom(): number {
  const snapshot = readSnapshot();
  if (!snapshot) return Infinity;
  const { used, limit } = usageOf(snapshot);
  return Math.max(0, limit - used);
}

/** Whether a file may fit into the storage. A file of unknown size may, as long as there is any room. */
export const hasStorageRoom = (bytes = 0, room = storageRoom()): boolean => room > 0 && bytes <= room;

const storageFull = (used: number, limit: number) => new APIError('The cloud storage has no room for this file.', 402,
  'STORAGE_LIMIT_REACHED', { usedBytes: used, limitBytes: limit }, false);

/** Offers an upgrade once. The next time is after there was room again, or with another limit. */
export function remindStorageFull(): void {
  const snapshot = readSnapshot();
  if (!snapshot) return;
  const { used, limit } = usageOf(snapshot);
  const reminder = `${snapshot.tenantId}:${limit}`;
  if (localStorage.getItem(REMINDER_KEY) === reminder) return;
  localStorage.setItem(REMINDER_KEY, reminder);
  storageFull(used, limit).dispatchErrorEvent({ includeApiError: false });
}

/** Throws for a file of a chat that the server would refuse. One that it may have already needs no room. */
export function assertUploadable(bytes: number, known = false): void {
  if (bytes > MAX_FILE_BYTES) {
    throw new APIError('The file is too large.', 413, 'FILE_TOO_LARGE', { limitBytes: MAX_FILE_BYTES }, false);
  }
  const snapshot = readSnapshot();
  if (known || !snapshot || hasStorageRoom(bytes)) return;
  remindStorageFull();
  const { used, limit } = usageOf(snapshot);
  throw storageFull(used, limit);
}

const refusedSizes = new Map<string, number>();
/** The size of a chat's file that was too large or had no room. WhatsApp does not always know it before the download. */
export function takeRefusedSize(messageId: string): number | undefined {
  const bytes = refusedSizes.get(messageId);
  refusedSizes.delete(messageId);
  return bytes;
}

/** Notes the size of a chat's file that was refused, and takes the storage use from the answer of the server. */
export function noteStorageRefusal(error: unknown, messageId?: string, bytes?: number): void {
  if (!(error instanceof APIError) || !['STORAGE_LIMIT_REACHED', 'FILE_TOO_LARGE'].includes(String(error.code))) return;
  if (messageId && bytes) refusedSizes.set(messageId, bytes);
  if (error.code !== 'STORAGE_LIMIT_REACHED') return;
  const { usedBytes, limitBytes } = error.data ?? {};
  const snapshot = getCachedSubscriptionSnapshot();
  if (!snapshot || !('tenantId' in snapshot) || typeof usedBytes !== 'number' || typeof limitBytes !== 'number' ||
      snapshot.tenantId !== authService.getState().userAuth?.tenant?.id) return;
  cacheSubscriptionSnapshot({ ...snapshot, storageUsedBytes: usedBytes, storageLimitMb: limitBytes / 1024 / 1024 });
  remindStorageFull();
}

let lastRead = 0;
/** Asks the server from time to time whether there is room again. */
export async function rereadStorage(): Promise<void> {
  if (Date.now() - lastRead < REREAD_MS) return;
  lastRead = Date.now();
  await rereadPlan();
}

let refresh: ReturnType<typeof setTimeout> | undefined;

if (typeof window !== 'undefined') {
  window.addEventListener(STORAGE_CHANGED_EVENT, () => {
    refresh ??= setTimeout(() => {
      refresh = undefined;
      if (authService.isAuthenticated()) void rereadPlan();
    }, REFRESH_MS);
  });
  window.addEventListener('billing:subscription-updated', () => {
    const reminder = localStorage.getItem(REMINDER_KEY);
    const snapshot = reminder && readSnapshot();
    if (!snapshot) return;
    const { used, limit } = usageOf(snapshot);
    if (used < limit * ROOM_AGAIN || reminder !== `${snapshot.tenantId}:${limit}`) localStorage.removeItem(REMINDER_KEY);
  });
}
