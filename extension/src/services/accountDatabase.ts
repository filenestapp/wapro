import { closeUserDatabase, getCurrentDatabase, getDatabaseForUser, initializeDatabase } from '../utils/database';
import { debugLogger } from '../utils/debug';
import type { WAProDatabase } from '../utils/database/schema';
import { DATABASE_OWNER_KEY, LAST_ACCOUNT_KEY, STARTED_EMPTY_KEY, accountOf, accountRenamed, isAccount } from './account';
import { setCover } from './access';
import { reloadDone } from './auth/reloadOnce';
import { readSession, readSignIn, remove, sessionKey, signInKey, type StoredSession } from './auth/sessionStore';

/**
 * Which database belongs to which account. A page works with one database. Another account needs a reload, see
 * accountSwitch.ts.
 */

const owners = new WeakMap<WAProDatabase, string>();
let openedFor: string | null = null;
/** Another number was open before, until the new one could be opened. */
let leftNumber = false;

/** The database of the account cannot be opened. */
export class AccountDatabaseError extends Error {
  constructor(readonly reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason));
  }
}

const nameFor = (number: string, account: string) => `${number}-${account.replace(':', '-')}`;

/** The account that the open database belongs to, as far as this page knows. Undefined until the first one is connected. */
export const databaseOwner = (): string | undefined => owners.get(getCurrentDatabase());

/** Asks the database if it has no owner yet: another tab may have connected the first account. */
export async function readOwner(): Promise<string | undefined> {
  if (openedFor === null || !waitsForOwner()) return databaseOwner();
  const database = getCurrentDatabase();
  try {
    const owner = (await database.settings.get(DATABASE_OWNER_KEY))?.value;
    if (owner) owners.set(database, owner);
    return owner;
  } catch (error) {
    debugLogger.warn('The owner of the database was not read:', error);
    return undefined;
  }
}

/** Whether the next account that is connected gets what is in the open database. */
export const waitsForOwner = (): boolean => databaseOwner() === undefined;

/** Whether the open database is one of this WhatsApp number. */
export function isDatabaseOf(number: string): boolean {
  const { name } = getCurrentDatabase();
  return name === `WAProDatabase-${number}` || name.startsWith(`WAProDatabase-${number}-`);
}

/** Whether the account cannot work with what is open now. */
export function needsAnotherDatabase(session: Pick<StoredSession, 'user' | 'tenant'>): boolean {
  const owner = openedFor === null ? undefined : databaseOwner();
  return owner !== undefined && owner !== accountOf(session);
}

/** Opens the database of the account that is connected to the number, else of the last one. */
export async function openDatabaseFor(number: string): Promise<void> {
  if (openedFor === number) return;
  if (openedFor !== null) {
    leftNumber = true;
    await closeOpenDatabase();
  }
  await initializeDatabase(number);
  const first = getCurrentDatabase();
  const [owner, last, language, theme] = (await first.settings.bulkGet([DATABASE_OWNER_KEY, LAST_ACCOUNT_KEY, 'language', 'theme'])).map(row => row?.value);
  const session = readSession(number);
  const account = session ? accountOf(session) : last;
  if (owner && isAccount(account) && account !== owner) {
    await closeUserDatabase(number);
    try {
      await initializeDatabase(nameFor(number, account), { copied: { ...(language && { language }), ...(theme && { theme }) } });
      if (!(await getCurrentDatabase().settings.get(DATABASE_OWNER_KEY))) {
        await getCurrentDatabase().settings.put({ key: STARTED_EMPTY_KEY, value: true, updatedAt: new Date() });
      }
      await setOwner(account);
    } catch (error) {
      throw new AccountDatabaseError(error);
    }
  } else if (owner) {
    owners.set(first, owner);
  }
  openedFor = number;
  // It was about an account of the other number.
  if (leftNumber) setCover(null);
  leftNumber = false;
  // The panel is covered while another account is being connected.
  const signIn = readSignIn(number);
  if (signIn && needsAnotherDatabase(signIn)) setCover('CONNECTING');
}

/** Signs out after an `AccountDatabaseError`. The next start opens the first database again. */
export async function leaveAccountDatabase(number: string): Promise<void> {
  remove(signInKey(number));
  remove(sessionKey(number));
  reloadDone();
  try {
    await getDatabaseForUser(number).settings.delete(LAST_ACCOUNT_KEY);
  } finally {
    await closeUserDatabase(number);
  }
}

/** For another WhatsApp number, and for tests. */
export async function closeOpenDatabase(): Promise<void> {
  openedFor = null;
  const { name } = getCurrentDatabase();
  await closeUserDatabase(name.slice('WAProDatabase-'.length));
}

/**
 * The server has connected the account to the number. Takes the open database for it if that has no owner yet. Returns
 * whether the account can go on in this page. `signedInAs`: the server may answer with another seat of the workspace.
 */
export async function claimDatabase(number: string, account: string, signedInAs = account): Promise<boolean> {
  // The panel opens it before anything else, see App.tsx.
  if (openedFor === null) return true;
  if (openedFor !== number) throw new Error('The open database belongs to another WhatsApp number');
  const owner = databaseOwner() ?? await setOwner(account, signedInAs);
  if (owner !== account) return false;
  await saveLastAccount(number, account);
  return true;
}

/** Takes the open database for the account. Returns the owner, which is another one if that was faster, for example in another tab. */
export async function setOwner(account: string, signedInAs = account): Promise<string> {
  const database = getCurrentDatabase();
  let dropped = 0;
  const owner = await database.transaction('rw', database.settings, database.syncQueue, async () => {
    const saved = (await database.settings.get(DATABASE_OWNER_KEY))?.value;
    if (saved) return saved as string;
    await database.settings.put({ key: DATABASE_OWNER_KEY, value: account, updatedAt: new Date() });
    if (signedInAs !== account) await database.syncQueue.filter(change => change.account === signedInAs).modify({ account });
    // Nobody could send them any more.
    dropped = await database.syncQueue.filter(change => change.account !== account).delete();
    return account;
  });
  if (dropped > 0) debugLogger.warn(`${dropped} waiting changes do not belong to the owner of the database and were removed`);
  owners.set(database, owner);
  if (owner === account && signedInAs !== account) accountRenamed(signedInAs, account);
  return owner;
}

/** Only a choice for the next start, so a failure is no reason to stop. */
export async function saveLastAccount(number: string, account: string): Promise<void> {
  try {
    const open = getCurrentDatabase();
    const first = getDatabaseForUser(number);
    try {
      if ((await first.settings.get(LAST_ACCOUNT_KEY))?.value !== account) {
        await first.settings.put({ key: LAST_ACCOUNT_KEY, value: account, updatedAt: new Date() });
      }
    } finally {
      if (first !== open) await closeUserDatabase(number);
    }
  } catch (error) {
    debugLogger.warn('The last account was not saved:', error);
  }
}
