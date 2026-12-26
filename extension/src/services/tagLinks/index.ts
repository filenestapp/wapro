import { normalizeExtensionPermissions } from '../../config/extensionPermissions';
import { editTags, replaceTag } from '../../pages/Contacts/utils/editContact';
import type { DbContact, DbCustomTag, ListAnswer, WAList, WAListState } from '../../types/whatsapp';
import { dbUtils, getCurrentDatabase } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import { mayWorkLocally, startTimer } from '../access';
import { getOpenNumber } from '../auth/sessionStore';
import { authService } from '../authService';
import { contactService } from '../contactService';
import { watchAccount } from '../currentAccount';
import { customTagService } from '../customTagService';
import { settingService } from '../settingService';
import { isDeletedInCloud } from '../sync/cloudDeletedContacts';
import { waitingSince } from '../sync/deletedHere';
import { isCloudSyncEnabled } from '../syncTimeManager';
import whatsappService from '../whatsapp';
import { compare, contactsByChat, isMassRemoval, isPerson, sameName } from './compare';
import { type ContactsThen, isSameContact, isUnedited, neverHadTag, noteContacts, noteEdit } from './contactsThen';
import { BEFORE_TAG_EDIT, editKey, recordEdit, type LocalEdit } from './localEdits';
import { CONTACTS_KEY, STATE_PREFIX, TAGS_EDITED_EVENT, TAG_LINKS_EVENT, linkKey, linkPrefix } from './keys';

/**
 * Keeps tags and labels of WhatsApp the same. The tags are ours and the base of everything. A tag that is linked is also
 * a label, or a list on accounts that are not Business ones, with the same people and the same name.
 */

const EVERY_MS = 2 * 60_000;
const POLL_MS = 15_000;
const MIN_READ_MS = 5000;
const SOON_MS = 1000;
/** WhatsApp has to show twice, this far apart, that something is gone. */
const GONE_MS = 30_000;
/** A renamed tag can reach the contacts before the list of tags. */
const RENAME_MS = 10 * 60_000;
/** Not after the clock was set back. */
const isWithin = (time: number | undefined, ms: number, at = Date.now()): boolean => time !== undefined && at >= time && at - time < ms;
const CHATS_PER_CHANGE = 50;
/** Two programs that disagree would change the same thing for ever. */
const SAME_CHANGE_MAX = 3;
const SAME_CHANGE_MS = 10 * 60_000;
/** After a longer break another device may have changed both sides, so this one no longer knows which side is newer. */
const LIVE_MS = 10 * 60_000;
/** An edit is usually sent within seconds. */
const SENDING_MS = 60_000;

/**
 * `name`: the one that the label had when the link was made or ended. `mark`: another one each time a person switches it on,
 * so that a device that was closed meanwhile does not go on with what it knew before.
 */
interface Link { on: boolean; labelId?: string; name?: string; mark?: string }
type SessionEdit = Pick<LocalEdit, 'tagId' | 'labelId' | 'mark'> & { at: number };
/**
 * `others`: chats that have had the label and no contact ever since the link began, or since the person last answered. A
 * customer who loses the label may have moved to a chat without a contact that is not one of these.
 * `unmatched`: all that had no contact at some time, until both sides are the same for the contact that they got.
 * `asked`: contacts that are on one side only, and nobody knows which side is newer. They wait for an answer.
 * `contacts`: the `ContactsThen` that belongs to this comparison.
 */
interface State {
  /** Membership writes awaiting a matching reading, by contact and intended membership. */
  pending?: Record<string, boolean>;
  /** A different chat of the same contact cannot confirm a missing chat's membership. */
  awaitingChats?: Record<string, string[]>;
  /** No baseline for a one-sided edit until the chat returns after a restart. */
  unseen?: string[];
  pendingNames?: string[];
  retry?: { at: number; delay: number };
  /** A decision stays with this link until it can be carried out. */
  answers?: Record<string, 'tag' | 'untag' | 'label' | 'unlabel'>;
  labelId: string; name: string; members: string[]; mark?: string; others?: string[]; unmatched?: string[]; asked?: string[]; contacts?: string;
}
/** Of a rename that is not finished. Kept until all contacts have the new name. */
interface Source { number: string; tagId: string; labelId: string; mark?: string }
interface Rename { from: string; to: string; source?: Source }
const RENAME_PREFIX = `${STATE_PREFIX}rename:`;
interface Creation { at: number; missingSince?: number }
const matchesDeletion = (label: WAList, saved: { labelId: string; name: string; chats: string[] }) =>
  !label.unreadable && label.id === saved.labelId && sameName(label.name, saved.name)
  && JSON.stringify([...(label.storedChats ?? label.chats)].sort()) === JSON.stringify(saved.chats);
const deletionPrefix = (number: string) => `${STATE_PREFIX}delete:${number}:`;
const creationKey = (number: string, name: string) => `${STATE_PREFIX}create:${number}:${name.trim().normalize('NFC')}`;

/** How many contacts have the tag, how many chats have the label, and how many of these surely are the same or have no contact. */
export interface Twin { here: number; there: number; both: number; unknown: number }

/** Where people are missing. `removed`: they lost the label in WhatsApp. `untagged`: they lost the tag here. */
export type Side = 'removed' | 'untagged';

export interface TagLinkView {
  /** WhatsApp has answered. */
  isKnown: boolean;
  /** Labels are only for people who have signed in. */
  isSignedOut?: boolean;
  isEditable: boolean;
  links: Record<string, {
    on: boolean;
    /** These people are missing on one side, and nobody knows for certain that a person wanted that. They wait for `apply` or `undo`. */
    removed: string[];
    untagged: string[];
    /** WhatsApp refused the last change. */
    isRefused: boolean;
    isPending?: boolean;
    /** Chats of people with the label that have no contact, and how many of them somebody who is missing may have moved to. */
    unknownChats: number;
    newChats: number;
    /** Contacts with the tag that have no chat. */
    noChat: number;
    /** A label has the same name and other people. Until the person has decided, both stay as they are. */
    twin?: Twin;
  }>;
}

export type LinkProblem = 'notSaved' | 'notReady' | 'notEditable' | 'nameTaken' | 'full' | 'refused' | 'renamed';
export class TagLinkError extends Error {
  constructor(readonly problem: LinkProblem, readonly creationPending = false) { super(problem); }
}

/** What WhatsApp allows for each account, as far as we know. Only for the text: its own answer decides. */
export const LABEL_LIMIT = 20;

const linkView = (on: boolean): TagLinkView['links'][string] => ({ on, removed: [], untagged: [], isRefused: false, unknownChats: 0, newChats: 0, noChat: 0 });

/** WhatsApp did not answer. The next question would wait as long. */
class NoAnswer extends Error {}
/** Something is to be changed, and the cloud was not read for this comparison yet. */
class CloudNeeded extends Error {}

/** Long work stops at the next step when this throws. */
type MustGoOn = () => void;
const stopUnless = (goOn: () => boolean): MustGoOn => () => { if (!goOn()) throw new Error('The sign-in changed'); };
const matches = (link: Link | undefined, source: Source) =>
  link?.on && link.labelId === source.labelId && link.mark === source.mark;

/** Check WhatsApp first. The transaction applies the edit to the contact it actually finds. */
const contactsWhile = (mustGoOn: MustGoOn, beforeWrite?: (id: string) => Promise<void>, source?: Source, tagName?: string) => ({
  ...contactService,
  async editStoredTags(contact: DbContact, change: (tags: string[]) => string[]) {
    mustGoOn();
    if (beforeWrite) await beforeWrite(contact.id);
    mustGoOn();
    let applied = false;
    await contactService.updateCustomData(contact.id, {}, {
      keepDeleted: true,
      tagEdit: {
        linkKey: source && linkKey(source.number, source.tagId),
        tag: source && tagName ? { id: source.tagId, name: tagName } : undefined,
        apply(current, link) {
          mustGoOn();
          if (source && !matches(link as Link, source)) throw new Error('Tag link changed');
          if (Number(current.createdAt) !== Number(contact.createdAt)) throw new Error('Contact changed');
          applied = true;
          return [...new Set(change(tagsOf(current)))];
        },
      },
    });
    mustGoOn();
    if (!applied) return;
    const saved = await dbUtils.getContact(contact.id, false);
    mustGoOn();
    return saved && tagsOf(saved);
  },
});
/** Another device went on with an older link, or this one has not seen the label yet. */
const isOf = (state: State | null, { labelId, mark }: Link): state is State => state?.labelId === labelId && state?.mark === mark;

