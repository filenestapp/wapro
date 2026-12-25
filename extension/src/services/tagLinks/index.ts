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
import { CONTACTS_KEY, STATE_PREFIX, TAGS_EDITED_EVENT, TAG_LINKS_EVENT, linkKey, linkPrefix } from './keys';

/**
 * Keeps tags and labels of WhatsApp the same. The tags are ours and the base of everything. A tag that is linked is also
 * a label, or a list on accounts that are not Business ones, with the same people and the same name.
 */

const EVERY_MS = 2 * 60_000;
const SOON_MS = 1000;
/** WhatsApp has to show twice, this far apart, that something is gone, unless it said so itself. */
const GONE_MS = 30_000;
const EVENT_VALID_MS = 5 * 60_000;
/** When a chat is deleted its label may go first, and the chat a moment later. */
const EVENT_SETTLE_MS = 10_000;
/** A renamed tag can reach the contacts before the list of tags. */
const RENAME_MS = 10 * 60_000;
/** Not after the clock was set back. */
const isWithin = (time: number | undefined, ms: number): boolean => time !== undefined && Date.now() >= time && Date.now() - time < ms;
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
/**
 * `others`: chats that have had the label and no contact ever since the link began, or since the person last answered. A
 * customer who loses the label may have moved to a chat without a contact that is not one of these.
 * `unmatched`: all that had no contact at some time, until both sides are the same for the contact that they got.
 * `asked`: contacts that are on one side only, and nobody knows which side is newer. They wait for an answer.
 * `contacts`: the `ContactsThen` that belongs to this comparison.
 */
interface State {
  labelId: string; name: string; members: string[]; mark?: string; others?: string[]; unmatched?: string[]; asked?: string[]; contacts?: string;
}
/** Of a rename that is not finished. Kept until all contacts have the new name. */
interface Rename { from: string; to: string }
const RENAME_PREFIX = `${STATE_PREFIX}rename:`;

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
    /** Chats of people with the label that have no contact, and how many of them somebody who is missing may have moved to. */
    unknownChats: number;
    newChats: number;
    /** Contacts with the tag that have no chat. */
    noChat: number;
    /** A label has the same name and other people. Until the person has decided, both stay as they are. */
    twin?: Twin;
  }>;
}

