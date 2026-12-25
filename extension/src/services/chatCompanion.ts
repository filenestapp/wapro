import { liveQuery } from 'dexie';
import type {
  CompanionChange, CompanionData, CompanionDetails, CompanionDraft, CompanionFollowUp, CompanionRefusal, FollowUpChange,
} from '../types/chatCompanion';
import type { DbContact, WAContact } from '../types/whatsapp';
import { editContact, editTags } from '../pages/Contacts/utils/editContact';
import { getContactDisplayName, getContactPhone } from '../utils/contactSelectorUtils';
import { getCurrentDatabase } from '../utils/database';
import { debugLogger } from '../utils/debug';
import { ACCESS_EVENT, getCover, startTimer } from './access';
import { discardDraft, discardLeft, keepDraft, leaveAllDrafts, leaveDraft, readDrafts, removeDraft } from './companionDrafts';
import { contactService } from './contactService';
import { currentAccount } from './currentAccount';
import { customTagService } from './customTagService';
import { todoService } from './todoService';
import { DefaultCustomData, GetTodoBadgeCount } from '../utils/functions';

interface Host {
  send(type: string, payload: unknown, requestId?: string | number): void;
  getContact(contactId: string): Promise<WAContact | null>;
  /** Rights of the account: operations like `contacts:update`, and pages. */
  may(right: string): boolean;
}

/** The page acts on the code. */
class Refusal extends Error {
  constructor(readonly code: CompanionRefusal) {
    super(code);
  }
}

const sessions = new Map<string, string>();

function currentSession(): string {
  const owner = `${currentAccount()} ${getCurrentDatabase().name}`;
  const session = sessions.get(owner) ?? crypto.randomUUID();
  sessions.set(owner, session);
  return session;
}

const BADGE_MS = 30_000;

type Contact = DbContact | null | undefined;

// Straight from the table: the cache of contactService would hide a change from liveQuery.
const storedContact = (id: string): Promise<Contact> => getCurrentDatabase().contacts.get(id) as unknown as Promise<Contact>;
/** `check` throws if the change may not be written any more. */
const storedWith = (check: () => void) => ({
  ...contactService,
  get: storedContact,
  create: async (contact: Partial<DbContact>) => {
    check();
    return contactService.create(contact);
  },
  updateCustomData: async (...change: Parameters<typeof contactService.updateCustomData>) => {
    check();
    return contactService.updateCustomData(...change);
  },
});

const tagsOf = (contact: Contact): string[] => {
  const tags = contact?.customData?.customTags;
  return Array.isArray(tags) ? tags.filter(tag => typeof tag === 'string' && !!tag.trim()) : [];
};

const clean = (tags: unknown): string[] =>
  (Array.isArray(tags) ? tags : []).map(tag => String(tag ?? '').trim()).filter(Boolean);

async function readFollowUps(contactId: string): Promise<CompanionFollowUp[]> {
  const open = await getCurrentDatabase().todos
    .filter(todo => !todo.completed && !!todo.id && Array.isArray(todo.contactIds) && todo.contactIds.includes(contactId)).toArray();
  return open
    .map(({ id, title, dueDate, autoExecute, executed }) => {
      const due = dueDate ? new Date(dueDate).getTime() : NaN;
      return { id: id!, title, ...(Number.isNaN(due) ? {} : { due }), ...(autoExecute && !executed ? { automatic: true } : {}) };
    })
    .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.id.localeCompare(b.id));
}

/** WhatsApp has a better name than the number, and an internal ID is no phone number. */
function nameAndPhone(contact: Contact): { name: string; phone: string } {
  if (!contact) return { name: '', phone: '' };
  const [number, server] = contact.id.split('@');
  const [name, phone] = [getContactDisplayName(contact), getContactPhone(contact)];
  return { name: name === number ? '' : name, phone: server === 'lid' && phone === number ? '' : phone };
}

function detailsOf(contact: Contact): CompanionDetails {
  const { email, language, birthday, ced } = contact?.customData ?? {};
  const contractEnd = ced ? new Date(ced).getTime() : NaN;
  const person = contact?.id.endsWith('@g.us') ? {} : { email, language, birthday };
  return {
    ...Object.fromEntries(Object.entries(person).filter(([, value]) => typeof value === 'string' && !!value.trim())),
    ...(Number.isNaN(contractEnd) ? {} : { contractEnd }),
  };
}