/** The same on every device. */
const hash = (text: string): string => {
  let value = 0x811c9dc5;
  for (const char of text.trim().normalize('NFC')) value = Math.imul(value ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  return value.toString(36);
};

/** Chat activity can change the order without changing any list. */
const snapshotOf = (state: WAListState) => state.revision ?? JSON.stringify({
  ...state, readAt: undefined,
  chatIds: [...state.chatIds].sort(),
  linked: Object.entries(state.linked).sort(([a], [b]) => a.localeCompare(b)),
  lists: state.lists.map(list => ({ ...list, chats: [...list.chats].sort() })).sort((a, b) => a.id.localeCompare(b.id)),
});

interface Cloud {
  /** Whether this session has the state of the cloud, or does not use it. */
  isRead(): Promise<boolean>;
  /** Reads the tags, settings and contacts again. */
  read(): Promise<boolean>;
}

const tagsOf = (contact: DbContact): string[] => contact.customData?.customTags ?? [];
/** Keep all chats of one person in the same request. */
function batches(ids: string[], chatsFor: (id: string) => string[], adding: boolean) {
  const parts: Array<{ ids: string[]; add: string[]; remove: string[] }> = [];
  for (const id of ids) {
    const chats = chatsFor(id);
    let part = parts.at(-1);
    if (!part || part.add.length + part.remove.length + chats.length > CHATS_PER_CHANGE) {
      part = { ids: [], add: [], remove: [] };
      parts.push(part);
    }
    part.ids.push(id);
    (adding ? part.add : part.remove).push(...chats);
  }
  return parts;
}

/** The contacts of one comparison. Reading them is slow, so only after a change they are read again. */
class Contacts {
  private read: Promise<DbContact[]> | null = null;
  list(): Promise<DbContact[]> { return this.read ??= contactService.list(); }
  changed(): void { this.read = null; }
}

/** One comparison of all tags. */
interface Pass {
  edits?: Map<string, LocalEdit>;
  retained?: Set<string>;
  refreshed?: boolean;
  syncEnabled: boolean;
  /** Recheck a chat with an unanswered request before changing another label on that chat. */
  unanswered?: Set<string>;
  number: string;
  whatsapp: WAListState;
  contacts: Contacts;
  /** How the contacts were at the last comparison of this device, and at the start of this one. */
  then: ContactsThen | null;
  now: ContactsThen;
  startedAt: number;
  /** The same with what this one has changed itself: that is no news at the next one. */
  next: ContactsThen;
  /** An edit of the contact is not just being sent, but waits although Cloud Sync runs. Until it is sent, nothing shows what others did. */
  mayHide(id: string): boolean;
  /** What has to last for a while and is still so. */
  seen: Set<string>;
  goOn(): boolean;
  /** Throws when `goOn` says no. */
  mustGoOn: MustGoOn;
  /** Before anything is changed: another device may have switched a link off, or changed the same people. */
  mayWrite(): boolean;
}

export class TagLinks {
  private cloud: Cloud = { isRead: async () => true, read: async () => true };
  private timer: ReturnType<typeof setInterval> | null = null;
  private soon: ReturnType<typeof setTimeout> | null = null;
  private comparisonAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private view: TagLinkView = { isKnown: false, isEditable: false, links: {} };
  /** What this session has noted, see `forget`. */
  private readonly session = crypto.randomUUID();
  private database = '';
  private observation = { at: 0, labelId: '' };
  private lastIncomplete = 0;
  private firstSeen = new Map<string, number>();
  private probe: ReturnType<typeof setTimeout> | null = null;
  private readQueued = false;
  private lastRead?: number;
  private lastComparison?: number;
  private snapshot = '';
  private writeCount = 0;
  private cloudDelay = 0;
  private failedAt?: number;
  private removals = new Set<string>();
  private written = new Map<string, number[]>();
  /** Keep a separate last sighting for each chat, even if only its other ID still carries the label. */
  private seenLabel = new Map<string, { at: number; chats: string[]; linked?: string; sightings: Map<string, number> }>();
  /** When somebody took the tag off here in this session. Like `givenHere` it counts until both sides are the same or a break. */
  private takenHere = new Map<string, SessionEdit>();
  /** When somebody gave them the tag here in this session. */
  private givenHere = new Map<string, SessionEdit>();
  /** When this session last compared a tag. */
  private compared = new Map<string, number>();
  /** When this session linked a tag. Until its first comparison everybody on one side is added to the other. */
  private begun = new Map<string, { at: number; labelId: string; mark?: string }>();
  /** Renames that WhatsApp keeps refusing. */
  private refusedNames = new Map<string, number>();
  private held = new Map<string, string[]>();
  private switchingOff = new Set<string>();
  private observedNames = new Map<string, string>();
  private failedReads = 0;
  /** The tag whose question about lost labels is being answered. */
  private answered = '';
  /** Until something has lasted long enough. */
  private nextIn = Infinity;
  /** Which page of WhatsApp answered. */
  private page = '';

  start(cloud: Cloud): void {
    this.cloud = cloud;
    if (this.timer) {
      this.runSoon();
      return;
    }
    this.timer = startTimer('local', this.refresh, POLL_MS);
    whatsappService.onMessage('LISTS_CHANGED', this.onLabelEvent);
    whatsappService.onMessage('LISTS_FOCUS', this.refresh);
    window.addEventListener('focus', this.refresh);
    whatsappService.onMessage('UPDATE_LABEL_EVENT', this.onLabelEvent);
    window.addEventListener(BEFORE_TAG_EDIT, this.beforeEdit);
    window.addEventListener(TAGS_EDITED_EVENT, this.onEdit);
    window.addEventListener('auth:session-changed', this.onSession);
    this.runSoon();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.soon) clearTimeout(this.soon);
    if (this.probe) clearTimeout(this.probe);
    this.timer = this.soon = this.probe = null;
    whatsappService.offMessage('LISTS_CHANGED', this.onLabelEvent);
    whatsappService.offMessage('LISTS_FOCUS', this.refresh);
    window.removeEventListener('focus', this.refresh);
    whatsappService.offMessage('UPDATE_LABEL_EVENT', this.onLabelEvent);
    window.removeEventListener(BEFORE_TAG_EDIT, this.beforeEdit);
    window.removeEventListener(TAGS_EDITED_EVENT, this.onEdit);
    window.removeEventListener('auth:session-changed', this.onSession);
  }

  getView(): TagLinkView {
    return this.view;
  }

  /** Compares everything once. */
  run(): Promise<void> {
    return this.exclusive(() => this.follow()).catch(error => {
      debugLogger.warn('The tags were not compared with WhatsApp:', error);
    });
  }

  /** Several contacts or the tag itself are changed, and a comparison in between would see half of it. */
  async whileTagsChange<T>(change: () => Promise<T>): Promise<T> {
    try {
      return await this.exclusive(change);
    } finally {
      this.runSoon();
    }
  }

  /**
   * Also keeps the tag in WhatsApp from now on, or no longer. The label itself stays there. If a label has the same name
   * and other people, it only asks, until `isJoined` says that both shall get all of them.
   */
  async setLinked({ id: tagId }: DbCustomTag, on: boolean, isJoined = false): Promise<void> {
    const mustGoOn = this.mustGoOn(true);
    const switchKey = linkKey(this.numberOrThrow(), tagId!);
    if (!on) this.switchingOff.add(switchKey);
    const isDone = await this.exclusive(async () => {
      mustGoOn();
      this.forget();
      const number = this.numberOrThrow();
      if (!on) {
        const former = (await this.linksOf(number)).get(tagId!);
        const rename: Rename | null = await dbUtils.getSetting(RENAME_PREFIX + tagId, null);
        mustGoOn();
        if (rename) await this.finishRename(tagId!, mustGoOn);
        mustGoOn();
        const name = this.observedNames.get(switchKey) || (rename?.source ? rename.to : (await this.stateOf(tagId!))?.name || former?.name);
        await this.unlink(mustGoOn, number, tagId!, former?.labelId, name);
        return false;
      }
      // Another device may have added people a moment ago, and then the person has to be asked.
      await this.readBoth();
      mustGoOn();
      // It may have been renamed or deleted there too.
      const tag = await customTagService.get(tagId!);
      if (!tag) throw new Error('Tag not found');
      const former = (await this.linksOf(number)).get(tag.id!);
      let whatsapp = await this.readWhatsApp();
      mustGoOn();
      if (!whatsapp) throw new TagLinkError('notReady');
      if (former?.on && former.labelId) {
        if (whatsapp.lists.find(item => item.id === former.labelId)?.unreadable) throw new TagLinkError('notReady');
        this.show(tag.id!, linkView(true));
        return true;
      }
      if (!whatsapp.hasLabels) throw new TagLinkError('notReady');
      if (!whatsapp.isEditable) throw new TagLinkError('notEditable');
      const pending = creationKey(number, tag.name);
      let label = whatsapp.lists.find(({ name }) => sameName(name, tag.name))
        ?? whatsapp.lists.find(({ id, name }) => id === former?.labelId && sameName(name, former.name ?? ''));
      let id = label?.id;
      if (!label) {
        // A timed-out request can still create the label after a restart.
        const previous = await dbUtils.getSetting(pending, null);
        mustGoOn();
        if (previous && !(await this.creationExpired(pending, previous, whatsapp, mustGoOn))) throw new TagLinkError('notReady', true);
        mustGoOn();
        const settings = getCurrentDatabase().settings;
        await dbUtils.setSetting(pending, { at: Date.now() } satisfies Creation);
        try {
          mustGoOn();
        } catch (error) {
          await settings.delete(pending);
          throw error;
        }
        const answer = await this.ask<ListAnswer>('CREATE_LIST', { name: tag.name, color: tag.color })
          .catch(() => undefined);
        mustGoOn();
        if (answer?.error) {
          await dbUtils.deleteSetting(pending);
          throw new TagLinkError(whatsapp.lists.length >= LABEL_LIMIT ? 'full' : 'refused');
        }
        id = answer?.id;
        if (!id || answer?.unknown) {
          whatsapp = await this.readWhatsApp();
          mustGoOn();
          label = whatsapp?.lists.find(item => sameName(item.name, tag.name));
          if (!whatsapp || !label) throw new TagLinkError('notReady', true);
          id = label.id;
        }
      }
      if (label?.unreadable) throw new TagLinkError('notReady');
      mustGoOn();
      const taken = [...await this.linksOf(number)].some(([tagId, link]) => tagId !== tag.id && link.on && link.labelId === id);
      if (taken) throw new TagLinkError('nameTaken');
      const twin = label && !isJoined && await this.twinOf(tag, label, whatsapp, new Contacts(), former?.labelId === label.id);
      mustGoOn();
      if (twin) {
        this.show(tag.id!, { ...linkView(false), twin });
        return false;
      }
      const mark = crypto.randomUUID();
      if (isJoined && label) {
        const { tagged, labelled } = await this.sidesOf(tag, label, [], whatsapp, new Contacts());
        const answers: NonNullable<State['answers']> = {};
        for (const who of tagged) if (!labelled.has(who)) answers[who] = 'label';
        for (const who of labelled.keys()) if (!tagged.has(who)) answers[who] = 'tag';
        mustGoOn();
        await dbUtils.setSetting(STATE_PREFIX + tag.id, {
          labelId: label.id, mark, name: label.name, members: [], answers,
        } satisfies State);
      } else await dbUtils.deleteSetting(STATE_PREFIX + tag.id);
      mustGoOn();
      await settingService.set(linkKey(number, tag.id!), {
        on: true, labelId: id, name: label?.name ?? tag.name, mark,
      } satisfies Link);
      mustGoOn();
      await dbUtils.deleteSetting(pending);
      mustGoOn();
      this.begun.set(tag.id!, { at: Date.now(), labelId: id!, mark });
      this.compared.delete(tag.id!);
      this.show(tag.id!, linkView(true));
      return true;
    }).finally(() => { if (!on) this.switchingOff.delete(switchKey); });
    mustGoOn();
    if (isDone) await this.run();
  }

  /** A delayed create can still arrive. Count complete readings only after the waiting period. */
  private async creationExpired(key: string, record: Creation | true, state: WAListState, mustGoOn: MustGoOn): Promise<boolean> {
    mustGoOn();
    if (record === true || state.readAt < record.at) {
      await dbUtils.setSetting(key, { at: state.readAt });
      return false;
    }
    if (state.readAt - record.at < LIVE_MS || !state.hasLabels || state.lists.some(label => label.unreadable)) return false;
    if (!record.missingSince || record.missingSince <= this.lastIncomplete || state.readAt < record.missingSince) {
      await dbUtils.setSetting(key, { ...record, missingSince: state.readAt });
      return false;
    }
    return state.readAt - record.missingSince >= GONE_MS;
  }

  /** Renames the tag everywhere. The label follows with the next comparison. */
  async rename(tag: DbCustomTag, name: string): Promise<(contacts: DbContact[]) => DbContact[]> {
    const mustGoOn = this.mustGoOn();
    return this.whileTagsChange(async () => {
      mustGoOn();
      const newName = name.trim();
      if ((await customTagService.list()).some(other => other.id !== tag.id && sameName(other.name, newName))) throw new TagLinkError('nameTaken');
      const finished = await this.finishRename(tag.id!, mustGoOn);
      const latest = finished?.tag ?? await customTagService.get(tag.id!);
      mustGoOn();
      if (!latest) throw new Error('Tag not found');
      const update = await this.renameHere(latest, newName, mustGoOn);
      return contacts => update(finished ? finished.update(contacts) : contacts);
    });
  }

  /** Deletes the tag. Returns what removes it from the contacts on the page. */
  async remove(tag: DbCustomTag, alsoInWhatsApp: boolean): Promise<{ update: (contacts: DbContact[]) => DbContact[]; isLabelLeft: boolean; isDeletionPending?: boolean }> {
    const mustGoOn = this.mustGoOn();
    return this.whileTagsChange(async () => {
      mustGoOn();
      const number = getOpenNumber();
      if (!alsoInWhatsApp && number) await dbUtils.deleteSetting(deletionPrefix(number) + tag.id);
      const requestedPage = alsoInWhatsApp ? await this.readBoth() : null;
      mustGoOn();
      const latest = await customTagService.get(tag.id!);
      mustGoOn();
      if (latest && !sameName(latest.name, tag.name)) throw new TagLinkError('renamed');
      const link = number ? (await this.linksOf(number)).get(tag.id!) : undefined;
      const names = [tag.name, link?.name, (await this.stateOf(tag.id!))?.name].filter((name): name is string => Boolean(name));
      const finished = await this.finishRename(tag.id!, mustGoOn);
      mustGoOn();
      // First, or another device would take the label from everybody while the tag disappears. The setting stays, so that
      // the label does not come back as a tag.
      if (number && link) await this.unlink(mustGoOn, number, tag.id!, link.labelId, names.at(-1));
      mustGoOn();
      const removeHere = await replaceTag(contactsWhile(mustGoOn), finished?.tag.name ?? tag.name, undefined, mustGoOn);
      mustGoOn();
      const update = (contacts: DbContact[]) => removeHere(finished ? finished.update(contacts) : contacts) as DbContact[];
      const original = requestedPage?.lists.find(item => item.id === link?.labelId);
      const requested = link?.on && original && !original.unreadable && names.some(name => sameName(name, original.name))
        ? { labelId: original.id, name: original.name, chats: [...(original.storedChats ?? original.chats)].sort() } : null;
      const key = deletionPrefix(number!) + tag.id;
      if (requested) await dbUtils.setSetting(key, { ...requested, session: this.session });
      mustGoOn();
      await customTagService.delete(tag.id!);
      if (!alsoInWhatsApp) return { update, isLabelLeft: false };
      if (!link?.on || !link.labelId) return { update, isLabelLeft: true };
      const isDeleted = async () => {
        const whatsapp = await this.readWhatsApp();
        mustGoOn();
        if (!whatsapp) return false;
        const label = whatsapp.lists.find(({ id }) => id === link.labelId);
        if (!label || label.unreadable) return false;
        if (!requested) return false;
        if (!matchesDeletion(label, requested)) {
          await dbUtils.setSetting(key, { ...requested, session: this.session, changed: true });
          return false;
        }
        mustGoOn();
        const disabled = await settingService.get(linkKey(number!, tag.id!));
        mustGoOn();
        if (disabled?.on !== false || disabled.labelId !== label.id) return false;
        const answer = await this.ask<ListAnswer>('DELETE_LIST', { listId: label.id, requested });
        mustGoOn();
        if (answer && !answer.unknown) await dbUtils.setSetting(key, { ...requested, settled: true });
        return Boolean(answer) && !answer.error && !answer.unknown;
      };
      const isLabelLeft = !(await isDeleted().catch(() => false));
      mustGoOn();
      // A later comparison confirms that the label stayed gone before releasing its ID.
      return { update, isLabelLeft, isDeletionPending: !isLabelLeft };
    });
  }

  /** An answer needs both sides. Otherwise the person hears that nothing was saved. */
  private async readBoth(): Promise<WAListState> {
    if (!getOpenNumber() || !this.mayLink()) throw new TagLinkError('notReady');
    const page = await this.readWhatsApp();
    if (!page) throw new TagLinkError('notReady');
    if (!(await this.cloud.isRead()) || !(await this.cloud.read())) throw new TagLinkError('notSaved');
    return page;
  }

  /** Apply the removal to the other side. */
  apply(tagId: string, side: Side, ids: string[]): Promise<void> {
    return this.answer(tagId, side, ids, false);
  }

  /** Give them back what they lost, even if the chat has to return first. */
  undo(tagId: string, side: Side): Promise<void> {
    return this.answer(tagId, side, this.held.get(`${side} ${tagId}`) ?? [], true);
  }

  private async answer(tagId: string, side: Side, ids: string[], restore: boolean): Promise<void> {
    const mustGoOn = this.mustGoOn(true);
    await this.exclusive(async () => {
      mustGoOn();
      await this.readBoth();
      mustGoOn();
      const state = await this.stateOf(tagId);
      const link = await settingService.get(linkKey(this.numberOrThrow(), tagId));
      mustGoOn();
      if (!link?.on || !isOf(state, link)) throw new TagLinkError('notReady');
      const answers = { ...state.answers };
      const choice = side === 'removed' ? (restore ? 'label' : 'untag') : (restore ? 'tag' : 'unlabel');
      for (const id of ids) if (state.asked?.includes(id)) answers[id] = choice;
      await dbUtils.setSetting(STATE_PREFIX + tagId, {
        ...state, answers, asked: state.asked?.filter(id => !answers[id]),
      });
      const shown = this.view.links[tagId];
      if (shown) this.show(tagId, { ...shown, [side]: shown[side].filter(id => !answers[id]) });
      if (side === 'removed') this.answered = tagId;
      try {
        mustGoOn();
        await this.follow('read');
      } finally {
        this.answered = '';
      }
    });
  }

  private onSession = () => this.runSoon();

  private beforeEdit = (event: Event) => {
    const number = getOpenNumber();
    const check = this.mustGoOn();
    const detail = (event as CustomEvent).detail;
    detail.check = check;
    if (!number || !this.mayLink()) return;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1000); });
    detail.prepare = this.readWhatsApp('', deadline).finally(() => clearTimeout(timer)).then(page => ({
      check,
      saved: async (db: ReturnType<typeof getCurrentDatabase>, before: DbContact, after: DbContact) => {
        check();
        detail.links = await recordEdit(db, number, this.session, page?.lists && page.chatIds ? page : null, before, after);
        check();
      },
    }));
  };

  private onEdit = (event: Event) => {
    this.forget();
    const { id, before = [], after = [], links } = (event as CustomEvent).detail ?? {};
    for (const name of new Set([...before, ...after])) {
      if (before.includes(name) === after.includes(name)) continue;
      const key = `${id} ${name}`;
      this.takenHere.delete(key);
      this.givenHere.delete(key);
      const link = links?.get(name);
      if (link) (after.includes(name) ? this.givenHere : this.takenHere).set(key, { ...link, at: Date.now() });
    }
    this.runSoon();
  };

  private onLabelEvent = ({ payload }: { payload?: any }) => {
    if ((payload?.number && payload.number !== getOpenNumber()) || (payload?.page && payload.page !== this.page)) return;
    for (const label of payload?.labelIds ?? []) {
      const key = `${label} ${payload.chatId}`;
      if (payload.type === 'remove') this.removals.add(key);
      else this.removals.delete(key);
    }
    this.scheduleRead(SOON_MS);
  };

  /** Focus, opening a chat or opening the tag manager. */
  refresh = () => this.scheduleRead(0);

  /** Keep one pending read, separate from edits and the deadlines for confirming removals. */
  private scheduleRead(delay: number): void {
    if (!this.timer) return;
    if (this.probe) {
      if (delay) return;
      clearTimeout(this.probe);
    }
    const remaining = isWithin(this.lastRead, MIN_READ_MS) ? this.lastRead! + MIN_READ_MS - Date.now() : 0;
    this.probe = setTimeout(() => {
      this.probe = null;
      if (this.readQueued) return;
      this.readQueued = true;
      void this.exclusive(async () => {
        this.readQueued = false;
        if (!this.timer) return;
        // A scheduled comparison already includes a fresh read.
        if (this.soon && this.comparisonAt >= Date.now() && this.comparisonAt < Date.now() + MIN_READ_MS) return;
        if (isWithin(this.lastRead, MIN_READ_MS)) return this.refresh();
        await this.follow('unread', 'probe');
      }).catch(error => {
        this.readQueued = false;
        debugLogger.warn('Could not refresh WhatsApp lists:', error);
      });
    }, Math.max(delay, remaining));
  }

  private runSoon(): void {
    this.scheduleComparison(SOON_MS);
  }

  private scheduleComparison(ms: number): void {
    if (!this.timer) return;
    // A change made while comparing must still get its own pass.
    if (this.soon && this.comparisonAt <= Date.now() + ms && this.comparisonAt >= Date.now() - EVERY_MS) return;
    this.comparisonAt = Date.now() + ms;
    if (this.soon) clearTimeout(this.soon);
    this.soon = setTimeout(() => {
      this.soon = null;
      const mode = ms === EVERY_MS && document.hidden ? 'probe' : 'timer';
      void this.exclusive(() => this.follow('unread', mode)).catch(error => debugLogger.warn('Tag comparison failed:', error));
    }, ms);
  }

  /** One at a time, also over several tabs. */
  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const locked = async () => {
      if (typeof navigator === 'undefined' || !navigator.locks) return run();
      return navigator.locks.request(`tags:${getCurrentDatabase().name}`, run) as Promise<T>;
    };
    const result = this.queue.then(locked, locked);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private numberOrThrow(): string {
    const number = getOpenNumber();
    if (!number) throw new TagLinkError('notReady');
    return number;
  }

  private mayEdit(): boolean {
    const { pages, operations } = normalizeExtensionPermissions(authService.getState().lastPermissions);
    return mayWorkLocally() && pages.contacts === true && operations['contacts:update'] === true;
  }

  private mayLink = (): boolean => this.mayEdit() && authService.isAuthenticated();

  /** Tells later whether the work may still go on. `isLink`: also for changes in WhatsApp. */
  private watch(isLink: boolean): () => boolean {
    const isSame = watchAccount();
    const number = getOpenNumber();
    return () => isSame() && getOpenNumber() === number && (isLink ? this.mayLink() : this.mayEdit());
  }

  /** Call it when the person asks for something, because the work may start later. */
  private mustGoOn(isLink = false): MustGoOn {
    return stopUnless(this.watch(isLink));
  }

  /** A refusal is an answer with `error`. */
  private ask = async <T>(type: string, payload: object = {}): Promise<T> => {
    try {
      if (type !== 'GET_LISTS' && type !== 'GET_LIST_NAME') {
        this.writeCount++;
        this.snapshot = '';
      }
      return await whatsappService.request(type, { ...payload, expectedNumber: this.numberOrThrow() });
    } catch (error: any) {
      if (error?.answered) return { error: error.message } as T;
      throw new NoAnswer(error?.message);
    }
  };

  private readWhatsApp(): Promise<WAListState | null>;
  private readWhatsApp(revision: string): Promise<WAListState | null | 'unchanged'>;
  private readWhatsApp(revision: '', deadline: Promise<null>): Promise<WAListState | null>;
  private async readWhatsApp(revision = '', deadline?: Promise<null>): Promise<WAListState | null | 'unchanged'> {
    this.lastRead = Date.now();
    const reading = this.ask<WAListState | { unchanged: true }>('GET_LISTS', { revision }).catch(() => null);
    const state = await (deadline ? Promise.race([reading, deadline]) : reading);
    if (revision && state && 'unchanged' in state && state.unchanged) return 'unchanged';
    if (state && 'lists' in state && Array.isArray(state.lists) && Array.isArray(state.chatIds)) {
      state.readAt ??= this.lastRead;
      const gaps = new Set(state.lists.filter(label => label.unreadable).map(label => label.id));
      if (!state.hasLabels || gaps.size) {
        this.lastIncomplete = state.readAt;
        for (const records of [this.firstSeen, this.removals]) {
          for (const key of records.keys()) {
            if (!state.hasLabels || gaps.has(key.split(' ', 1)[0])) records.delete(key);
          }
        }
      }
      return state;
    }
    this.failedReads++;
    this.lastIncomplete = Date.now();
    this.snapshot = '';
    this.firstSeen.clear();
    this.removals.clear();
    this.setView({ ...this.view, isKnown: false });
    return null;
  }

  private async linksOf(number: string): Promise<Map<string, Link>> {
    const prefix = linkPrefix(number);
    return new Map((await settingService.list())
      .filter(({ key, value }) => key.startsWith(prefix) && value)
      .map(({ key, value }) => [key.slice(prefix.length), value as Link]));
  }

  private stateOf = (tagId: string): Promise<State | null> => dbUtils.getSetting(STATE_PREFIX + tagId, null);

  private async unlink(mustGoOn: MustGoOn, number: string, tagId: string, labelId?: string, name?: string): Promise<void> {
    mustGoOn();
    await settingService.set(linkKey(number, tagId), { on: false, ...(labelId && { labelId, name }) });
    mustGoOn();
    await dbUtils.deleteSetting(STATE_PREFIX + tagId);
    this.observedNames.delete(linkKey(number, tagId));
    this.compared.delete(tagId);
    this.begun.delete(tagId);
    this.show(tagId, linkView(false));
  }

  private show(tagId: string, link: TagLinkView['links'][string]): void {
    this.setView({ ...this.view, links: { ...this.view.links, [tagId]: link } });
  }

  private setView(view: TagLinkView, content = false): void {
    const changed = JSON.stringify(view) !== JSON.stringify(this.view);
    this.view = view;
    if (changed || content) window.dispatchEvent(new CustomEvent(TAG_LINKS_EVENT, { detail: { content } }));
  }

  private async checkSource(source: Source, mustGoOn: MustGoOn): Promise<void> {
    mustGoOn();
    const key = linkKey(source.number, source.tagId);
    const link = await settingService.get(key);
    mustGoOn();
    if (getOpenNumber() !== source.number || this.switchingOff.has(key) || !matches(link, source)) {
      throw new Error('Tag link changed');
    }
  }

  /** Once started, the local rename belongs to the tag ID and can finish without WhatsApp. */
  private async renameHere(tag: DbCustomTag, name: string, mustGoOn: MustGoOn, source?: Source): Promise<(contacts: DbContact[]) => DbContact[]> {
    mustGoOn();
    await dbUtils.setSetting(RENAME_PREFIX + tag.id, { from: tag.name, to: name, source } satisfies Rename);
    mustGoOn();
    const result = await this.finishRename(tag.id!, mustGoOn);
    if (!result) throw new TagLinkError('nameTaken');
    return result.update;
  }

  private async finishRename(tagId: string, mustGoOn: MustGoOn): Promise<{ tag: DbCustomTag; update: (contacts: DbContact[]) => DbContact[] } | null> {
    const rename: Rename | null = await dbUtils.getSetting(RENAME_PREFIX + tagId, null);
    if (!rename) return null;
    mustGoOn();
    const tags = await customTagService.list();
    mustGoOn();
    const tag = tags.find(item => item.id === tagId);
    if (!tag) {
      await dbUtils.deleteSetting(RENAME_PREFIX + tagId);
      return null;
    }
    const target = sameName(tag.name, rename.from) ? rename.to : tag.name;
    const occupied = (name: string) => tags.some(item => item.id !== tagId && sameName(item.name, name));
    if (occupied(target)) {
      await dbUtils.deleteSetting(RENAME_PREFIX + tagId);
      return null;
    }
    const originals = (await contactService.list()).filter(contact => tagsOf(contact).includes(tag.name) && !tagsOf(contact).includes(target));
    mustGoOn();
    const steps: Array<(contacts: DbContact[]) => DbContact[]> = [];
    for (const previous of new Set([rename.from, rename.to])) {
      if (previous === target || occupied(previous)) continue;
      steps.push(await replaceTag(contactsWhile(mustGoOn), previous, target, mustGoOn));
      mustGoOn();
    }
    const latest = await customTagService.get(tagId);
    mustGoOn();
    if (!latest || latest.name !== tag.name) throw new Error('Tag changed during rename');
    if (tag.name !== target) {
      const conflict = (await customTagService.list()).some(item => item.id !== tagId && sameName(item.name, target));
      mustGoOn();
      if (conflict) {
        // Only restore contacts that belonged to this tag before the rename.
        const service = contactsWhile(mustGoOn);
        for (const contact of originals) {
          await service.editStoredTags(contact, names => names.map(name => name === target ? tag.name : name));
        }
        if (rename.source) {
          const { number, labelId } = rename.source;
          await this.unlink(mustGoOn, number, tagId, labelId, target);
        }
        mustGoOn();
        await dbUtils.deleteSetting(RENAME_PREFIX + tagId);
        return null;
      }
      await customTagService.rename(tagId, target);
    }
    mustGoOn();
    const remaining = await getCurrentDatabase().contacts.filter(contact => tagsOf(contact).some(name =>
      name !== target && (name === rename.from || name === rename.to) && !occupied(name))).first();
    mustGoOn();
    if (remaining) throw new Error('Tag rename is not finished');
    if (rename.source && target === rename.to) {
      const state = await this.stateOf(tagId);
      mustGoOn();
      if (isOf(state, { ...rename.source, on: true })) {
        await dbUtils.setSetting(STATE_PREFIX + tagId, { ...state, name: target });
        mustGoOn();
      }
    }
    await dbUtils.deleteSetting(RENAME_PREFIX + tagId);
    return { tag: { ...tag, name: target }, update: rows => steps.reduce((list, step) => step(list), rows) };
  }

  /** Whether something has been so for a while. */
  private hasLasted(key: string, ms: number, seen: Set<string>, at = this.observation.at): boolean {
    const { labelId } = this.observation;
    key = `${labelId} ${key}`;
    seen.add(key);
    // The clock may have been set back. Then the time starts again.
    const since = Math.min(this.firstSeen.get(key) ?? Infinity, at);
    this.firstSeen.set(key, since);
    const left = since + ms - at;
    if (left > 0) this.nextIn = Math.min(this.nextIn, left);
    return left <= 0;
  }

  /** Stops the same change of one person from being made over and over. */
  private mayChange = (tagId: string) => (contactId: string): boolean => {
    const key = `${tagId} ${contactId}`;
    // As above.
    const times = (this.written.get(key) ?? []).map(time => Math.min(time, Date.now())).filter(time => isWithin(time, SAME_CHANGE_MS));
    if (times.length > 0) this.written.set(key, times);
    if (times.length < SAME_CHANGE_MAX) return true;
    debugLogger.warn('A tag and its label were changed too often and are left alone for a while');
    return false;
  };

  private noteChange(tagId: string, contactId: string): void {
    const key = `${tagId} ${contactId}`;
    this.written.set(key, [...this.written.get(key) ?? [], Date.now()].slice(-SAME_CHANGE_MAX));
  }

  private forget(): void {
    const { name } = getCurrentDatabase();
    if (name === this.database) return;
    this.database = name;
    this.observedNames.clear();
    this.lastIncomplete = 0;
    this.lastComparison = this.lastRead = this.failedAt = undefined;
    this.cloudDelay = 0;
    this.removals.clear();
    this.snapshot = '';
    for (const about of [this.firstSeen, this.written, this.seenLabel, this.takenHere, this.givenHere, this.compared,
      this.begun, this.refusedNames, this.held]) about.clear();
    this.view = { isKnown: false, isEditable: false, links: {} };
  }

  /** `cloud`: whether it was read just now. */
  private async follow(cloud: 'unread' | 'read' = 'unread', mode: 'manual' | 'probe' | 'timer' = 'manual'): Promise<void> {
    this.forget();
    const number = getOpenNumber();
    if (!authService.isAuthenticated()) {
      this.setView({ isKnown: false, isEditable: false, isSignedOut: true, links: {} });
      return;
    }
    if (this.view.isSignedOut) this.setView({ ...this.view, isSignedOut: false });
    if (!number || !this.mayLink()) return;
    const goOn = this.watch(true);
    if (mode !== 'manual' && isWithin(this.failedAt, this.cloudDelay)) return;
    const checkCloud = async (method: keyof Cloud) => {
      const ok = await this.cloud[method]().catch(() => false);
      if (!goOn()) return false;
      if (!ok) {
        this.snapshot = '';
        this.failedAt = Date.now();
        this.cloudDelay = Math.min(300_000, this.cloudDelay * 2 || POLL_MS);
        this.scheduleComparison(this.cloudDelay);
      }
      return ok;
    };
    const probe = !this.cloudDelay && mode === 'probe' && (document.hidden || isWithin(this.lastComparison, EVERY_MS));
    if (!probe && !(await checkCloud('isRead'))) return;
    if (this.cloudDelay && cloud !== 'read') {
      if (!(await checkCloud('read'))) return;
      this.cloudDelay = 0;
      cloud = 'read';
    }
    const mayWrite = () => {
      if (!goOn()) return false;
      if (cloud === 'unread') throw new CloudNeeded();
      return true;
    };
    for (;;) {
      const revision = probe && cloud === 'unread' ? this.snapshot : '';
      const whatsapp = await this.readWhatsApp(revision);
      if (!goOn() || !whatsapp || whatsapp === 'unchanged') return;
      if (probe && cloud === 'unread') {
        if (revision === snapshotOf(whatsapp)) return;
        if (!(await checkCloud('isRead'))) return;
      }
      const writes = this.writeCount;
      const failures = this.failedReads;
      try {
        await this.compareAll({ number, whatsapp, refreshed: cloud === 'read', ...await this.readContacts(whatsapp.readAt), seen: new Set(), goOn, mustGoOn: stopUnless(goOn), mayWrite });
        if (goOn() && failures === this.failedReads) {
          this.cloudDelay = 0;
          this.snapshot = this.writeCount === writes ? snapshotOf(whatsapp) : '';
          this.lastComparison = whatsapp.readAt;
        }
        return;
      } catch (error) {
        if (!(error instanceof CloudNeeded)) throw error;
      }
      if (!(await checkCloud('read'))) return;
      cloud = 'read';
    }
  }

  private async readContacts(startedAt: number): Promise<Pick<Pass, 'contacts' | 'then' | 'now' | 'next' | 'mayHide' | 'startedAt' | 'syncEnabled'>> {
    const contacts = new Contacts();
    const waitingOf = await waitingSince('contact');
    const then: ContactsThen | null = await dbUtils.getSetting(CONTACTS_KEY, null);
    const now = noteContacts(await contacts.list(), then, id => waitingOf(id)?.id);
    const isSyncOn = await isCloudSyncEnabled();
    const mayHide = (id: string) => {
      const waiting = isSyncOn ? waitingOf(id) : undefined;
      return !!waiting && !isWithin(waiting.since, SENDING_MS);
    };
    return { contacts, then, now, next: structuredClone(now), mayHide, startedAt, syncEnabled: isSyncOn };
  }

  private async compareAll(pass: Pass): Promise<void> {
    const { number, whatsapp, contacts, seen, then, now, next, goOn, mustGoOn, mayWrite } = pass;
    const failures = this.failedReads;
    this.nextIn = Infinity;
    this.observation.at = whatsapp.readAt;
    if (whatsapp.page !== this.page) {
      // After a reload nothing is known about what happened in between.
      this.page = whatsapp.page;
      this.seenLabel.clear();
      this.removals.clear();
      this.firstSeen.clear();
      this.compared.clear();
      this.refusedNames.clear();
    }
    let hasNewContent = false;
    const blocked = new Set<string>();
    const deleted = deletionPrefix(number);
    const settings = await dbUtils.getSettings();
    pass.edits = new Map();
    pass.retained = new Set();
    if (!goOn()) return;
    for (const { key, value } of settings) {
      if (!goOn()) return;
      if (key.startsWith(`${STATE_PREFIX}edit:${number}:`)) {
        pass.edits.set(key, value);
        continue;
      }
      if (key.startsWith(deleted)) {
        const tagId = key.slice(deleted.length);
        const link = await settingService.get(linkKey(number, tagId));
        if (!goOn()) return;
        this.observation.labelId = value.labelId;
        if (link?.on !== false || link.labelId !== value.labelId) {
          await dbUtils.deleteSetting(key);
        } else if (!value.settled && value.session && whatsapp.lists.some(label =>
          label.id === value.labelId || sameName(label.name, value.name))) {
          const candidates = whatsapp.lists.filter(label => label.id === value.labelId || sameName(label.name, value.name));
          for (const candidate of candidates) pass.retained.add(candidate.id);
          if (!whatsapp.hasLabels || candidates.some(label => label.unreadable)) continue;
          if (!value.changed && (candidates.length !== 1 || !matchesDeletion(candidates[0], value))) {
            await dbUtils.setSetting(key, { ...value, changed: true });
            continue;
          }
          if (value.changed || value.session === this.session || !whatsapp.isEditable || !mayWrite()) continue;
          if (await customTagService.get(tagId)) continue;
          mustGoOn();
          const active = [...await this.linksOf(number)].some(([, other]) => other.on && other.labelId === value.labelId);
          mustGoOn();
          await dbUtils.setSetting(key, { ...value, session: this.session, changed: active });
          mustGoOn();
          if (!active) {
            const current = await settingService.get(linkKey(number, tagId));
            mustGoOn();
            if (current?.on === false && current.labelId === value.labelId) {
              const result = await this.ask<ListAnswer>('DELETE_LIST', {
                listId: value.labelId, requested: { name: value.name, chats: value.chats },
              }).catch(() => undefined);
              mustGoOn();
              if (result && !result.unknown) await dbUtils.setSetting(key, { ...value, settled: true });
            }
          }
        } else if (whatsapp.hasLabels && !whatsapp.lists.some(label => label.id === value.labelId)
          && this.hasLasted(`deleted ${tagId}`, GONE_MS, seen) && mayWrite()) {
          await this.unlink(mustGoOn, number, tagId);
          mustGoOn();
          await dbUtils.deleteSetting(key);
        }
        continue;
      }
      if (key.startsWith(creationKey(number, ''))) {
        const visible = whatsapp.lists.some(label => creationKey(number, label.name) === key);
        if (!visible && await this.creationExpired(key, value, whatsapp, mustGoOn) && mayWrite()) {
          mustGoOn();
          await dbUtils.deleteSetting(key);
        }
        continue;
      }
      if (!key.startsWith(RENAME_PREFIX) || !mayWrite()) continue;
      const id = key.slice(RENAME_PREFIX.length);
      try {
        if (await this.finishRename(id, mustGoOn)) hasNewContent = true;
      } catch (error) {
        blocked.add(id);
        debugLogger.warn('A tag rename is still pending:', error);
      }
      if (!goOn()) return;
    }
    const twins = new Map<string, Twin>();
    if (await this.linkAlike(pass, twins)) hasNewContent = true;
    if (!goOn()) return;
    const [links, tags] = [await this.linksOf(number), await customTagService.list()];
    const view: TagLinkView = { isKnown: true, isEditable: whatsapp.isEditable, links: {} };
    for (const tag of tags) {
      const link = links.get(tag.id!);
      const start = this.begun.get(tag.id!);
      if (start && (!link?.on || link.labelId !== start.labelId || link.mark !== start.mark)) this.begun.delete(tag.id!);
      if (this.switchingOff.has(linkKey(number, tag.id!))) continue;
      if (blocked.has(tag.id!)) {
        view.links[tag.id!] = { ...(this.view.links[tag.id!] ?? linkView(!!link?.on)), isPending: true };
        continue;
      }
      // The question of `setLinked` stays until it is answered.
      const twin = twins.get(tag.id!) ?? (link && !link.on ? this.view.links[tag.id!]?.twin : undefined);
      if (twin) view.links[tag.id!] = { ...linkView(false), twin };
      if (!link?.on || !link.labelId) {
        // Another device may have switched it off. Later it starts anew, or old members would lose the tag.
        if (link && await this.stateOf(tag.id!) && goOn()) await dbUtils.deleteSetting(STATE_PREFIX + tag.id);
        continue;
      }
      this.observation.labelId = link.labelId;
      const shown = view.links[tag.id!] = linkView(true);
      if (!goOn()) return;
      const label = whatsapp.lists.find(({ id }) => id === link.labelId);
      if (label?.unreadable) {
        const previous = this.view.links[tag.id!];
        if (previous?.on) view.links[tag.id!] = previous;
        continue;
      }
      if (!label) {
        // Without a state this device has never seen it: it may have just been made on another one.
        const wasThere = isOf(await this.stateOf(tag.id!), link);
        if (wasThere && whatsapp.hasLabels && this.hasLasted(`label ${tag.id}`, GONE_MS, seen) && mayWrite()) {
          await this.unlink(mustGoOn, number, tag.id!);
          shown.on = false;
        }
        continue;
      }
      try {
        const { isChanged, endedAs } = await this.followTag(tag, link, label, shown, pass);
        if (isChanged) hasNewContent = true;
        if (endedAs !== undefined && goOn()) {
          await this.unlink(mustGoOn, number, tag.id!, label.id, endedAs);
          view.links[tag.id!] = linkView(false);
        }
      } catch (error) {
        if (error instanceof CloudNeeded) throw error;
        // The other tags go on.
        debugLogger.warn('A tag was not compared with WhatsApp:', error);
        if (error instanceof TagLinkError && error.problem === 'nameTaken') shown.on = false;
        if (error instanceof NoAnswer) shown.isPending = true;
        else shown.isRefused = true;
        contacts.changed();
      }
    }
    if (!goOn()) return;
    // Its own changes may not have reached the cloud.
    const waitingOf = await waitingSince('contact');
    for (const [id, contact] of Object.entries(next.contacts)) {
      const unsent = contact.version !== now.contacts[id]?.version && waitingOf(id)?.id;
      if (unsent) contact.unsent = unsent;
    }
    if (!goOn()) return;
    if (JSON.stringify(next) !== JSON.stringify(then)) await dbUtils.setSetting(CONTACTS_KEY, next);
    if (!goOn()) return;
    for (const key of [...this.firstSeen.keys()]) if (!seen.has(key)) this.firstSeen.delete(key);
    if (failures !== this.failedReads) view.isKnown = false;
    this.setView(view, hasNewContent);
    this.scheduleComparison(Math.min(EVERY_MS, this.nextIn + SOON_MS));
  }

  /** When reconnecting, ask about different lists even if one has become empty. */
  private async twinOf(tag: DbCustomTag, label: WAList, whatsapp: WAListState, stored: Contacts, reconnecting = false): Promise<Twin | undefined> {
    const { tagged, labelled, withChat } = await this.sidesOf(tag, label, [], whatsapp, stored);
    const contactOf = contactsByChat(await stored.list(), whatsapp.linked);
    // Also those who are not stored here.
    const there = new Set((label.storedChats ?? label.chats).filter(isPerson).map(chat => contactOf.get(chat) ?? chat));
    if (!reconnecting && (tagged.size === 0 || there.size === 0)) return undefined;
    const both = [...labelled.keys()].filter(id => tagged.has(id)).length;
    const isSame = both === there.size && [...tagged].every(id => labelled.has(id) || !withChat.has(id));
    const unknown = [...there].filter(chat => !labelled.has(chat)).length;
    return isSame ? undefined : { here: tagged.size, there: there.size, both, unknown };
  }

  /** Links tags and labels of the same name, and makes tags for the other labels. */
  private async linkAlike({ number, whatsapp, contacts, goOn, mayWrite, retained }: Pass, twins: Map<string, Twin>): Promise<boolean> {
    const links = [...await this.linksOf(number)];
    const tags = await customTagService.list();
    // A different device may have switched off under the name from before our last reading.
    for (const [tagId, link] of links) {
      if (link.on || !link.labelId) continue;
      const observed = this.observedNames.get(linkKey(number, tagId));
      if (!observed || sameName(observed, link.name ?? '') ||
        !whatsapp.lists.some(item => item.id === link.labelId && sameName(item.name, observed))) continue;
      if (!mayWrite()) return false;
      const latest = await settingService.get(linkKey(number, tagId));
      if (!goOn() || latest?.on !== false || latest.labelId !== link.labelId) return false;
      link.name = observed;
      await settingService.set(linkKey(number, tagId), { ...latest, name: observed });
    }
    const isKnown = (label: WAList) => links.some(([, link]) => link.labelId === label.id
      // A label that was let go and has another name since then is a new one.
      && (link.on || sameName(link.name ?? '', label.name)));
    const found = whatsapp.lists.flatMap(label => {
      // WhatsApp has some of its own that nobody uses.
      if (label.unreadable || retained?.has(label.id) || isKnown(label) || (label.isPreset && label.chats.length === 0)) return [];
      const tag = tags.find(({ name }) => sameName(name, label.name));
      // Somebody switched it off, or it belongs to another label.
      return tag && links.some(([tagId]) => tagId === tag.id) ? [] : [{ label, tag }];
    });
    for (const entry of [...found]) {
      const twin = entry.tag && await this.twinOf(entry.tag, entry.label, whatsapp, contacts);
      if (!twin) continue;
      twins.set(entry.tag!.id!, twin);
      found.splice(found.indexOf(entry), 1);
    }
    // Another device may have just made it, and the tag is only in the cloud yet.
    if (found.length === 0 || !mayWrite()) return false;
    const names: string[] = [];
    let isNew = false;
    for (const { label, tag } of found) {
      if (!goOn()) return isNew;
      if (names.some(name => sameName(name, label.name))) continue;
      names.push(label.name);
      let tagId = tag?.id;
      if (!tagId) {
        // Other devices see the label at the same moment: with the same ID they make the same tag. The cloud never takes the
        // ID of a deleted tag again, but its link is still known, and the next ID is the same everywhere too.
        const base = `wa-label-${number}-${label.id}-${hash(label.name)}`;
        let id = base;
        for (let next = 2; links.some(([other]) => other === id) || await customTagService.get(id); next++) id = `${base}-${next}`;
        if (!goOn()) return isNew;
        tagId = (await customTagService.create({ id, name: label.name, ...(label.colorHex && { color: label.colorHex }) } as any)).id!;
        isNew = true;
        if (!goOn()) return isNew;
      }
      if (!goOn() || this.switchingOff.has(linkKey(number, tagId))) continue;
      await settingService.set(linkKey(number, tagId), { on: true, labelId: label.id, name: label.name });
      if (!goOn()) return isNew;
      await dbUtils.deleteSetting(creationKey(number, label.name));
      this.begun.set(tagId, { at: whatsapp.readAt, labelId: label.id });
    }
    return isNew;
  }

  /** Who has the tag, the label and a chat. */
  private async sidesOf(tag: DbCustomTag, label: WAList, members: string[], whatsapp: WAListState, stored: Contacts) {
    const contacts = (await stored.list()).filter(({ id }) => isPerson(id));
    const contactOf = contactsByChat(contacts, whatsapp.linked);
    const chatsOf = (chats: string[]) => {
      const found = new Map<string, string[]>();
      for (const chat of chats) {
        const id = contactOf.get(chat);
        // The chat with the ID of the contact comes first: a label is added to that one.
        const others = found.get(id!) ?? [];
        if (id) found.set(id, chat === id ? [chat, ...others] : [...others, chat]);
      }
      return found;
    };
    return {
      contactOf,
      byId: new Map(contacts.map(contact => [contact.id, contact])),
      tagged: new Set(contacts.filter(contact => tagsOf(contact).includes(tag.name)).map(({ id }) => id)),
      labelled: chatsOf(label.chats),
      members: new Set(members.flatMap(id => contactOf.get(id) ?? [])),
      withChat: chatsOf(whatsapp.chatIds),
      unknown: label.chats.filter(chat => isPerson(chat) && !contactOf.has(chat)),
    };
  }

  /** `endedAs`: the two cannot stay together, and this is the name that the label had. */
  private async followTag(
    tag: DbCustomTag, link: Link, label: WAList, shown: TagLinkView['links'][string], pass: Pass,
  ): Promise<{ isChanged: boolean; endedAs?: string }> {
    const { whatsapp, contacts: stored, seen, then, now, next, mayHide, goOn, mustGoOn, mayWrite } = pass;
    const tagId = tag.id!;
    const source = { number: pass.number, tagId, labelId: label.id, mark: link.mark };
    const key = linkKey(pass.number, tagId);
    const active = () => goOn() && !this.switchingOff.has(key);
    const stillLinked = async () => {
      if (!active()) return false;
      const current = await settingService.get(key);
      return active() && matches(current, source);
    };
    const checkLink = () => this.checkSource(source, mustGoOn);
    const checkActive = stopUnless(active);
    const readLabel = async () => {
      checkActive();
      const read = await this.readWhatsApp(whatsapp.revision ?? '');
      checkActive();
      const current = read === 'unchanged' ? whatsapp : read;
      const fresh = current?.lists.find(item => item.id === label.id);
      if (!current || current.page !== whatsapp.page || !fresh || fresh.unreadable) throw new NoAnswer();
      return { current, fresh };
    };
    this.observedNames.set(key, label.name);
    const before = await this.stateOf(tagId);
    const isBegun = isWithin(this.begun.get(tagId)?.at, LIVE_MS, whatsapp.readAt) && !isOf(before, link);
    const isLive = isWithin(this.compared.get(tagId), LIVE_MS, whatsapp.readAt) && isOf(before, link);
    const formerName = isOf(before, link) ? before.name : '';
    const state: State = isOf(before, link) ? { ...before } : { labelId: label.id, name: '', members: [], ...(link.mark && { mark: link.mark }) };
    let sides = await this.sidesOf(tag, label, state.members, whatsapp, stored);
    let isChanged = false;

    let lastSaved = JSON.stringify(before);
    const waitForReply = () => {
      const delay = Math.min(300_000, (state.retry?.delay ?? 0) * 2 || POLL_MS);
      state.retry = { at: Date.now(), delay };
      this.nextIn = Math.min(this.nextIn, delay);
      shown.isPending = true;
    };
    const waitingForReply = () => {
      if (!state.retry || !isWithin(state.retry.at, state.retry.delay)) return false;
      this.nextIn = Math.min(this.nextIn, state.retry.at + state.retry.delay - Date.now());
      shown.isPending = true;
      return true;
    };
    const pendingNames = state.pendingNames ?? [];
    if (pendingNames.some(name => sameName(name, label.name))) {
      // A delayed rename is the result of our earlier request, even if the tag has changed again.
      state.name = label.name;
      delete state.retry;
      state.pendingNames = pendingNames.filter(name => !sameName(name, label.name));
      if (!state.pendingNames.length) delete state.pendingNames;
    }
    if (sameName(tag.name, label.name)) {
      state.name = tag.name;
    } else {
      const isRenamedThere = Boolean(state.name) && !sameName(state.name, label.name);
      const isEmpty = ![...sides.members].some(id => sides.withChat.has(id)) && !label.chats.some(isPerson);
      if (isRenamedThere && !isEmpty && ![...sides.members].some(id => sides.labelled.has(id))) {
        // Another name and other people: WhatsApp may have given the ID of a deleted label to a new one.
        return mayWrite() ? { isChanged, endedAs: state.name } : { isChanged };
      }
      if (isRenamedThere && sameName(state.name, tag.name)) {
        if (!mayWrite()) return { isChanged };
        const isTaken = (await customTagService.list()).some(other => other.id !== tagId && sameName(other.name, label.name));
        if (isTaken) return { isChanged, endedAs: label.name };
        const currentName = await this.ask<string | null>('GET_LIST_NAME', { listId: label.id });
        if (currentName !== label.name) return { isChanged };
        await checkLink();
        await this.renameHere(tag, label.name, mustGoOn, source);
        stored.changed();
        tag = { ...tag, name: label.name };
        state.name = label.name;
        isChanged = true;
        sides = await this.sidesOf(tag, label, state.members, whatsapp, stored);
      } else if (whatsapp.isEditable && !waitingForReply()) {
        // The tag was renamed, or both were: the tags are the base.
        const wish = JSON.stringify([label.id, label.name, tag.name]);
        const refusals = this.refusedNames.get(wish) ?? 0;
        if (refusals >= SAME_CHANGE_MAX) {
          shown.isRefused = true;
        } else {
          if (!mayWrite()) return { isChanged };
          if (!(await stillLinked())) return { isChanged };
          const currentName = await this.ask<string | null>('GET_LIST_NAME', { listId: label.id });
          const latest = await customTagService.get(tagId);
          if (currentName !== label.name || latest?.name !== tag.name || !(await stillLinked())) return { isChanged };
          const saveName = async () => {
            const db = getCurrentDatabase();
            await db.transaction('rw', db.settings, async () => {
              const latest = await this.stateOf(tagId);
              checkActive();
              if (isOf(latest, link)) {
                state.answers = latest.answers;
                state.asked = latest.asked;
              }
              await db.settings.put({ key: STATE_PREFIX + tagId, value: state, updatedAt: new Date() });
              lastSaved = JSON.stringify(state);
            });
          };
          state.pendingNames = [...new Set([...state.pendingNames ?? [], tag.name])];
          await saveName();
          await checkLink();
          const answer = await this.ask<ListAnswer>('RENAME_LIST', { listId: label.id, name: tag.name }).catch(() => undefined);
          if (answer && !answer.unknown && answer.error !== 'not_renamed') {
            state.pendingNames = state.pendingNames.filter(name => !sameName(name, tag.name));
            if (!state.pendingNames.length) delete state.pendingNames;
          }
          if (!answer || answer.unknown) {
            waitForReply();
            await checkLink();
            await saveName();
            return { isChanged };
          } else if (answer.error) {
            shown.isRefused = true;
            this.refusedNames.set(wish, refusals + 1);
          } else {
            state.name = tag.name;
            this.observedNames.set(key, tag.name);
            delete state.retry;
          }
        }
      }
    }
    if (!goOn()) return { isChanged };

    const { byId, contactOf, tagged, labelled, members, withChat, unknown } = sides;
    shown.unknownChats = unknown.length;
    const others = isOf(before, link) ? unknown.filter(chat => state.others?.includes(chat)) : unknown;
    shown.newChats = unknown.length - others.length;
    shown.noChat = [...tagged].filter(id => !withChat.has(id)).length;
    const deletedAt = (id: string, reading = whatsapp) => {
      const last = this.seenLabel.get(`${label.id} ${id}`);
      const chats = [id, reading.linked[id], whatsapp.linked[id], last?.linked, ...(last?.sightings.keys() ?? []), ...(withChat.get(id) ?? [])];
      return Math.max(0, ...chats.map(chat => chat ? reading.removedChats[chat] ?? 0 : 0));
    };
    // Keep former members until their chat can be read again.
    const comparable = new Set(withChat.keys());
    const changes = compare({ tagged, labelled: new Set(labelled.keys()), members, withChat: comparable });
    const awaitingChats = { ...state.awaitingChats };
    const loaded = new Set(whatsapp.chatIds);
    const hidden = new Set((label.storedChats ?? []).filter(chat => !loaded.has(chat)).map(chat => contactOf.get(chat)));
    const unavailable = (id: string) => hidden.has(id) || !withChat.has(id) || !byId.has(id)
      || awaitingChats[id]?.some(chat => !withChat.get(id)?.includes(chat));
    for (const id of members) {
      if (unavailable(id)) {
        changes.members.add(id);
      }
    }
    const unseen = new Set(state.unseen);
    if (!isLive) for (const id of byId.keys()) {
      if (unavailable(id) && tagged.has(id) !== members.has(id)) unseen.add(id);
    }
    const resume = new Set<string>();
    const asked = new Set(state.asked);
    const discard: string[] = [];
    for (const [key, edit] of pass.edits ?? []) {
      if (edit.tagId !== tagId) continue;
      const { id, wanted } = edit;
      const current = now.contacts[id];
      const chats = [...withChat.get(id) ?? []].sort();
      if (tagged.has(id) !== wanted || edit.mark !== link.mark || edit.labelId !== label.id || edit.name !== tag.name
        || !byId.has(id) || (withChat.has(id) && tagged.has(id) === labelled.has(id))) {
        discard.push(key);
        continue;
      }
      if (edit.session === this.session) continue;
      if (edit.created !== current?.created || edit.version !== current?.version || state.pending?.[id] !== undefined
        || deletedAt(id) > edit.readAt || !pass.syncEnabled || unavailable(id) || !whatsapp.hasLabels || current.unsent || mayHide(id)
        || JSON.stringify(chats) !== JSON.stringify(edit.chats)
        || JSON.stringify([...labelled.get(id) ?? []].sort()) !== JSON.stringify(edit.labelled)) {
        // Losing the evidence during confirmation cannot turn a restart into a live edit.
        if (unavailable(id)) unseen.add(id);
        else asked.add(id);
        discard.push(key);
        continue;
      }
      if (!isLive && !pass.refreshed) mayWrite();
      resume.add(id);
    }
    const answers = { ...state.answers };
    const chosen = { tag: [] as string[], untag: [] as string[], label: [] as string[], unlabel: [] as string[] };
    for (const [id, choice] of Object.entries(answers)) {
      if (!byId.has(id)) continue;
      const wanted = choice === 'label' || choice === 'tag';
      if (tagged.has(id) !== wanted) chosen[wanted ? 'tag' : 'untag'].push(id);
      if (unavailable(id)) continue;
      if (labelled.has(id) !== wanted) chosen[wanted ? 'label' : 'unlabel'].push(id);
      else if (tagged.has(id) === wanted) delete answers[id];
    }
    for (const side of ['tag', 'untag', 'label', 'unlabel'] as const) {
      // Another chat cannot settle or reverse a write while its original chat is missing.
      changes[side] = changes[side].filter(id => !answers[id] && !(state.pending?.[id] !== undefined && unavailable(id)));
    }
    const known = new Set((await customTagService.list()).map(({ name }) => name));
    const hasUnknownTag = (id: string) => tagsOf(byId.get(id)!).some(name => !known.has(name));
    // A manual edit belongs to the link active when the contact was saved.
    for (const edits of [this.takenHere, this.givenHere]) {
      for (const [key, edit] of edits) {
        if (key.slice(key.indexOf(' ') + 1) !== tag.name) continue;
        if (edit.tagId !== tagId || edit.labelId !== label.id || edit.mark !== link.mark
          || (!isLive && !isWithin(edit.at, LIVE_MS))) edits.delete(key);
      }
    }
    for (const id of unseen) {
      if (unavailable(id)) continue;
      unseen.delete(id);
      if (!answers[id] && !this.givenHere.has(`${id} ${tag.name}`) && !this.takenHere.has(`${id} ${tag.name}`)
        && tagged.has(id) !== labelled.has(id)) {
        asked.add(id);
        resume.delete(id);
      }
    }
    if (unseen.size) state.unseen = [...unseen];
    else delete state.unseen;
    const pending = { ...state.pending };
    for (const [id, wanted] of Object.entries(pending)) {
      if (unavailable(id) || labelled.has(id) !== wanted) continue;
      // A late reply can reverse a newer edit. Let the person decide which one to keep.
      if (tagged.has(id) !== wanted && !answers[id]) asked.add(id);
      delete pending[id];
    }
    const doubts: string[] = [];
    /** Until there is an answer nothing happens to those for whom it is not certain which side is newer. */
    const onlySure = (ids: string[], isSure: (id: string) => boolean) => ids.filter(id => {
      if (isSure(id)) return true;
      doubts.push(id);
      return false;
    });
    // What it saw before a break is too old, and so is what a person did then: others may have changed it since.
    if (!isLive) {
      for (const key of [...this.seenLabel.keys()]) if (key.startsWith(`${label.id} `)) this.seenLabel.delete(key);
    }
    // A deliberate edit supersedes the direction inferred from the previous membership.
    const manual = (id: string, add: boolean) => (add ? this.givenHere : this.takenHere).has(`${id} ${tag.name}`);
    for (const [from, to] of [['untag', 'label'], ['tag', 'unlabel']] as const) {
      changes[from] = changes[from].filter(id => {
        if (!resume.has(id) && !manual(id, to === 'label')) return true;
        changes[to].push(id);
        return false;
      });
    }
    const hadLabel = (id: string, reading = whatsapp) => {
      const last = this.seenLabel.get(`${label.id} ${id}`);
      if (!last || last.at <= deletedAt(id, reading)) return false;
      for (const [chat, at] of last.sightings) if (reading.removedChats[chat] >= at) return false;
      return true;
    };
    // Somebody may have taken the label off after another device had added it.
    changes.label = onlySure(changes.label, id => !asked.has(id) &&
      (isBegun || resume.has(id) || manual(id, true) || (!hadLabel(id) && isLive)));
    // Where labels cannot be changed there is nothing to decide.
    const unsureLabel = whatsapp.isEditable ? [...doubts] : [];
    // Use the same evidence when planning a removal and immediately before applying it.
    const removal = (id: string, reading: WAListState, list: WAList, current: typeof sides) => {
      if (current.labelled.has(id) || !current.tagged.has(id) || !current.withChat.has(id)) return 'wait';
      const missing = [...current.members].filter(who => current.tagged.has(who)
        && current.withChat.has(who) && !current.labelled.has(who));
      const empty = !list.chats.some(isPerson);
      if (asked.has(id) || pending[id] === true || isMassRemoval(missing.length, current.members.size, empty)) return 'ask';
      if (!this.hasLasted(`person ${tagId} ${id}`, GONE_MS, seen, reading.readAt)) return 'wait';
      const carriers = [...this.seenLabel.get(`${list.id} ${id}`)?.sightings.keys() ?? []];
      const moved = current.unknown.some(chat => !others.includes(chat)) || current.labelled.has(reading.linked[id]);
      const reported = carriers.length && carriers.every(chat => this.removals.has(`${list.id} ${chat}`));
      return !moved && hadLabel(id, reading) && (!empty || reported) ? 'remove' : 'ask';
    };
    const unsure = unsureLabel.filter(id => asked.has(id) || this.hasLasted(`ask ${tagId} ${id}`, GONE_MS, seen));
    const sure: string[] = [];
    for (const id of changes.untag) {
      const decision = removal(id, whatsapp, label, sides);
      if (decision === 'remove') sure.push(id);
      if (decision === 'ask') unsure.push(id);
    }
    const untag = this.hold(tagId, 'removed', sure, unsure, shown);
    const settled = this.answered === tagId ? unknown : others;
    if (settled.length > 0) state.others = [...settled].sort();
    else delete state.others;
    for (const key of [...this.seenLabel.keys()]) {
      const id = key.slice(label.id.length + 1);
      // Then nobody has taken the label off: it is gone on both sides, or with the chat.
      if (key.startsWith(`${label.id} `) && (!tagged.has(id) || !comparable.has(id))) {
        this.seenLabel.delete(key);
      }
    }
    for (const [id, chats] of labelled) {
      const key = `${label.id} ${id}`;
      const at = whatsapp.readAt;
      const sightings = this.seenLabel.get(key)?.sightings ?? new Map<string, number>();
      for (const chat of chats) {
        sightings.set(chat, at);
        this.removals.delete(`${label.id} ${chat}`);
      }
      this.seenLabel.set(key, { at, chats, linked: whatsapp.linked[id], sightings });
    }

    // While nobody knew whose chat it is, a person may have taken the tag off. So nobody gets it from there without a question.
    const { linked } = whatsapp;
    const unmatched = new Set([...state.unmatched ?? [], ...unknown,
      // The other contact of this person had both, and has lost the tag.
      ...label.chats.filter(chat => members.has(linked[chat]) && !tagged.has(linked[chat]) && contactOf.get(chat) === chat)]);
    // Nobody can have taken anything off a contact that nobody has edited yet.
    const isNew = (id: string) => !asked.has(id) && isUnedited(id, then, now, tagged.has(linked[id]) ? undefined : linked[id]) && !isDeletedInCloud(id);
    const lateFound = changes.tag.filter(id => !isNew(id) && labelled.get(id)!.every(chat => unmatched.has(chat)));
    const late = new Set(lateFound);
    // The tag can have been given and taken off again since the last comparison.
    const hadNoTag = (id: string) => neverHadTag(id, formerName, isOf(before, link) && before.contacts === then?.id ? then : null, now);
    changes.tag = onlySure(changes.tag.filter(id => !late.has(id)), id => !asked.has(id) && pending[id] !== false
      && (isBegun || (!mayHide(id) && (isNew(id) || hadNoTag(id)))));
    // The same for the label. And a contact that was deleted and saved again has lost its tags without anybody wanting that.
    const sureUnlabel = onlySure(changes.unlabel, id => !asked.has(id) && (this.takenHere.has(`${id} ${tag.name}`)
      || resume.has(id) || (isLive && !mayHide(id) && isSameContact(id, then, now))));
    const isEven = (id: string) => !unavailable(id) && ((tagged.has(id) && labelled.has(id))
      || (!tagged.has(id) && !labelled.has(id) && this.hasLasted(`even ${tagId} ${id}`, GONE_MS, seen)));
    // Another device may have just made them the same.
    if (doubts.some(id => !asked.has(id))) mayWrite();
    state.contacts = now.id;
    // What a person did is done. An edit that is newer than these contacts still counts.
    for (const id of byId.keys()) {
      if (unavailable(id) || tagged.has(id) !== labelled.has(id)) continue;
      for (const edits of [this.takenHere, this.givenHere]) {
        if ((edits.get(`${id} ${tag.name}`)?.at ?? Infinity) < pass.startedAt) edits.delete(`${id} ${tag.name}`);
      }
    }
    const same = new Set([...changes.members].flatMap(id => labelled.get(id) ?? []));
    const isOver = (chat: string) => same.has(chat) || (!label.chats.includes(chat) && this.hasLasted(`left ${label.id} ${chat}`, GONE_MS, seen));
    const unsettled = [...unmatched].filter(chat => !isOver(chat));
    if (unsettled.length > 0) state.unmatched = unsettled.sort();
    else delete state.unmatched;

    const lasting = doubts.filter(id => labelled.has(id) && (whatsapp.isEditable || !members.has(id))
      && (hasUnknownTag(id) ? this.hasLasted(`rename ${tagId} ${id}`, RENAME_MS, seen) : asked.has(id) || this.hasLasted(`ask ${tagId} ${id}`, GONE_MS, seen)));
    const unlabel = this.whomToUnlabel(tag, sureUnlabel, [...lateFound, ...lasting], members.size, tagged.size === 0, shown, seen, hasUnknownTag);

    for (const id of asked) {
      if (!unavailable(id) || !byId.has(id)) continue;
      const side = tagged.has(id) ? 'removed' : 'untagged';
      if (!shown[side].includes(id)) shown[side].push(id);
      this.held.set(`${side} ${tagId}`, shown[side]);
    }
    if ([...shown.removed, ...shown.untagged].some(id => !state.asked?.includes(id))) mayWrite();
    const waiting = new Set([...asked, ...doubts, ...lateFound, ...shown.removed, ...shown.untagged].filter(id => !isEven(id)));
    if (!Object.keys(pending).length && !state.pendingNames?.length) delete state.retry;
    const delayWrites = waitingForReply();
    const may = this.mayChange(tagId);
    const todo = {
      tag: [...changes.tag, ...chosen.tag].filter(may),
      untag: [...untag, ...chosen.untag].filter(may),
      label: whatsapp.isEditable && !delayWrites ? [...changes.label, ...chosen.label].filter(may) : [],
      unlabel: whatsapp.isEditable && !delayWrites ? [...unlabel, ...chosen.unlabel].filter(id => !hidden.has(id) && may(id)) : [],
    };
    const persist = async () => {
      const table = getCurrentDatabase().settings;
      const latest: State | undefined = (await table.get(STATE_PREFIX + tagId))?.value;
      checkActive();
      // A manual edit can cancel a decision while a page request is in flight.
      for (const id of Object.keys(answers)) {
        if (before?.answers?.[id] && !latest?.answers?.[id]) delete answers[id];
      }
      for (const id of new Set([...Object.keys(awaitingChats), ...waiting, ...Object.keys(answers), ...Object.keys(pending)])) {
        if (!waiting.has(id) && !answers[id] && pending[id] === undefined) delete awaitingChats[id];
        else if (labelled.has(id)) awaitingChats[id] ??= labelled.get(id)!;
      }
      if (Object.keys(awaitingChats).length) state.awaitingChats = awaitingChats;
      else delete state.awaitingChats;
      for (const note of discard.splice(0)) {
        checkActive();
        const observed = pass.edits?.get(note);
        await table.where('key').equals(note)
          .and(row => row.value?.stamp === observed?.stamp).delete();
      }
      checkActive();
      if (Object.keys(answers).length) state.answers = answers;
      else delete state.answers;
      if (waiting.size) state.asked = [...waiting].sort();
      else delete state.asked;
      if (Object.keys(pending).length) state.pending = pending;
      else delete state.pending;
      shown.isPending = !!state.pending || !!state.pendingNames?.length;
      const next: State = { ...state, members: [...changes.members].sort() };
      const serialized = JSON.stringify(next);
      if (serialized !== lastSaved) {
        await table.put({ key: STATE_PREFIX + tagId, value: next, updatedAt: new Date() });
        lastSaved = serialized;
      }
    };
    const save = async () => {
      if (!(await stillLinked())) return;
      const db = getCurrentDatabase();
      await db.transaction('rw', db.settings, persist);
    };
    if (Object.values(todo).every(ids => ids.length === 0)) {
      await save();
      this.noteCompared(tagId);
      return { isChanged };
    }
    if (!mayWrite()) {
      await save();
      return { isChanged };
    }
    try {
      const options = { keepDeleted: true, isQuiet: true };
      // A revision may change while another person or label is being written.
      const verify = async (action: keyof typeof todo, removalId?: string) => {
        const expected = action === 'tag' || action === 'unlabel';
        const { current, fresh } = await readLabel();
        if (!sameName(fresh.name, state.name || label.name)) throw new NoAnswer();
        if (removalId) {
          const final = await this.sidesOf(tag, fresh, state.members, current, stored);
          const decision = removal(removalId, current, fresh, final);
          if (decision === 'ask') {
            waiting.add(removalId);
            shown.removed.push(removalId);
            this.held.set(`removed ${tagId}`, shown.removed);
          }
          if (decision !== 'remove') return () => false;
        }
        const chats = new Set(current.chatIds);
        const present = new Set(fresh.chats);
        const unloaded = new Set(fresh.storedChats?.filter(chat => !chats.has(chat)).map(chat => contactOf.get(chat)));
        return (id: string) => {
          const known = withChat.get(id) ?? [];
          const other = current.linked[id];
          if ((action === 'untag' || action === 'unlabel') && unloaded.has(id)) return false;
          if (!known.length || other !== whatsapp.linked[id]) return false;
          for (const chat of new Set([...known, id, other].filter(Boolean))) {
            if (current.removedChats[chat] !== whatsapp.removedChats[chat]) return false;
            if (known.includes(chat) !== chats.has(chat) && (known.includes(chat) || present.has(chat))) return false;
            if (known.includes(chat) && present.has(chat) !== !!labelled.get(id)?.includes(chat)) return false;
          }
          return known.some(chat => present.has(chat)) === expected;
        };
      };
      for (const adding of [true, false]) {
        const service = contactsWhile(checkActive, checkLink, source, tag.name);
        for (const id of adding ? todo.tag : todo.untag) {
          if (!active()) return { isChanged };
          if (!answers[id] && !(await verify(adding ? 'tag' : 'untag', adding ? undefined : id))(id)) {
            this.firstSeen.delete(`${label.id} person ${tagId} ${id}`);
            continue;
          }
          checkActive();
          const tags = await editTags(service, byId.get(id), (tags: string[]) => {
            if (!answers[id] && manual(id, !adding)) return tags;
            return adding ? [...tags, tag.name] : tags.filter(name => name !== tag.name);
          }, options);
          if (!tags || tags.includes(tag.name) !== adding) continue;
          this.noteChange(tagId, id);
          noteEdit(next, id, tags);
          stored.changed();
          if (adding) changes.members.add(id);
          else changes.members.delete(id);
          if (!unavailable(id) && labelled.has(id) === adding) delete answers[id];
          waiting.delete(id);
          isChanged = true;
        }
      }
      const parts = [
        ...batches(todo.label, id => [withChat.get(id)![0]], true),
        ...batches(todo.unlabel, id => labelled.get(id)!, false),
      ];
      for (const part of parts) {
        const candidates = part.ids.filter(id => !pass.unanswered?.has(id));
        if (candidates.length !== part.ids.length) this.runSoon();
        if (!candidates.length) continue;
        if (!(await stillLinked())) return { isChanged };
        const adding = part.add.length > 0;
        const chatsOf = (id: string) => adding ? [withChat.get(id)![0]] : labelled.get(id)!;
        const previous = { ...pending };
        const matchesReading = await verify(adding ? 'label' : 'unlabel');
        checkActive();
        const db = getCurrentDatabase();
        const ids = await db.transaction('rw', db.settings, db.customTags, db.contacts, async () => {
          const current = (await db.settings.get(key))?.value;
          const latestTag = await db.customTags.get(tagId);
          if (!active() || !matches(current, source) || latestTag?.name !== tag.name) return [];
          const people = await db.contacts.bulkGet(candidates);
          checkActive();
          const ready = candidates.filter((id, index) => {
            const person = people[index];
            return person && matchesReading(id) && Number(person.createdAt) === Number(byId.get(id)!.createdAt)
              && (!resume.has(id) || person.version === now.contacts[id].version)
              && tagsOf(person).includes(tag.name) === adding;
          });
          for (const id of ready) {
            pending[id] = adding;
            const note = editKey(pass.number, tagId, id);
            if (pass.edits?.has(note)) discard.push(note);
            awaitingChats[id] = chatsOf(id);
          }
          if (ready.length) await persist();
          return ready;
        });
        if (!active()) return { isChanged };
        if (!ids.length) continue;
        const chats = ids.flatMap(chatsOf);
        const answer = await this.ask<ListAnswer>('CHANGE_LIST', {
          listId: label.id, add: adding ? chats : [], remove: adding ? [] : chats,
        }).catch(() => undefined);
        if (answer) ids.forEach(id => this.noteChange(tagId, id));
        if (answer?.error) {
          for (const id of ids) {
            if (previous[id] === undefined) delete pending[id];
            if (!adding && !changes.members.has(id) && !answers[id]) waiting.add(id);
          }
          shown.isRefused = true;
          break;
        }
        const done = new Set(answer?.changed);
        for (const id of ids) {
          const chats = chatsOf(id);
          if (!chats.every(chat => done.has(chat))) {
            pending[id] = adding;
            if (!answer || answer.unknown) shown.isPending = true;
            else shown.isRefused = true;
            continue;
          }
          delete pending[id];
          const edits = adding ? this.givenHere : this.takenHere;
          const edit = `${id} ${tag.name}`;
          if ((edits.get(edit)?.at ?? Infinity) <= pass.startedAt) edits.delete(edit);
          waiting.delete(id);
          delete answers[id];
          if (adding) changes.members.add(id);
          else {
            changes.members.delete(id);
            this.seenLabel.delete(`${label.id} ${id}`);
          }
        }
        if (!answer || answer.unknown) {
          if (!answer) {
            pass.unanswered ??= new Set();
            for (const id of ids) pass.unanswered.add(id);
          }
          waitForReply();
          break;
        }
        delete state.retry;
        if (part !== parts.at(-1)) await save();
      }
    } finally {
      await save();
    }
    this.noteCompared(tagId);
    return { isChanged };
  }

  private noteCompared(tagId: string): void {
    this.compared.set(tagId, this.observation.at);
    this.begun.delete(tagId);
  }

  /** Splits people into those who surely lose something, and those who wait for an answer. */
  private hold(tagId: string, side: Side, sure: string[], unsure: string[], shown: TagLinkView['links'][string]): string[] {
    const key = `${side} ${tagId}`;
    shown[side] = unsure;
    if (unsure.length > 0) this.held.set(key, unsure);
    else this.held.delete(key);
    return sure;
  }

  /**
   * Who has lost the tag because somebody took it off, and not because a rename has stopped half way. It is not certain
   * of `doubtful`.
   */
  private whomToUnlabel(
    tag: DbCustomTag, missing: string[], doubtful: string[], members: number, isTagEmpty: boolean, shown: TagLinkView['links'][string],
    seen: Set<string>, hasUnknownTag: (id: string) => boolean,
  ): string[] {
    const byPerson: string[] = [];
    const elsewhere: string[] = [];
    const unsure: string[] = [];
    for (const id of missing) {
      if (this.takenHere.has(`${id} ${tag.name}`)) byPerson.push(id);
      else if (!hasUnknownTag(id)) elsewhere.push(id);
      else if (this.hasLasted(`rename ${tag.id} ${id}`, RENAME_MS, seen)) unsure.push(id);
    }
    return isMassRemoval(elsewhere.length + unsure.length, members, isTagEmpty)
      ? this.hold(tag.id!, 'untagged', byPerson, [...elsewhere, ...unsure, ...doubtful], shown)
      : this.hold(tag.id!, 'untagged', [
        ...byPerson, ...elsewhere.filter(id => this.hasLasted(`untagged ${tag.id} ${id}`, GONE_MS, seen)),
      ], [...unsure, ...doubtful], shown);
  }
}

export const tagLinks = new TagLinks();
