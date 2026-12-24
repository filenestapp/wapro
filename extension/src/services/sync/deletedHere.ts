import { getCurrentDatabase } from '../../utils/database';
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

/** Whether a change of the record that was made on this device still has to reach the cloud. */
export async function changeWaits(entityType: string, id: string): Promise<boolean> {
  const account = currentAccount();
  return (await getCurrentDatabase().syncQueue.where('entityId').equals(id)
    .filter(item => item.operationType !== 'delete' && !item.refused && item.account === account && recordType(item.entityType) === recordType(entityType))
    .count()) > 0;
}