/** The strip only shows when the next one is due. */
const onlyNext = (followUps?: CompanionFollowUp[]): CompanionFollowUp[] | undefined =>
  followUps?.filter(({ due }) => due).slice(0, 1).map(({ id, due }) => ({ id, title: '', due }));

interface Shown {
  /** The collapsed companion shows only the tags and the next reminder. */
  tagsOnly: boolean;
  mayEdit: boolean;
  withFollowUps: boolean;
}

async function readCompanion(contactId: string, session: string, { tagsOnly, mayEdit, withFollowUps }: Shown): Promise<CompanionData> {
  const database = getCurrentDatabase();
  const [contact, known, followUps, drafts, plugins] = await Promise.all([
    database.contacts.get(contactId),
    database.customTags.toArray(),
    withFollowUps ? readFollowUps(contactId) : undefined,
    tagsOnly || !mayEdit ? undefined : readDrafts(),
    database.plugins.toArray(),
  ]);
  const notes = contact?.customData?.notes || '';
  const left = drafts?.left[contactId];
  const colors = new Map(known.map(tag => [tag.name, tag.color]));
  return {
    contactId,
    session,
    tags: tagsOf(contact as Contact).map(name => ({ name, color: colors.get(name) })),
    ...(tagsOnly ? { name: '', phone: '', notes: '', knownTags: [] } : {
      ...nameAndPhone(contact as Contact),
      notes,
      knownTags: known.map(({ name, color }) => ({ name, color })),
      leftNote: left?.trim() === notes.trim() ? undefined : left,
      details: detailsOf(contact as Contact),
    }),
    followUps: tagsOnly ? onlyNext(followUps) : followUps,
    pluginIds: plugins.filter(({ enabled }) => enabled).map(({ id }) => String(id)),
    ...(contact?.contactInfo?.isContactBlocked && !tagsOnly ? { blocked: true } : {}),
  };
}

/**
 * Resolves when the change is stored on this device. The data provider only returns after the cloud has answered,
 * which can take long. It sends or queues the change by itself.
 */
function storedHere<T>(edit: Promise<unknown>, read: () => Promise<T>, isStored: (now: T) => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const subscription = liveQuery(read).subscribe({
      next: now => { if (isStored(now)) done(resolve); },
      error: () => undefined,
    });
    const done = (settle: () => void) => {
      subscription.unsubscribe();
      settle();
    };
    edit.then(() => done(resolve), error => {
      debugLogger.warn('[ChatCompanion] Failed to save:', error);
      done(() => reject(error));
    });
  });
}

/** Tells the companion about the contact of the open chat, again after every change, and saves what is edited there. */
export class ChatCompanionService {
  private subscription: { unsubscribe(): void } | null = null;
  /** The request of the page that is answered now. */
  private request?: { id?: string | number; session: string };
  private saving: Promise<unknown> = Promise.resolve();
  private drafting: Promise<unknown> = Promise.resolve();
  /** The session in which the drafts of the last window were looked at. */
  private restored?: string;
  private badgeTimer?: ReturnType<typeof setInterval>;
  private badge = '';

  constructor(private host: Host) {
    // While the panel is covered nothing is sent. The page asks again when the panel goes on.
    window.addEventListener(ACCESS_EVENT, () => {
      if (!getCover()) return;
      this.close();
      this.restored = undefined;
    });
    window.addEventListener('auth:session-changed', () => {
      if (this.request && this.request.session !== currentSession()) this.refuse('OTHER_SESSION', this.request.id);
    });
    window.addEventListener('auth:permissions-updated', () => {
      if (this.request && !this.host.may('contacts')) this.refuse('NO_ACCESS', this.request.id);
    });
  }

