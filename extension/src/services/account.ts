import type { StoredSession } from './auth/sessionStore';

/** The workspace and the user of a session as one text. What is saved for one account carries it. */
export const accountOf = ({ user, tenant }: { user?: Pick<StoredSession['user'], 'id'>; tenant?: { id: number } }): string =>
  `${tenant?.id ?? 0}:${user?.id ?? 0}`;

/** Without a user, such as after signing out, nothing in the cloud belongs to it. */
export const isAccount = (account?: string): account is string => !!account && !account.endsWith(':0');
