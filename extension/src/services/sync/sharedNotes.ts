import type { Table } from 'dexie';
import { getCurrentDatabase } from '../../utils/database';
import { onDatabaseCreated } from '../../utils/database/created';
import type { WAProDatabase } from '../../utils/database/schema';
import { debugLogger } from '../../utils/debug';
import { currentAccount, isAccount, watchAccount } from '../currentAccount';
import { normalizeKnowledgeTitle } from './knowledgeConfigMerge';

/*
 * What this device knows about the content of the shared configuration:
 * - What the configuration gave it, for each account. An item in it that is missing now was deleted by that account.
 * - What the user turned on or off. A row alone does not tell whether the user or an administrator decided its state.
 */

export type Kind = 'messages' | 'todos' | 'actions' | 'plugins' | 'knowledge';
/** By ID, whether an item was on in the shared configuration. To-dos: 'given' or 'removed'. Knowledge: see applySharedKnowledge. */
export type Given = Record<string, string>;

interface Notes {
  given: Record<string, Partial<Record<Kind, Given>>>;
  /** The account that decided the rows of a kind last. Accounts on the same number share the rows. */
  last: Partial<Record<Kind, string>>;
}

/** Only on this device, see settingsSyncManager.ts. */
const KEY = 'sharedContent';

/** Notes about deletions that are being written. */
const writing = new Set<Promise<void>>();

async function readNotes(database: WAProDatabase): Promise<Notes> {
  await Promise.all(writing);
  const value: any = (await database.settings.get(KEY))?.value;
  return { given: value?.given ?? {}, last: value?.last ?? {} };
}

const changeNotes = (database: WAProDatabase, change: (notes: Notes) => void): Promise<void> =>
  database.transaction('rw', database.settings, async () => {
    const value: any = (await database.settings.get(KEY))?.value;
    const notes: Notes = structuredClone({ given: value?.given ?? {}, last: value?.last ?? {} });
    const before = JSON.stringify(notes);
    change(notes);
    if (JSON.stringify(notes) !== before) await database.settings.put({ key: KEY, value: notes, updatedAt: new Date() });
  });

/** `otherAccount`: another account on this number decided the rows last. */
export async function readGiven(kind: Kind): Promise<{ given: Given; otherAccount: boolean }> {
  const { given, last } = await readNotes(getCurrentDatabase());
  return { given: given[currentAccount()]?.[kind] ?? {}, otherAccount: !!last[kind] && last[kind] !== currentAccount() };
}

export const writeGiven = (database: WAProDatabase, account: string, kind: Kind, given: Given): Promise<void> =>
  changeNotes(database, notes => {
    notes.given[account] = { ...notes.given[account], [kind]: given };
    notes.last[kind] = account;
  });

/** After signing out, the user is the one that was signed in before. */
const actingAccount = (last: Notes['last'], kind: Kind, account: string) => (isAccount(account) ? account : last[kind]);

const tables = { messages: 'messages', todos: 'todos', actions: 'actions', plugins: 'plugins', knowledge: 'knowledgeEntries' } as const;

type Deletion = { kind: Kind; id: string };

async function forgetElsewhere(database: WAProDatabase, account: string, deletions: Deletion[]): Promise<void> {
  const others = ({ given, last }: Notes) => deletions.flatMap(({ kind, id }) => Object.entries(given)
    .filter(([other, kinds]) => other !== actingAccount(last, kind, account) && kinds[kind])
    .map(([, kinds]) => ({ kind, id, given: kinds[kind]! })));
  // Mostly there is no other account, and a write would hold up everything that reads the settings.
  const value: any = (await database.settings.get(KEY))?.value;
  if (!value || others({ given: value.given ?? {}, last: value.last ?? {} }).length === 0) return;
  await changeNotes(database, notes => { for (const { kind, id, given } of others(notes)) forget(kind, given, id); });
}

/** A deletion counts for the account that made it. The other accounts on this number get the item again. */
onDatabaseCreated(database => {
  // By transaction, so deleting many items writes the notes once.
  const inTransaction = new WeakMap<object, Deletion[]>();
  for (const kind of Object.keys(tables) as Kind[]) {
    (database[tables[kind]] as Table<any, string>).hook('deleting', (key, _row, transaction) => {
      let whole: any = transaction;
      while (whole.parent) whole = whole.parent;
      const known = inTransaction.get(whole);
      if (known) {
        known.push({ kind, id: String(key) });
        return;
      }
      const deletions: Deletion[] = [{ kind, id: String(key) }];
      inTransaction.set(whole, deletions);
      const account = currentAccount();
      whole.on('complete', () => {
        const work: Promise<void> = forgetElsewhere(database, account, deletions)
          .catch(error => { debugLogger.warn('A deletion of a shared item was not noted:', error); })
          .then(() => { writing.delete(work); });
        writing.add(work);
      });
    });
  }
});