  open(contactId: string, requestId?: string | number, tagsOnly = false): void {
    this.close();
    if (!contactId) return;
    if (!this.host.may('contacts')) {
      this.refuse('NO_ACCESS', requestId);
      return;
    }
    // A reminder gets due by itself, without a change in the database.
    this.badgeTimer ??= startTimer('local', () => this.updateBadge(false), BADGE_MS);
    const session = currentSession();
    this.request = { id: requestId, session };
    if (this.restored !== session) {
      this.restored = session;
      void this.restoreDrafts(session).catch(error => {
        debugLogger.warn('[ChatCompanion] Failed to read the notes of the last window:', error);
      });
    }
    let last = '';
    // Every answer has the ID of this request, so the page can drop the ones about an earlier chat.
    this.subscription = liveQuery(() => readCompanion(contactId, session, {
      tagsOnly, mayEdit: this.host.may('contacts:update'), withFollowUps: this.host.may('todolist'),
    })).subscribe({
      next: data => {
        const next = JSON.stringify(data);
        if (next === last || getCover()) return;
        if (!this.host.may('contacts')) {
          this.refuse('NO_ACCESS', requestId);
          return;
        }
        if (session !== currentSession()) {
          this.refuse('OTHER_SESSION', requestId);
          return;
        }
        last = next;
        if (data.notes) void this.forgetStored(session, contactId, data.notes);
        this.host.send('COMPANION_DATA', { success: true, ...data }, requestId);
      },
      error: error => {
        debugLogger.error('[ChatCompanion] Failed to read the contact:', error);
        this.host.send('COMPANION_DATA', { success: false, error: 'READ_FAILED' }, requestId);
      },
    });
  }

  close(): void {
    this.subscription?.unsubscribe();
    this.subscription = null;
    this.request = undefined;
  }

  private refuse(code: CompanionRefusal, requestId?: string | number): void {
    this.close();
    // The page starts again after this.
    this.restored = undefined;
    this.host.send('COMPANION_DATA', { success: false, code }, requestId);
  }

  /** The panel keeps what is typed until it is saved. */
  async draft({ contactId, text, left, session = currentSession() }: CompanionDraft): Promise<void> {
    if (!contactId) return;
    await this.changeDrafts(session, () => (left ? discardLeft(contactId)
      : typeof text === 'string' ? keepDraft(contactId, text) : discardDraft(contactId)));
  }

  /** Resolves with false if it failed, for example because the disk is full. */
  private changeDrafts(session: string, change: () => Promise<void>): Promise<boolean> {
    const changed = this.drafting.then(async () => {
      if (session === currentSession()) await change();
      return true;
    }).catch(error => {
      debugLogger.warn('[ChatCompanion] Failed to change a draft:', error);
      return false;
    });
    this.drafting = changed;
    return changed;
  }

  /**
   * What was being typed when the last window closed is shown to the person, never saved by itself:
   * a newer note from another device may not be here yet.
   */
  private async restoreDrafts(session: string): Promise<void> {
    // Before anything is read: what is typed from now on must not replace it.
    await this.changeDrafts(session, leaveAllDrafts);
    for (const contactId of Object.keys((await readDrafts()).left)) {
      const stored = (await storedContact(contactId))?.customData?.notes || '';
      await this.changeDrafts(session, () => removeDraft(contactId, stored));
    }
  }

  /** The note here can become the same as the one that was left, for example with a sync. */
  private async forgetStored(session: string, contactId: string, stored: string): Promise<void> {
    await this.changeDrafts(session, async () => {
      if ((await readDrafts()).left[contactId]?.trim() === stored.trim()) await removeDraft(contactId, stored);
    });
  }

  async save(change: CompanionChange, requestId?: string | number): Promise<void> {
    // One after the other: each change of the tags starts from the one before.
    const session = change.session ?? currentSession();
    const saved = this.saving.then(() => this.write({ ...change, session }));
    this.saving = saved.catch(() => undefined);
    try {
      await saved;
      this.host.send('COMPANION_SAVED', { success: true }, requestId);
    } catch (error) {
      const { contactId, notes } = change;
      const kept = !(error instanceof Refusal && typeof notes === 'string')
        || await this.changeDrafts(session, () => leaveDraft(contactId, notes));
      this.host.send('COMPANION_SAVED', {
        success: false,
        error: error instanceof Error ? error.message : 'SAVE_FAILED',
        // With the code the page would drop a text that is nowhere else.
        ...(error instanceof Refusal && kept && { code: error.code }),
      }, requestId);
    }
  }

  /** Asked again before writing, because a change can wait for the one before or for WhatsApp. */
  private check(session: string, ...rights: string[]): void {
    if (getCover()) throw new Error('Number not confirmed');
    if (session !== currentSession()) throw new Refusal('OTHER_SESSION');
    if (!rights.every(right => this.host.may(right))) throw new Refusal('NO_PERMISSION');
  }