export type LinkProblem = 'notSaved' | 'notReady' | 'notEditable' | 'nameTaken' | 'full' | 'refused';
export class TagLinkError extends Error {
  constructor(readonly problem: LinkProblem) { super(problem); }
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
/** Reading a contact takes a moment, so it is checked again before the change. */
const contactsWhile = (mustGoOn: MustGoOn, onEdit?: (id: string, fields: Partial<DbContact['customData']>) => void) => ({
  ...contactService,
  updateCustomData: async (...change: Parameters<typeof contactService.updateCustomData>) => {
    mustGoOn();
    await contactService.updateCustomData(...change);
    onEdit?.(change[0], change[1]);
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

interface Cloud {
  /** Whether this session has the state of the cloud, or does not use it. */
  isRead(): Promise<boolean>;
  /** Reads the tags, settings and contacts again. */
  read(): Promise<boolean>;
}

const tagsOf = (contact: DbContact): string[] => contact.customData?.customTags ?? [];
const inParts = <T>(items: T[]): T[][] => Array.from({ length: Math.ceil(items.length / CHATS_PER_CHANGE) },
  (_, index) => items.slice(index * CHATS_PER_CHANGE, (index + 1) * CHATS_PER_CHANGE));

/** The contacts of one comparison. Reading them is slow, so only after a change they are read again. */
class Contacts {
  private read: Promise<DbContact[]> | null = null;
  list(): Promise<DbContact[]> { return this.read ??= contactService.list(); }
  changed(): void { this.read = null; }
}

/** One comparison of all tags. */
interface Pass {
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
  private queue: Promise<unknown> = Promise.resolve();
  private view: TagLinkView = { isKnown: false, isEditable: false, links: {} };
  /** What this session has noted, see `forget`. */
  private database = '';
  private firstSeen = new Map<string, number>();
  private takenOff = new Map<string, number>();
  private written = new Map<string, number[]>();
  /** When this session last saw a label on a person. */
  private seenLabel = new Map<string, number>();
  /** When somebody took the tag off here in this session. Like `givenHere` it counts until both sides are the same or a break. */
  private takenHere = new Map<string, number>();
  /** When somebody gave them the tag here in this session. */
  private givenHere = new Map<string, number>();
  /** When this session last compared a tag. */
  private compared = new Map<string, number>();
  /** When this session linked a tag. Until its first comparison everybody on one side is added to the other. */
  private begun = new Map<string, number>();
  /** Renames that WhatsApp keeps refusing. */
  private refusedNames = new Map<string, number>();
  private held = new Map<string, string[]>();
  private approved = new Map<string, Set<string>>();
  /** These shall get the tag back, as `tagId contactId`. */
  private wanted = new Set<string>();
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
    this.timer = startTimer('local', () => this.run(), EVERY_MS);
    whatsappService.onMessage('UPDATE_LABEL_EVENT', this.onLabelEvent);
    window.addEventListener(TAGS_EDITED_EVENT, this.onEdit);
    window.addEventListener('auth:session-changed', this.onSession);
    this.runSoon();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.soon) clearTimeout(this.soon);
    this.timer = this.soon = null;
    whatsappService.offMessage('UPDATE_LABEL_EVENT', this.onLabelEvent);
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
    const isDone = await this.exclusive(async () => {
      mustGoOn();
      this.forget();
      const number = this.numberOrThrow();
      if (!on) {
        const former = (await this.linksOf(number)).get(tagId!);
        const name = (await this.stateOf(tagId!))?.name || former?.name;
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
      const whatsapp = await this.readWhatsApp();
      if (!whatsapp) throw new TagLinkError('notReady');
      if (!whatsapp.isEditable) throw new TagLinkError('notEditable');
      // The former label only while it has its name. With another name it is about something else now.
      const label = whatsapp.lists.find(({ name }) => sameName(name, tag.name))
        ?? whatsapp.lists.find(({ id, name }) => id === former?.labelId && sameName(name, former.name ?? ''));
      const taken = [...await this.linksOf(number)].some(([tagId, link]) => tagId !== tag.id && link.on && label && link.labelId === label.id);
      if (taken) throw new TagLinkError('nameTaken');
      const twin = label && !isJoined && await this.twinOf(tag, label, whatsapp, new Contacts());
      mustGoOn();
      if (twin) {
        this.show(tag.id!, { ...linkView(false), twin });
        return false;
      }
      let id = label?.id;
      if (!id) {
        const answer = await this.ask<ListAnswer>('CREATE_LIST', { name: tag.name, color: tag.color });
        if (!answer?.id) throw new TagLinkError(whatsapp.lists.length >= LABEL_LIMIT ? 'full' : 'refused');
        id = answer.id;
        mustGoOn();
      }
      await dbUtils.deleteSetting(STATE_PREFIX + tag.id);
      mustGoOn();
      await settingService.set(linkKey(number, tag.id!), {
        on: true, labelId: id, name: label?.name ?? tag.name, mark: crypto.randomUUID(),
      } satisfies Link);
      this.begun.set(tag.id!, Date.now());
      this.compared.delete(tag.id!);
      this.show(tag.id!, linkView(true));
      return true;
    });
    mustGoOn();
    if (isDone) await this.run();
  }

  /** Renames the tag everywhere. The label follows with the next comparison. */
  async rename(tag: DbCustomTag, name: string): Promise<(contacts: DbContact[]) => DbContact[]> {
    const mustGoOn = this.mustGoOn();
    return this.whileTagsChange(async () => {
      mustGoOn();
      const newName = name.trim();
      if ((await customTagService.list()).some(other => other.id !== tag.id && sameName(other.name, newName))) throw new TagLinkError('nameTaken');
      const finished = await this.finishRename(tag.id!, mustGoOn);
      const update = await this.renameHere(finished?.tag ?? tag, newName, mustGoOn);
      return contacts => update(finished ? finished.update(contacts) : contacts);
    });
  }

  /** Deletes the tag. Returns what removes it from the contacts on the page. */
  async remove(tag: DbCustomTag, alsoInWhatsApp: boolean): Promise<{ update: (contacts: DbContact[]) => DbContact[]; isLabelLeft: boolean }> {
    const mustGoOn = this.mustGoOn();
    return this.whileTagsChange(async () => {
      mustGoOn();
      const number = getOpenNumber();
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
      await customTagService.delete(tag.id!);
      if (!alsoInWhatsApp || !link?.labelId) return { update, isLabelLeft: false };
      const isDeleted = async () => {
        const whatsapp = await this.readWhatsApp();
        mustGoOn();
        if (!whatsapp) return false;
        const label = whatsapp.lists.find(({ id }) => id === link.labelId);
        if (!label) return true;
        // It is about something else now.
        if (!names.some(name => sameName(name, label.name))) return false;
        const answer = await this.ask<ListAnswer>('DELETE_LIST', { listId: label.id });
        return Boolean(answer) && !answer.error;
      };
      const isLabelLeft = !(await isDeleted().catch(() => false));
      mustGoOn();
      // WhatsApp may give the ID to a new label.
      if (!isLabelLeft) await this.unlink(mustGoOn, number!, tag.id!);
      return { update, isLabelLeft };
    });
  }

  /** An answer needs both sides. Otherwise the person hears that nothing was saved. */
  private async readBoth(): Promise<void> {
    if (!getOpenNumber() || !this.mayLink() || !(await this.readWhatsApp())) throw new TagLinkError('notReady');
    if (!(await this.cloud.isRead()) || !(await this.cloud.read())) throw new TagLinkError('notSaved');
  }

  /** These people, who are missing on one side, shall be missing on the other one too. */
  async apply(tagId: string, side: Side, ids: string[]): Promise<void> {
    const key = `${side} ${tagId}`;
    const mustGoOn = this.mustGoOn(true);
    await this.exclusive(async () => {
      mustGoOn();
      await this.readBoth();
      mustGoOn();
      this.approved.set(key, new Set(ids));
      if (side === 'removed') this.answered = tagId;
      try {
        await this.follow('read');
      } finally {
        // The answer is only about this time.
        this.approved.delete(key);
        this.answered = '';
      }
    });
  }

  /** Gives them back what they lost. */
  async undo(tagId: string, side: Side): Promise<void> {
    const mustGoOn = this.mustGoOn(true);
    await this.exclusive(async () => {
      mustGoOn();
      await this.readBoth();
      const missing = new Set(this.held.get(`${side} ${tagId}`));
      const state = await this.stateOf(tagId);
      mustGoOn();
      if (state) await dbUtils.setSetting(STATE_PREFIX + tagId, { ...state, members: state.members.filter(id => !missing.has(id)) });
      this.held.delete(`${side} ${tagId}`);
      for (const id of missing) this.wanted.add(`${tagId} ${id}`);
      if (side === 'removed') this.answered = tagId;
      try {
        mustGoOn();
        await this.follow('read');
      } finally {
        this.wanted.clear();
        this.answered = '';
      }
    });
  }

  private onSession = () => this.runSoon();

  private onEdit = (event: Event) => {
    this.forget();
    const { id, before = [], after = [] } = (event as CustomEvent).detail ?? {};
    for (const name of before) if (!after.includes(name)) {
      this.takenHere.set(`${id} ${name}`, Date.now());
      this.givenHere.delete(`${id} ${name}`);
    }
    for (const name of after) {
      this.takenHere.delete(`${id} ${name}`);
      if (!before.includes(name)) this.givenHere.set(`${id} ${name}`, Date.now());
    }
    this.runSoon();
  };

  private onLabelEvent = ({ payload }: { payload?: any }) => {
    this.forget();
    for (const labelId of payload?.labelIds ?? []) {
      const key = `${labelId} ${payload.chatId}`;
      if (payload.type === 'remove') this.takenOff.set(key, Date.now());
      else this.takenOff.delete(key);
    }
    this.runSoon();
  };

  private runSoon(ms = SOON_MS): void {
    if (!this.timer) return;
    if (this.soon) clearTimeout(this.soon);
    this.soon = setTimeout(() => { this.soon = null; void this.run(); }, ms);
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
      return await whatsappService.request(type, payload);
    } catch (error: any) {
      if (error?.answered) return { error: error.message } as T;
      throw new NoAnswer(error?.message);
    }
  };

  private async readWhatsApp(): Promise<WAListState | null> {
    const state = await this.ask<WAListState | null>('GET_LISTS');
    return state && Array.isArray(state.lists) && Array.isArray(state.chatIds) ? state : null;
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

  /** The row last: until then the comparison sees that the contacts have a tag that nobody knows, and waits. */
  private async renameHere(tag: DbCustomTag, name: string, mustGoOn: MustGoOn): Promise<(contacts: DbContact[]) => DbContact[]> {
    mustGoOn();
    await dbUtils.setSetting(RENAME_PREFIX + tag.id, { from: tag.name, to: name } satisfies Rename);
    const update = await replaceTag(contactsWhile(mustGoOn), tag.name, name, mustGoOn);
    mustGoOn();
    await customTagService.rename(tag.id!, name);
    mustGoOn();
    await dbUtils.deleteSetting(RENAME_PREFIX + tag.id);
    return update as (contacts: DbContact[]) => DbContact[];
  }

  /** The panel may have been closed in the middle of a rename. Then some contacts have the new name and some the old one. */
  private async finishRename(tagId: string, mustGoOn: MustGoOn): Promise<{ tag: DbCustomTag; update: (contacts: DbContact[]) => DbContact[] } | null> {
    const rename: Rename | null = await dbUtils.getSetting(RENAME_PREFIX + tagId, null);
    if (!rename) return null;
    const tags = await customTagService.list();
    mustGoOn();
    const tag = tags.find(({ id }) => id === tagId);
    const isTaken = tags.some(({ id, name }) => id !== tagId && sameName(name, rename.to));
    if (!tag || isTaken || ![rename.from, rename.to].includes(tag.name)) {
      await dbUtils.deleteSetting(RENAME_PREFIX + tagId);
      return null;
    }
    const update = await this.renameHere({ ...tag, name: rename.from }, rename.to, mustGoOn);
    return { tag: { ...tag, name: rename.to }, update };
  }

  /** Whether something has been so for a while. */
  private hasLasted(key: string, ms: number, seen: Set<string>): boolean {
    seen.add(key);
    // The clock may have been set back. Then the time starts again.
    const since = Math.min(this.firstSeen.get(key) ?? Infinity, Date.now());
    this.firstSeen.set(key, since);
    const left = since + ms - Date.now();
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
    for (const about of [this.firstSeen, this.takenOff, this.written, this.seenLabel, this.takenHere, this.givenHere, this.compared,
      this.begun, this.refusedNames, this.held]) about.clear();
    this.view = { isKnown: false, isEditable: false, links: {} };
  }

  /** `cloud`: whether it was read just now. */
  private async follow(cloud: 'unread' | 'read' | 'failed' = 'unread'): Promise<void> {
    this.forget();
    const number = getOpenNumber();
    if (!authService.isAuthenticated()) {
      this.setView({ isKnown: false, isEditable: false, isSignedOut: true, links: {} });
      return;
    }
    if (this.view.isSignedOut) this.setView({ ...this.view, isSignedOut: false });
    if (!number || !this.mayLink()) return;
    const goOn = this.watch(true);
    if (!(await this.cloud.isRead()) || !goOn()) return;
    const mayWrite = () => {
      if (!goOn()) return false;
      if (cloud === 'unread') throw new CloudNeeded();
      return cloud === 'read';
    };
    for (;;) {
      const whatsapp = await this.readWhatsApp();
      if (!goOn()) return;
      if (!whatsapp) {
        this.setView({ ...this.view, isKnown: false });
        return;
      }
      try {
        await this.compareAll({ number, whatsapp, ...await this.readContacts(), seen: new Set(), goOn, mustGoOn: stopUnless(goOn), mayWrite });
        return;
      } catch (error) {
        if (!(error instanceof CloudNeeded)) throw error;
      }
      // Most comparisons find nothing to do and need no request.
      cloud = await this.cloud.read() ? 'read' : 'failed';
    }
  }

  private async readContacts(): Promise<Pick<Pass, 'contacts' | 'then' | 'now' | 'next' | 'mayHide' | 'startedAt'>> {
    const startedAt = Date.now();
    const contacts = new Contacts();
    const waitingOf = await waitingSince('contact');
    const then: ContactsThen | null = await dbUtils.getSetting(CONTACTS_KEY, null);
    const now = noteContacts(await contacts.list(), then, id => waitingOf(id)?.id);
    const isSyncOn = await isCloudSyncEnabled();
    const mayHide = (id: string) => {
      const waiting = isSyncOn ? waitingOf(id) : undefined;
      return !!waiting && !isWithin(waiting.since, SENDING_MS);
    };
    return { contacts, then, now, next: structuredClone(now), mayHide, startedAt };
  }

  private async compareAll(pass: Pass): Promise<void> {
    const { number, whatsapp, contacts, seen, then, now, next, goOn, mustGoOn, mayWrite } = pass;
    this.nextIn = Infinity;
    if (whatsapp.page !== this.page) {
      // After a reload nothing is known about what happened in between.
      this.page = whatsapp.page;
      this.seenLabel.clear();
      this.takenOff.clear();
      this.compared.clear();
      this.refusedNames.clear();
    }
    let hasNewContent = false;
    for (const { key } of await dbUtils.getSettings()) {
      if (!key.startsWith(RENAME_PREFIX) || !mayWrite()) continue;
      if (await this.finishRename(key.slice(RENAME_PREFIX.length), mustGoOn)) hasNewContent = true;
      if (!goOn()) return;
    }
    const twins = new Map<string, Twin>();
    if (await this.linkAlike(pass, twins)) hasNewContent = true;
    if (!goOn()) return;
    const [links, tags] = [await this.linksOf(number), await customTagService.list()];
    const view: TagLinkView = { isKnown: true, isEditable: whatsapp.isEditable, links: {} };
    for (const tag of tags) {
      const link = links.get(tag.id!);
      // The question of `setLinked` stays until it is answered.
      const twin = twins.get(tag.id!) ?? (link && !link.on ? this.view.links[tag.id!]?.twin : undefined);
      if (twin) view.links[tag.id!] = { ...linkView(false), twin };
      if (!link?.on || !link.labelId) {
        // Another device may have switched it off. Later it starts anew, or old members would lose the tag.
        if (link && await this.stateOf(tag.id!) && goOn()) await dbUtils.deleteSetting(STATE_PREFIX + tag.id);
        continue;
      }
      const shown = view.links[tag.id!] = linkView(true);
      if (!goOn()) return;
      const label = whatsapp.lists.find(({ id }) => id === link.labelId);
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
        shown.isRefused = true;
        contacts.changed();
        if (error instanceof NoAnswer) break;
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
    this.setView(view, hasNewContent);
    if (this.nextIn < Infinity) this.runSoon(this.nextIn + SOON_MS);
  }

  /** Whether both have people, and not the same ones. Then the person decides whether they are joined. */
  private async twinOf(tag: DbCustomTag, label: WAList, whatsapp: WAListState, stored: Contacts): Promise<Twin | undefined> {
    const { tagged, labelled, withChat } = await this.sidesOf(tag, label, [], whatsapp, stored);
    const contactOf = contactsByChat(await stored.list(), whatsapp.linked);
    // Also those who are not stored here.
    const there = new Set(label.chats.filter(isPerson).map(chat => contactOf.get(chat) ?? chat));
    if (tagged.size === 0 || there.size === 0) return undefined;
    const both = [...labelled.keys()].filter(id => tagged.has(id)).length;
    const isSame = both === there.size && [...tagged].every(id => labelled.has(id) || !withChat.has(id));
    const unknown = [...there].filter(chat => !labelled.has(chat)).length;
    return isSame ? undefined : { here: tagged.size, there: there.size, both, unknown };
  }

  /** Links tags and labels of the same name, and makes tags for the other labels. */
  private async linkAlike({ number, whatsapp, contacts, goOn, mayWrite }: Pass, twins: Map<string, Twin>): Promise<boolean> {
    const links = [...await this.linksOf(number)];
    const tags = await customTagService.list();
    const isKnown = (label: WAList) => links.some(([, link]) => link.labelId === label.id
      // A label that was let go and has another name since then is a new one.
      && (link.on || sameName(link.name ?? '', label.name)));
    const found = whatsapp.lists.flatMap(label => {
      // WhatsApp has some of its own that nobody uses.
      if (isKnown(label) || (label.isPreset && label.chats.length === 0)) return [];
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
      await settingService.set(linkKey(number, tagId), { on: true, labelId: label.id, name: label.name });
      this.begun.set(tagId, Date.now());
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
    const before = await this.stateOf(tagId);
    const isBegun = isWithin(this.begun.get(tagId), LIVE_MS) && !isOf(before, link);
    const isLive = isWithin(this.compared.get(tagId), LIVE_MS) && isOf(before, link);
    const formerName = isOf(before, link) ? before.name : '';
    const state: State = isOf(before, link) ? { ...before } : { labelId: label.id, name: '', members: [], ...(link.mark && { mark: link.mark }) };
    let sides = await this.sidesOf(tag, label, state.members, whatsapp, stored);
    let isChanged = false;

    if (sameName(tag.name, label.name)) {
      state.name = tag.name;
    } else {
      const isRenamedThere = Boolean(state.name) && !sameName(state.name, label.name);
      const isEmpty = state.members.length === 0 && !label.chats.some(isPerson);
      if (isRenamedThere && !isEmpty && ![...sides.members].some(id => sides.labelled.has(id))) {
        // Another name and other people: WhatsApp may have given the ID of a deleted label to a new one.
        return mayWrite() ? { isChanged, endedAs: state.name } : { isChanged };
      }
      if (isRenamedThere && sameName(state.name, tag.name)) {
        if (!mayWrite()) return { isChanged };
        const isTaken = (await customTagService.list()).some(other => other.id !== tagId && sameName(other.name, label.name));
        if (isTaken) return { isChanged, endedAs: label.name };
        await this.renameHere(tag, label.name, mustGoOn);
        stored.changed();
        tag = { ...tag, name: label.name };
        state.name = label.name;
        isChanged = true;
        sides = await this.sidesOf(tag, label, state.members, whatsapp, stored);
      } else if (whatsapp.isEditable) {
        // The tag was renamed, or both were: the tags are the base.
        const wish = JSON.stringify([label.id, label.name, tag.name]);
        const refusals = this.refusedNames.get(wish) ?? 0;
        if (refusals >= SAME_CHANGE_MAX) {
          shown.isRefused = true;
        } else {
          if (!mayWrite()) return { isChanged };
          const answer = await this.ask<ListAnswer>('RENAME_LIST', { listId: label.id, name: tag.name });
          if (!answer || answer.error) {
            shown.isRefused = true;
            this.refusedNames.set(wish, refusals + 1);
          } else {
            state.name = tag.name;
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
    const changes = compare({ tagged, labelled: new Set(labelled.keys()), members, withChat: new Set(withChat.keys()) });
    const isWanted = (id: string) => this.wanted.has(`${tagId} ${id}`);
    const known = new Set((await customTagService.list()).map(({ name }) => name));
    const hasUnknownTag = (id: string) => tagsOf(byId.get(id)!).some(name => !known.has(name));
    const asked = new Set(state.asked);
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
      for (const edits of [this.takenHere, this.givenHere]) {
        for (const [key, time] of [...edits]) if (key.slice(key.indexOf(' ') + 1) === tag.name && !isWithin(time, LIVE_MS)) edits.delete(key);
      }
    }
    const hadLabel = (id: string) => (this.seenLabel.get(`${label.id} ${id}`) ?? 0)
      > Math.max(0, ...(withChat.get(id) ?? []).map(chat => whatsapp.removedChats[chat] ?? 0));
    // Somebody may have taken the label off after another device had added it.
    changes.label = onlySure(changes.label, id => isWanted(id) || isBegun
      || (!hadLabel(id) && (this.givenHere.has(`${id} ${tag.name}`) || (isLive && !asked.has(id)))));
    // Where labels cannot be changed there is nothing to decide.
    const unsureLabel = whatsapp.isEditable ? [...doubts] : [];
    const untag = this.whomToUntag(tagId, label, changes.untag, unsureLabel, members.size, sides, shown, pass);
    const settled = this.answered === tagId ? unknown : others;
    if (settled.length > 0) state.others = [...settled].sort();
    else delete state.others;
    for (const key of [...this.seenLabel.keys()]) {
      const id = key.slice(label.id.length + 1);
      // Then nobody has taken the label off: it is gone on both sides, or with the chat.
      if (key.startsWith(`${label.id} `) && (!tagged.has(id) || !withChat.has(id))) this.seenLabel.delete(key);
    }
    for (const id of labelled.keys()) this.seenLabel.set(`${label.id} ${id}`, Date.now());

    // While nobody knew whose chat it is, a person may have taken the tag off. So nobody gets it from there without a question.
    const { linked } = whatsapp;
    const unmatched = new Set([...state.unmatched ?? [], ...unknown,
      // The other contact of this person had both, and has lost the tag.
      ...label.chats.filter(chat => members.has(linked[chat]) && !tagged.has(linked[chat]) && contactOf.get(chat) === chat)]);
    // Nobody can have taken anything off a contact that nobody has edited yet.
    const isNew = (id: string) => !asked.has(id) && isUnedited(id, then, now, tagged.has(linked[id]) ? undefined : linked[id]) && !isDeletedInCloud(id);
    const lateFound = changes.tag.filter(id => !isWanted(id) && !isNew(id) && labelled.get(id)!.every(chat => unmatched.has(chat)));
    const late = new Set(lateFound);
    // The tag can have been given and taken off again since the last comparison.
    const hadNoTag = (id: string) => neverHadTag(id, formerName, isOf(before, link) && before.contacts === then?.id ? then : null, now);
    changes.tag = onlySure(changes.tag.filter(id => !late.has(id)), id => isWanted(id) || isBegun
      || (!asked.has(id) && !mayHide(id) && (isNew(id) || hadNoTag(id))));
    // The same for the label. And a contact that was deleted and saved again has lost its tags without anybody wanting that.
    const sureUnlabel = onlySure(changes.unlabel, id => this.takenHere.has(`${id} ${tag.name}`)
      || (isLive && !asked.has(id) && !mayHide(id) && isSameContact(id, then, now)));
    const isEven = (id: string) => (tagged.has(id) && labelled.has(id))
      || (byId.has(id) && !tagged.has(id) && !labelled.has(id) && this.hasLasted(`even ${tagId} ${id}`, GONE_MS, seen));
    const waiting = [...new Set([...asked, ...doubts, ...lateFound])].filter(id => !isEven(id)).sort();
    // Another device may have just made them the same.
    if (doubts.some(id => !asked.has(id))) mayWrite();
    if (waiting.length > 0) state.asked = waiting;
    else delete state.asked;
    state.contacts = now.id;
    // What a person did is done. An edit that is newer than these contacts still counts.
    for (const id of byId.keys()) {
      if (tagged.has(id) !== labelled.has(id)) continue;
      for (const edits of [this.takenHere, this.givenHere]) {
        if ((edits.get(`${id} ${tag.name}`) ?? Infinity) < pass.startedAt) edits.delete(`${id} ${tag.name}`);
      }
    }
    const same = new Set([...changes.members].flatMap(id => labelled.get(id) ?? []));
    const isOver = (chat: string) => same.has(chat) || (!label.chats.includes(chat) && this.hasLasted(`left ${label.id} ${chat}`, GONE_MS, seen));
    const unsettled = [...unmatched].filter(chat => !isOver(chat));
    if (unsettled.length > 0) state.unmatched = unsettled.sort();
    else delete state.unmatched;

    const lasting = doubts.filter(id => labelled.has(id) && (whatsapp.isEditable || !members.has(id))
      && (hasUnknownTag(id) ? this.hasLasted(`rename ${tagId} ${id}`, RENAME_MS, seen) : this.hasLasted(`ask ${tagId} ${id}`, GONE_MS, seen)));
    const unlabel = this.whomToUnlabel(tag, sureUnlabel, [...lateFound, ...lasting], members.size, tagged.size === 0, shown, seen, hasUnknownTag);

    const may = this.mayChange(tagId);
    const todo = {
      tag: changes.tag.filter(may),
      untag: untag.filter(may),
      label: whatsapp.isEditable ? changes.label.filter(may) : [],
      unlabel: whatsapp.isEditable ? unlabel.filter(may) : [],
    };
    const save = async () => {
      if (!goOn()) return;
      const next: State = { ...state, members: [...changes.members].sort() };
      if (JSON.stringify(next) !== JSON.stringify(before)) await dbUtils.setSetting(STATE_PREFIX + tagId, next);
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
      const service = contactsWhile(mustGoOn, (id, { customTags }) => noteEdit(next, id, customTags));
      for (const id of todo.tag) {
        if (!goOn()) return { isChanged };
        this.noteChange(tagId, id);
        await editTags(service, byId.get(id), (tags: string[]) => [...tags, tag.name], options);
        stored.changed();
        changes.members.add(id);
        isChanged = true;
      }
      for (const id of todo.untag) {
        if (!goOn()) return { isChanged };
        this.noteChange(tagId, id);
        await editTags(service, byId.get(id), (tags: string[]) => tags.filter(name => name !== tag.name), options);
        stored.changed();
        changes.members.delete(id);
        isChanged = true;
      }
      const parts = [
        ...inParts(todo.label).map(ids => ({ ids, add: ids.map(id => withChat.get(id)![0]), remove: [] as string[] })),
        ...inParts(todo.unlabel).map(ids => ({ ids, add: [] as string[], remove: ids.flatMap(id => labelled.get(id)!) })),
      ];
      for (const part of parts) {
        if (!goOn()) return { isChanged };
        part.ids.forEach(id => this.noteChange(tagId, id));
        const answer = await this.ask<ListAnswer>('CHANGE_LIST', { listId: label.id, add: part.add, remove: part.remove });
        if (!answer || answer.error) {
          shown.isRefused = true;
          break;
        }
        // Only what WhatsApp shows now: a member without the label looks as if somebody took it off.
        const done = new Set(answer.changed);
        for (const id of part.ids) {
          if (part.add.length > 0 && done.has(withChat.get(id)![0])) changes.members.add(id);
          if (part.remove.length > 0 && labelled.get(id)!.every(chat => done.has(chat))) {
            changes.members.delete(id);
            this.seenLabel.delete(`${label.id} ${id}`);
          }
        }
      }
    } finally {
      await save();
    }
    this.noteCompared(tagId);
    return { isChanged };
  }

  private noteCompared(tagId: string): void {
    this.compared.set(tagId, Date.now());
    this.begun.delete(tagId);
  }

  /** Splits people into those who surely lose something, and those who wait for an answer. */
  private hold(tagId: string, side: Side, sure: string[], unsure: string[], shown: TagLinkView['links'][string]): string[] {
    const key = `${side} ${tagId}`;
    const approved = this.approved.get(key);
    const held = unsure.filter(id => !approved?.has(id));
    shown[side] = held;
    if (held.length > 0) this.held.set(key, held);
    else this.held.delete(key);
    return [...sure, ...unsure.filter(id => approved?.has(id))];
  }

  /**
   * Who has lost the label because somebody took it off. The label also goes with a deleted chat, and the chat can be back
   * by now. So it counts only if WhatsApp said it, or if this session has seen the label on that very chat before. It can
   * also have moved to a chat of the same person with another ID: to a new one without a contact, or to one that has a
   * contact of its own. `unsureLabel`: they have the tag and were not known to have had the label.
   */
  private whomToUntag(
    tagId: string, label: WAList, missing: string[], unsureLabel: string[], members: number, { withChat, labelled }: Record<'withChat' | 'labelled', Map<string, string[]>>,
    shown: TagLinkView['links'][string], { whatsapp, seen }: Pass,
  ): string[] {
    const unsure = unsureLabel.filter(id => this.hasLasted(`ask ${tagId} ${id}`, GONE_MS, seen));
    if (isMassRemoval(missing.length, members, !label.chats.some(isPerson))) return this.hold(tagId, 'removed', [], [...missing, ...unsure], shown);
    const sure: string[] = [];
    for (const id of missing) {
      const chats = withChat.get(id) ?? [];
      const hasMoved = shown.newChats > 0 || labelled.has(whatsapp.linked[id]);
      const deletedAt = Math.max(0, ...chats.map(chat => whatsapp.removedChats[chat] ?? 0));
      const saidAt = Math.max(0, ...chats.map(chat => this.takenOff.get(`${label.id} ${chat}`) ?? 0));
      const isSaid = saidAt > deletedAt + (deletedAt && EVENT_SETTLE_MS) && isWithin(saidAt, EVENT_VALID_MS);
      if (isSaid && !hasMoved) {
        const left = saidAt + EVENT_SETTLE_MS - Date.now();
        if (left <= 0) sure.push(id);
        else this.nextIn = Math.min(this.nextIn, left);
      } else if (this.hasLasted(`person ${tagId} ${id}`, GONE_MS, seen)) {
        const wasSeen = !hasMoved && (this.seenLabel.get(`${label.id} ${id}`) ?? 0) > deletedAt;
        (wasSeen ? sure : unsure).push(id);
      }
    }
    return this.hold(tagId, 'removed', sure, unsure, shown);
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
      : this.hold(tag.id!, 'untagged', [...byPerson, ...elsewhere], [...unsure, ...doubtful], shown);
  }
}

export const tagLinks = new TagLinks();
