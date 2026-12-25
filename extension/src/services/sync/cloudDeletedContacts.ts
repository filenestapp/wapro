import { currentAccount } from '../currentAccount';

/**
 * Contacts that the cloud has as deleted. WhatsApp still reports them, so they can be on this device. What the device
 * writes to them by itself is not sent, because the cloud would refuse it every time.
 */
let account = '';
let deleted = new Set<string>();

const ofThisAccount = (): Set<string> => {
  if (account !== currentAccount()) {
    account = currentAccount();
    deleted = new Set();
  }
  return deleted;
};

export const isDeletedInCloud = (id: string): boolean => ofThisAccount().has(id);

/** Call it with what the cloud answered, and the account that had asked. */
export function noteInCloud(askedBy: string, id: string, isDeleted: boolean): void {
  if (askedBy !== currentAccount()) return;
  if (isDeleted) ofThisAccount().add(id);
  else ofThisAccount().delete(id);
}
