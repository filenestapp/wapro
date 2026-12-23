import { authService } from './authService';

/** The workspace and user that cloud data belongs to. */
export function currentAccount(): string {
  const { userId, userAuth } = authService.getState();
  return `${userAuth?.tenant?.id ?? 0}:${userId ?? 0}`;
}

/** To-dos in the cloud stay with the user, also in another workspace. */
export const currentUser = (): string => String(authService.getState().userId ?? 0);
