import { debugLogger } from './debug';
import type { WAProDatabase } from './database/schema';

/**
 * Crash Logger - Captures fatal errors that cause white screens
 *
 * Registers global error handlers early (before DB init).
 * Buffers errors in memory, then flushes to IndexedDB once DB is ready.
 * Also reports to the server via apiClient if available.
 */

interface CrashEntry {
  type: 'js_error' | 'promise_rejection' | 'react_error';
  message: string;
  stack?: string;
  source?: string;
  lineno?: number;
  colno?: number;
  url?: string;
  timestamp: string;
  userAgent: string;
}

// In-memory buffer for errors before DB is ready
const buffer: CrashEntry[] = [];
let flushFn: ((entries: CrashEntry[]) => Promise<void>) | null = null;

const MAX_BUFFER = 50;
const MAX_DB_RECORDS = 200;

function createEntry(
  type: CrashEntry['type'],
  message: string,
  extra?: Partial<CrashEntry>
): CrashEntry {
  return {
    type,
    message,
    timestamp: new Date().toISOString(),
    userAgent: navigator.userAgent,
    ...extra,
  };
}

function push(entry: CrashEntry) {
  // Always log to console
  console.error('[CrashLogger]', entry.type, entry.message, entry.stack || '');

  if (buffer.length >= MAX_BUFFER) {
    buffer.shift();
  }
  buffer.push(entry);

  // If flush is ready, flush immediately
  if (flushFn) {
    const entries = buffer.splice(0, buffer.length);
    flushFn(entries).catch(() => {});
  }
}

/**
 * Initialize global error handlers. Call as early as possible (main.tsx).
 */
export function initCrashLogger() {
  window.addEventListener('error', (event) => {
    push(
      createEntry('js_error', event.message, {
        stack: event.error?.stack,
        source: event.filename,
        lineno: event.lineno,
        colno: event.colno,
      })
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : JSON.stringify(reason);

    push(
      createEntry('promise_rejection', message, {
        stack: reason instanceof Error ? reason.stack : undefined,
      })
    );
  });

  debugLogger.log('[CrashLogger] Global error handlers registered');
}

/**
 * Call after database is initialized. Flushes buffered errors to IndexedDB.
 */
export async function attachCrashLoggerToDB(
  db: Pick<WAProDatabase, 'logs'>,
  recentLog?: (type: 'info' | 'warning' | 'error', message: string, data?: any) => Promise<void>
) {
  flushFn = async (entries: CrashEntry[]) => {
    try {
      for (const entry of entries) {
        if (recentLog) {
          await recentLog('error', `[Crash] ${entry.type}: ${entry.message}`, {
            stack: entry.stack,
            source: entry.source,
            lineno: entry.lineno,
            colno: entry.colno,
            url: entry.url,
            crashedAt: entry.timestamp,
          });
        } else {
          await db.logs.add({
            type: 'error',
            message: `[Crash] ${entry.type}: ${entry.message}`,
            data: {
              stack: entry.stack,
              source: entry.source,
              lineno: entry.lineno,
              colno: entry.colno,
              url: entry.url,
              crashedAt: entry.timestamp,
            },
            timestamp: new Date(entry.timestamp),
          });
        }
      }

      // Prune old records
      const count = await db.logs.count();
      if (count > MAX_DB_RECORDS) {
        const oldestKeys = await db.logs.orderBy('timestamp').limit(count - MAX_DB_RECORDS).primaryKeys();
        await db.logs.bulkDelete(oldestKeys);
      }
    } catch (err) {
      debugLogger.error('[CrashLogger] Failed to flush:', err);
    }
  };

  // Flush any buffered errors
  if (buffer.length > 0) {
    const entries = buffer.splice(0, buffer.length);
    await flushFn(entries);
  }

  debugLogger.log('[CrashLogger] Attached to database, flushed buffer');
}