export const idKey = (id: unknown) => `id:${id}`;
export const titleKey = (title: unknown) => `title:${normalizeKnowledgeTitle(title)}`;

/** The entry here of a shared one without an ID. */
export const rowKey = (title: unknown) => `row:${normalizeKnowledgeTitle(title)}`;

function forget(kind: Kind, given: Given, id: string): void {
  if (kind !== 'knowledge') {
    delete given[id];
    return;
  }
  for (const key of Object.keys(given).filter(key => given[key] === id && /^(id|row):/.test(key))) {
    const [type, name] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    delete given[key];
    for (const title of Object.keys(given).filter(title => title.startsWith('title:'))) {
      if (type === 'id' ? given[title] === name : title === `title:${name}`) delete given[title];
    }
  }
}

export interface SharedState {
  kind: 'messages' | 'actions' | 'plugins';
  /** Whether it is on, or for a Flow what starts it. */
  state: (row: any) => string;
}

export function parseAction(action: unknown): Record<string, any> {
  if (typeof action !== 'string') return (action as Record<string, any>) ?? {};
  try {
    const parsed = JSON.parse(action);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

const onOff = (key: string) => (row: any) => (row[key] !== false ? 'on' : 'off');
export const templateState: SharedState = { kind: 'messages', state: onOff('isActive') };
export const pluginState: SharedState = { kind: 'plugins', state: onOff('enabled') };
/** As flowTrigger in the Flows page. */
export const flowState: SharedState = {
  kind: 'actions',
  state: ({ action, label }) => (parseAction(action).schedule?.enabled ? 'schedule' : label === 'backend' ? 'backend' : 'manual'),
};

/** A setting cannot be created again after it was deleted, so this replaces a choice. */
const NO_CHOICE = 'none';

/** A choice is a user setting for each item, so every device of the user knows it. The server stores 255 characters of a key. */
export const choiceKey = (account: string, kind: Kind, id: string) => `sharedChoice:${account}:${kind}:${hash(id)}`;

export async function readChoice(database: WAProDatabase, account: string, kind: Kind, id: string): Promise<string | undefined> {
  const value: any = (await database.settings.get(choiceKey(account, kind, id)))?.value;
  return typeof value === 'string' && value !== NO_CHOICE ? value : undefined;
}

/**
 * Call before the user changes these items. The result tells after the change which settings to write, because the
 * user turned shared items on or off, or deleted them.
 */
export async function watchChoices({ kind, state }: SharedState, ids: unknown[]): Promise<() => Promise<{ key: string; value: string }[]>> {
  const database = getCurrentDatabase();
  const isCurrent = watchAccount();
  const { given, last } = await readNotes(database);
  const account = actingAccount(last, kind, currentAccount());
  const shared = ids.map(String).filter(id => Object.values(given).some(kinds => id in (kinds[kind] ?? {})));
  if (!account || shared.length === 0) return async () => [];
  const table = database[kind] as Table<any, string>;
  const before = await table.bulkGet(shared);

  return async () => {
    if (!isCurrent()) return [];
    const after = await table.bulkGet(shared);
    const choices: { key: string; value: string }[] = [];
    for (const [index, id] of shared.entries()) {
      const [old, row] = [before[index], after[index]];
      const key = choiceKey(account, kind, id);
      if (row && old && state(row) !== state(old)) choices.push({ key, value: state(row) });
      // When it is shared again, it starts as the shared configuration says.
      if (!row && await readChoice(database, account, kind, id)) choices.push({ key, value: NO_CHOICE });
    }
    if (choices.length > 0) await changeNotes(database, notes => { notes.last[kind] = account; });
    return choices;
  };
}

/** FNV-1a with two start values, 64 bits together. */
export function hash(text: string): string {
  let [a, b] = [0x811c9dc5, 0x1000193];
  for (const byte of new TextEncoder().encode(text)) {
    a = Math.imul(a ^ byte, 0x1000193);
    b = Math.imul(b ^ byte, 0x5bd1e995);
  }
  return [a, b].map(part => (part >>> 0).toString(36)).join('_');
}
