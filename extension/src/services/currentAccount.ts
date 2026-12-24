import { getCurrentDatabase } from '../utils/database';
import { authService } from './authService';

/** The workspace and user that cloud data belongs to. */
export function currentAccount(): string {
  const { userId, userAuth } = authService.getState();
  return `${userAuth?.tenant?.id ?? 0}:${userId ?? 0}`;
}

/** Without a user, such as after signing out, nothing in the cloud belongs to it. */
export const isAccount = (account?: string): account is string => !!account && !account.endsWith(':0');

/** To-dos in the cloud stay with the user, also in another workspace. */
export const currentUser = (): string => String(authService.getState().userId ?? 0);

/** The user of an account, see currentAccount. */
export const userOfAccount = (account: string): string => account.slice(account.indexOf(':') + 1);

/** Tells later whether the workspace, the user and the WhatsApp account are still the same. */
export function watchAccount(): () => boolean {
  const account = currentAccount();
  const database = getCurrentDatabase();
  return () => currentAccount() === account && getCurrentDatabase() === database;
}
