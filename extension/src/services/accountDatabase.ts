import { closeUserDatabase, getCurrentDatabase, getDatabaseForUser, initializeDatabase } from '../utils/database';
import { debugLogger } from '../utils/debug';
import type { WAProDatabase } from '../utils/database/schema';
import { accountOf, isAccount } from './account';
import { setCover } from './access';
import { readSession, readSignIn, type StoredSession } from './auth/sessionStore';

/**
 * Which database belongs to which account. A page works with one database. Another account needs a reload, see
 * accountSwitch.ts.
 */

/** Which account a database belongs to. Set once. */
export const DATABASE_OWNER_KEY = 'databaseOwner';
/** Only in the first database of a number: the account that was connected last. */
export const LAST_ACCOUNT_KEY = 'lastAccount';
/** In a new database until the person has closed the notice about it, see NewDatabaseNotice.jsx. */
export const STARTED_EMPTY_KEY = 'startedEmpty';

const owners = new WeakMap<WAProDatabase, string>();
let openedFor: string | null = null;

const nameFor = (number: string, account: string) => `${number}-${account.replace(':', '-')}`;

/** The account that the open database belongs to. Undefined until the first one is connected. */
export const databaseOwner = (): string | undefined => owners.get(getCurrentDatabase());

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
  if (openedFor !== null) await closeOpenDatabase();
  await initializeDatabase(number);
  const first = getCurrentDatabase();
  const [owner, last, language, theme] = (await first.settings.bulkGet([DATABASE_OWNER_KEY, LAST_ACCOUNT_KEY, 'language', 'theme'])).map(row => row?.value);
  const session = readSession(number);
  const account = session ? accountOf(session) : last;
  if (owner && isAccount(account) && account !== owner) {
    await closeUserDatabase(number);
    await initializeDatabase(nameFor(number, account), { defaults: { ...(language && { language }), ...(theme && { theme }) } });
    if (!(await getCurrentDatabase().settings.get(DATABASE_OWNER_KEY))) {
      await getCurrentDatabase().settings.put({ key: STARTED_EMPTY_KEY, value: true, updatedAt: new Date() });
    }
    await setOwner(account);
  } else if (owner) {
    owners.set(first, owner);
  }
  openedFor = number;
  // The panel is covered while another account is being connected.
  const signIn = readSignIn(number);
  if (signIn && needsAnotherDatabase(signIn)) setCover('CONNECTING');
}

/** For another WhatsApp number, and for tests. */
export async function closeOpenDatabase(): Promise<void> {
  openedFor = null;
  const { name } = getCurrentDatabase();
  await closeUserDatabase(name.slice('WAProDatabase-'.length));
}

/**
 * The server has connected the account to the number. Takes the open database for it if that has no owner yet. Returns
 * whether the account can go on in this page.
 */
export async function claimDatabase(number: string, account: string): Promise<boolean> {
  // The panel opens it before anything else, see App.tsx.
  if (openedFor === null) return true;
  if (openedFor !== number) throw new Error('The open database belongs to another WhatsApp number');
  const owner = databaseOwner() ?? await setOwner(account);
  if (owner !== account) return false;
  await saveLastAccount(number, account);
  return true;
}

/** Takes the open database for the account. Returns the owner, which is another one if that was faster, for example in another tab. */
export async function setOwner(account: string): Promise<string> {
  const database = getCurrentDatabase();
  let dropped = 0;
  const owner = await database.transaction('rw', database.settings, database.syncQueue, async () => {
    const saved = (await database.settings.get(DATABASE_OWNER_KEY))?.value;
    if (saved) return saved as string;
    await database.settings.put({ key: DATABASE_OWNER_KEY, value: account, updatedAt: new Date() });
    // Nobody could send them any more.
    dropped = await database.syncQueue.filter(change => change.account !== account).delete();
    return account;
  });
  if (dropped > 0) debugLogger.warn(`${dropped} waiting changes do not belong to the owner of the database and were removed`);
  owners.set(database, owner);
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
