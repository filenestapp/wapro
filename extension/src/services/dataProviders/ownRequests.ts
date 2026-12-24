import { getCurrentDatabase } from '../../utils/database';
import { APIError } from '../apiClient';
import { currentAccount } from '../currentAccount';

/**
 * Call it before the first request or read of a change, and call the result before every write that follows. The
 * workspace can change in between, also with the same database, and the rest would be written to the other one.
 */
export function sameAccount(): () => void {
  const account = currentAccount();
  const database = getCurrentDatabase();
  return () => {
    if (currentAccount() !== account || getCurrentDatabase() !== database) throw new Error('The account changed');
  };
}

const keyOf = (record: any) => record.id ?? record.key;

/** Send records one by one. One that the server does not accept does not keep the others from being sent. */
export async function sendEach<T>(records: T[], send: (record: T, still: () => void) => Promise<unknown>): Promise<void> {
  const still = sameAccount();
  const refused: unknown[] = [];
  let reason: APIError | undefined;
  for (const record of records) {
    still();
    try {
      await send(record, still);
    } catch (error) {
      // Only the content of this record. Everything else would also happen to the next one.
      if (!(error instanceof APIError) || ![400, 409, 413, 422].includes(error.status)) throw error;
      refused.push(keyOf(record));
      reason = error;
    }
  }
  if (reason) throw Object.assign(new APIError(reason.message, reason.status, reason.code, reason.data, false), { refused });
}

const listIn = (payload: any) => Object.keys(payload ?? {}).find(field => Array.isArray(payload[field]));

/** What is left of a change of many records after `sendEach` failed with this error. */
export function onlyRefused(payload: any, error: unknown): any {
  const refused = (error as { refused?: unknown[] })?.refused;
  const field = refused && listIn(payload);
  return field ? { ...payload, [field]: payload[field].filter((record: any) => refused.includes(keyOf(record))) } : payload;
}

/** How many records a change is about. */
export const sizeOf = (operationType: string, payload: any): number => {
  const field = operationType === 'bulkUpsert' && listIn(payload);
  return field ? payload[field].length : 1;
};
