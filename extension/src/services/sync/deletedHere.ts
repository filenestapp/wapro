import { getCurrentDatabase } from '../../utils/database';
import { isFilled, personFields } from '../../utils/database/hooks';
import type { DbSyncQueue } from '../../types/whatsapp';
import { currentAccount } from '../currentAccount';
import { recordType } from '../dataProviders/recordType';
import { nextStep, noteDeletion, wasDeletedAfter } from './todoSyncState';

const keyOf = (account: string, entityType: string, id: string) => `${account}:${recordType(entityType)}:${id}`;

/** Call the returned function when the request has ended and its result is stored. */
export const deletionStarts = (account: string, entityType: string, id: string): () => void =>
  noteDeletion(keyOf(account, entityType, id));

/**
 * Call it before asking the cloud for records. The result tells whether a record of the answer was deleted on this
 * device and the cloud did not know that yet, because the deletion waits, was refused or arrived after the question.
 * Such a record must not be added again. To-dos have their own check.
 */
export function watchDeletions(entityType: string): (id: string) => Promise<boolean> {
  const asked = nextStep();
  const account = currentAccount();
  const database = getCurrentDatabase();
  return async id => {
    const waiting = await database.syncQueue.where('entityId').equals(id)
      .filter(item => item.operationType === 'delete' && item.account === account && recordType(item.entityType) === recordType(entityType))
      .count();
    // Read last: a deletion that leaves the queue in between is noted here.
    return waiting > 0 || wasDeletedAfter(keyOf(account, entityType, id), asked);
  };
}
export type DeletedHere = ReturnType<typeof watchDeletions>;

/** When a record was last deleted on this device, whether or not the cloud is told. */
const deletedAt = new Map<string, number>();

export const noteDeletedHere = (account: string, entityType: string, id: string) => { deletedAt.set(keyOf(account, entityType, id), nextStep()); };

/** Tells later whether the record was deleted on this device since the call. */
export function watchDeletion(account: string, entityType: string, id: string): () => boolean {
  const started = nextStep();
  return () => (deletedAt.get(keyOf(account, entityType, id)) ?? 0) > started;
}

/** The fields of the changes that are being saved and sent, by record. */
const changing = new Map<string, string[][]>();

/** Call it before the change is saved on this device, and the returned function when it has arrived or waits in the queue. */
export function changeStarts(account: string, entityType: string, id: string, fields: string[] = []): () => void {
  const key = keyOf(account, entityType, id);
  changing.set(key, [...(changing.get(key) ?? []), fields]);
  return () => {
    const rest = changing.get(key)!.filter(change => change !== fields);
    if (rest.length > 0) changing.set(key, rest);
    else changing.delete(key);
  };
}

const waitingFor = (account: string, entityType: string) => (item: DbSyncQueue) =>
  item.operationType !== 'delete' && !item.refused && item.account === account && recordType(item.entityType) === recordType(entityType);

/** Whether a change of the record that was made on this device still has to reach the cloud. */
export async function changeWaits(entityType: string, id: string): Promise<boolean> {
  const account = currentAccount();
  // In this order: a change is in the queue before it ends here.
  return changing.has(keyOf(account, entityType, id))
    || (await getCurrentDatabase().syncQueue.where('entityId').equals(id).filter(waitingFor(account, entityType)).count()) > 0;
}

/** Whether the cloud has refused a change of the record that was made on this device. */
export async function changeIsRefused(entityType: string, id: string): Promise<boolean> {
  const account = currentAccount();
  return (await getCurrentDatabase().syncQueue.where('entityId').equals(id)
    .filter(item => !!item.refused && item.account === account && recordType(item.entityType) === recordType(entityType)).count()) > 0;
}

/** The fields that other changes of a contact send later. */
export async function waitingFields(id: string, sent?: object): Promise<string[]> {
  // In this order: a change is in the queue before it ends here.
  const direct = (changing.get(keyOf(currentAccount(), 'contact', id)) ?? []).flat();
  const items = await getCurrentDatabase().syncQueue.where('entityId').equals(id).filter(waitingFor(currentAccount(), 'contact')).toArray();
  // A tag that is renamed everywhere is one of the former tags.
  const fields = items.filter(({ payload }) => !payload?.keepDeleted).flatMap(({ operationType, payload }) =>
    // A contact that was added by hand is sent with all that was typed.
    (operationType !== 'create' ? Object.keys(payload?.payload ?? {})
      : payload?.contactInfo?.isManual ? personFields(payload.customData).filter(field => isFilled(payload.customData[field])) : []));
  return [...new Set([...direct, ...fields])].filter(field => !(field in (sent ?? {})));
}

/** The same as `changeWaits` for all records of a type. */
export async function waitingChanges(entityType: string): Promise<(id: string) => boolean> {
  const account = currentAccount();
  const sending = new Set(changing.keys());
  const queued = await getCurrentDatabase().syncQueue.filter(waitingFor(account, entityType)).toArray();
  const ids = new Set(queued.map(({ entityId }) => entityId));
  return id => ids.has(id) || sending.has(keyOf(account, entityType, id));
}
