import { liveQuery } from 'dexie';
import type { CompanionChange, CompanionData, CompanionDraft, CompanionRefusal } from '../types/chatCompanion';
import type { DbContact, WAContact } from '../types/whatsapp';
import { editContact, editTags } from '../pages/Contacts/utils/editContact';
import { getContactDisplayName, getContactPhone } from '../utils/contactSelectorUtils';
import { getCurrentDatabase } from '../utils/database';
import { debugLogger } from '../utils/debug';
import { ACCESS_EVENT, getCover } from './access';
import { discardDraft, discardLeft, keepDraft, leaveAllDrafts, leaveDraft, readDrafts, removeDraft } from './companionDrafts';
import { contactService } from './contactService';
import { currentAccount } from './currentAccount';
import { customTagService } from './customTagService';
import { DefaultCustomData } from '../utils/functions';

interface Host {
  send(type: string, payload: unknown, requestId?: string | number): void;
  getContact(contactId: string): Promise<WAContact | null>;
  mayOpen(): boolean;
  mayEdit(): boolean;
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

/** WhatsApp has a better name than the number, and an internal ID is no phone number. */
function nameAndPhone(contact: Contact): { name: string; phone: string } {
  if (!contact) return { name: '', phone: '' };
  const [number, server] = contact.id.split('@');
  const [name, phone] = [getContactDisplayName(contact), getContactPhone(contact)];
  return { name: name === number ? '' : name, phone: server === 'lid' && phone === number ? '' : phone };
}

/** `tagsOnly`: the collapsed companion shows nothing else. */
async function readCompanion(contactId: string, tagsOnly: boolean, session: string, mayEdit: boolean): Promise<CompanionData> {
  const database = getCurrentDatabase();
  const [contact, known, drafts] = await Promise.all([
    database.contacts.get(contactId), database.customTags.toArray(), tagsOnly || !mayEdit ? undefined : readDrafts(),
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
    }),
  };
}

/**
 * Resolves when the change is stored on this device. The data provider only returns after the cloud has answered,
 * which can take long. It sends or queues the change by itself.
 */
function storedHere(edit: Promise<unknown>, contactId: string, isStored: (contact: Contact) => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const subscription = liveQuery(() => storedContact(contactId)).subscribe({
      next: contact => { if (isStored(contact)) done(resolve); },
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
      if (this.request && !this.host.mayOpen()) this.refuse('NO_ACCESS', this.request.id);
    });
  }

  open(contactId: string, requestId?: string | number, tagsOnly = false): void {
    this.close();
    if (!contactId) return;
    if (!this.host.mayOpen()) {
      this.refuse('NO_ACCESS', requestId);
      return;
    }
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
    this.subscription = liveQuery(() => readCompanion(contactId, tagsOnly, session, this.host.mayEdit())).subscribe({
      next: data => {
        const next = JSON.stringify(data);
        if (next === last || getCover()) return;
        if (!this.host.mayOpen()) {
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
  private check(session: string): void {
    if (getCover()) throw new Error('Number not confirmed');
    if (session !== currentSession()) throw new Refusal('OTHER_SESSION');
    if (!this.host.mayEdit()) throw new Refusal('NO_PERMISSION');
  }

  private async write({ contactId, addTags, removeTag, notes, ifNotes, session }: CompanionChange & { session: string }): Promise<void> {
    if (!contactId) throw new Error('Missing contact');
    this.check(session);

    let contact = await storedContact(contactId);
    if (!contact) {
      const contactInfo = await this.host.getContact(contactId);
      if (!contactInfo) throw new Error('Contact not found');
      this.check(session);
      // The cloud can take long to answer, and the changes of all customers wait for this one.
      await storedHere(contactService.create({ id: contactId, contactInfo, customData: DefaultCustomData() }), contactId, now => !!now);
      contact = await storedContact(contactId);
      if (!contact) throw new Error('Contact not found');
    }
    const stored = storedWith(() => this.check(session));
    this.check(session);

    if (typeof notes === 'string') {
      const text = notes.trim();
      const before = (contact.customData?.notes || '').trim();
      if (ifNotes && ![text, ...ifNotes.map(note => note.trim())].includes(before)) throw new Refusal('NOTE_CHANGED');
      await storedHere(editContact(stored, contact, { notes: text }, undefined), contactId,
        now => !!now && (now.customData?.notes || '') === text);
      void this.changeDrafts(session, () => removeDraft(contactId, text));
    }

    const added = clean(addTags);
    if (added.length === 0 && !removeTag) return;
    await storedHere(
      editTags(stored, contact, (tags: string[]) => [...tags.filter(tag => tag !== removeTag), ...added], undefined),
      contactId,
      now => !!now && added.every(tag => tagsOf(now).includes(tag)) && (!removeTag || !tagsOf(now).includes(removeTag)),
    );
    for (const name of added) void this.keepTag(name, session);
  }

  /** A new tag also goes to the list of all tags. */
  private async keepTag(name: string, session: string): Promise<void> {
    try {
      if (await customTagService.getByName(name)) return;
      this.check(session);
      await customTagService.create({ name });
    } catch (error) {
      debugLogger.warn('[ChatCompanion] Failed to add the tag to the list:', error);
    }
  }
}
