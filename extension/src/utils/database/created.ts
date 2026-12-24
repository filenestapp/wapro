import type { WAProDatabase } from './schema';

// Without other imports, because services register here while the modules are still loading.
const databases = new Set<WAProDatabase>();
const listeners: Array<(db: WAProDatabase) => void> = [];

/** Call this for every user database, also for those that exist already. */
export function onDatabaseCreated(listener: (db: WAProDatabase) => void): void {
  listeners.push(listener);
  databases.forEach(listener);
}

export function databaseCreated(db: WAProDatabase): void {
  databases.add(db);
  listeners.forEach(listener => listener(db));
}

export function databaseClosed(db: WAProDatabase): void {
  databases.delete(db);
}
