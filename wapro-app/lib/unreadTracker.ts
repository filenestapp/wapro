const STORAGE_PREFIX = 'wapro_last_seen_';

function getKey(chatId: string): string {
  return `${STORAGE_PREFIX}${chatId}`;
}

export function markAsRead(chatId: string, timestamp?: number): void {
  const ts = timestamp || Math.floor(Date.now() / 1000);
  try {
    localStorage.setItem(getKey(chatId), String(ts));
  } catch {}
}

export function getLastSeen(chatId: string): number {
  try {
    const val = localStorage.getItem(getKey(chatId));
    return val ? parseInt(val, 10) : 0;
  } catch {
    return 0;
  }
}

export function hasUnread(chatId: string, previewTimestamp: number): boolean {
  if (!previewTimestamp || previewTimestamp <= 0) return false;
  const lastSeen = getLastSeen(chatId);
  return previewTimestamp > lastSeen;
}

export function markAllAsRead(chatIds: string[]): void {
  const ts = Math.floor(Date.now() / 1000);
  chatIds.forEach(id => markAsRead(id, ts));
}
