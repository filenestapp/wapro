import type { StoredSession } from './auth/sessionStore';

// This file imports only types, so that everything here is there for any module from the beginning.

/** Setting: which account a database belongs to. Set once. */
export const DATABASE_OWNER_KEY = 'databaseOwner';
/** Setting, only in the first database of a number: the account that was connected last. */
export const LAST_ACCOUNT_KEY = 'lastAccount';
/** Setting in a new database until the person has closed the notice about it, see NewDatabaseNotice.jsx. */
export const STARTED_EMPTY_KEY = 'startedEmpty';
/** Since when the panel does not work for its account. */
export const LEFT_AT_KEY = 'leftAt';

/** The workspace and the user of a session as one text. What is saved for one account carries it. */
export const accountOf = ({ user, tenant }: { user?: Pick<StoredSession['user'], 'id'>; tenant?: { id: number } }): string =>
  `${tenant?.id ?? 0}:${user?.id ?? 0}`;

/** Without a user, such as after signing out, nothing in the cloud belongs to it. */
export const isAccount = (account?: string): account is string => !!account && !account.endsWith(':0');

/** Told when changes that waited for the sign-in belong to the seat that the server has answered with. */
const listeners = new Set<(from: string, to: string) => void>();
export const onAccountRenamed = (listener: (from: string, to: string) => void): void => { listeners.add(listener); };
export const accountRenamed = (from: string, to: string): void => listeners.forEach(listener => listener(from, to));
