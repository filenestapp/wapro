import { getCurrentDatabase } from '../utils/database';
import { accountOf } from './account';
import { databaseOwner } from './accountDatabase';
import { authService } from './authService';

export { isAccount } from './account';

/** The workspace and user that cloud data belongs to. */
export function currentAccount(): string {
  const { userId, userAuth } = authService.getState();
  return accountOf({ user: { id: userId }, tenant: userAuth?.tenant });
}

/** Whose content a change is: the one that the database belongs to, also after signing out. */
export const changingAccount = (): string => databaseOwner() ?? currentAccount();

/** Tells later whether the workspace, the user and the WhatsApp account are still the same. */
export function watchAccount(): () => boolean {
  const account = currentAccount();
  const database = getCurrentDatabase();
  return () => currentAccount() === account && getCurrentDatabase() === database;
}