  private async write({ contactId, addTags, removeTag, notes, ifNotes, followUp, session }: CompanionChange & { session: string }): Promise<void> {
    if (!contactId) throw new Error('Missing contact');
    if (followUp) {
      const check = (isNew = followUp.isNew) => this.check(session, 'todolist', isNew ? 'todolist:create' : 'todolist:update');
      check();
      await this.saveFollowUp(contactId, followUp, check);
      void this.updateBadge(true);
      return;
    }
    this.check(session, 'contacts:update');

    let contact = await storedContact(contactId);
    if (!contact) {
      const contactInfo = await this.host.getContact(contactId);
      if (!contactInfo) throw new Error('Contact not found');
      this.check(session, 'contacts:update');
      // The cloud can take long to answer, and the changes of all customers wait for this one.
      await storedHere(contactService.create({ id: contactId, contactInfo, customData: DefaultCustomData() }), () => storedContact(contactId), now => !!now);
      contact = await storedContact(contactId);
      if (!contact) throw new Error('Contact not found');
    }
    const stored = storedWith(() => this.check(session, 'contacts:update'));
    this.check(session, 'contacts:update');

    if (typeof notes === 'string') {
      const text = notes.trim();
      const before = (contact.customData?.notes || '').trim();
      if (ifNotes && ![text, ...ifNotes.map(note => note.trim())].includes(before)) throw new Refusal('NOTE_CHANGED');
      await storedHere(editContact(stored, contact, { notes: text }, undefined), () => storedContact(contactId),
        now => !!now && (now.customData?.notes || '') === text);
      void this.changeDrafts(session, () => removeDraft(contactId, text));
    }

    const added = clean(addTags);
    if (added.length === 0 && !removeTag) return;
    await storedHere(
      editTags(stored, contact, (tags: string[]) => [...tags.filter(tag => tag !== removeTag), ...added], undefined),
      () => storedContact(contactId),
      now => !!now && added.every(tag => tagsOf(now).includes(tag)) && (!removeTag || !tagsOf(now).includes(removeTag)),
    );
    for (const name of added) void this.keepTag(name, session);
  }

  /** A new tag also goes to the list of all tags. */
  private async keepTag(name: string, session: string): Promise<void> {
    try {
      if (await customTagService.getByName(name)) return;
      this.check(session, 'contacts:update');
      await customTagService.create({ name });
    } catch (error) {
      debugLogger.warn('[ChatCompanion] Failed to add the tag to the list:', error);
    }
  }

  private async saveFollowUp(contactId: string, { id, isNew, title, due, completed }: FollowUpChange, check: (isNew?: boolean) => void): Promise<void> {
    const read = () => getCurrentDatabase().todos.get(id);
    const before = await read();
    check();

    if (isNew) {
      const text = title?.trim();
      if (!id || !text || !due) throw new Error('Incomplete reminder');
      if (!before) {
        await storedHere(
          todoService.create({ id, title: text, dueDate: new Date(due), contactIds: [contactId], completed: false }),
          read, now => !!now,
        );
        return;
      }
      // Saved again, because the answer came late.
      if (before.contactIds?.includes(contactId) && before.title === text && before.dueDate && +new Date(before.dueDate) === due) return;
      check(false);
    }

    if (!before?.contactIds?.includes(contactId)) throw new Error('Reminder not found');
    // It would send what is not shown here, at the new time or at once.
    if (before.autoExecute && !before.executed && (due !== undefined || completed === false)) throw new Error('Automatic to-do');
    // Nobody would be reminded.
    if (before.completed && completed === undefined) throw new Error('Completed elsewhere');
    const change = {
      ...(title?.trim() ? { title: title.trim() } : {}),
      ...(due !== undefined ? { dueDate: new Date(due) } : {}),
      ...(completed !== undefined ? { completed } : {}),
    };
    await storedHere(todoService.update(id, change), read, now => !!now
      && (change.title === undefined || now.title === change.title)
      && (due === undefined || (!!now.dueDate && new Date(now.dueDate).getTime() === due))
      && (completed === undefined || now.completed === completed));
  }

  /** The number at WA Pro's button in WhatsApp's left bar, and in the open panel. */
  private async updateBadge(always: boolean): Promise<void> {
    if (!this.host.may('todolist')) return;
    try {
      const counts = await GetTodoBadgeCount();
      const next = JSON.stringify(counts);
      if (getCover() || (!always && next === this.badge)) return;
      this.badge = next;
      this.host.send('TODO_BADGE_UPDATE', counts);
      window.postMessage({ type: 'TODO_BADGE_UPDATE', payload: counts }, window.location.origin);
    } catch (error) {
      debugLogger.warn('[ChatCompanion] Failed to count the to-dos:', error);
    }
  }
}
