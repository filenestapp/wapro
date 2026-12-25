import type { CompanionAnswer, CompanionChange, CompanionData, CompanionDraft, CompanionRefusal, FollowUpChange } from '../../../src/types/chatCompanion';
import type { PostMessage } from '../../../src/types/whatsapp';
import { continues } from '../../../src/utils/sameNote';
import { Singleton } from '../../utils/Singleton';
import { toast } from '../../utils/toastUtils';
import { postMessageToWindow } from '../../utils/utils';
import { createWAProMark, ensureWAProUI } from '../../utils/waProUI';
import { PermissionService } from '../PermissionService';
import type { WAProService } from '../WAProService';
import { t } from '../i18nService';
import { isPanelCovered } from '../panelCover';
import { chatPlugins } from '../chatPlugins';
import { MainUI } from '../ui/MainUI';
import { COMPANION_CSS } from './companionCss';
import { CompanionLayout, currentMode, prefersOpen, savePreference, type CompanionMode } from './companionLayout';
import { button, element } from './dom';
import { dueText, FollowUps, type FollowUpDraft, settleDraft } from './FollowUps';
import { MoreDetails } from './MoreDetails';
import { NoteKeeper, type NoteState } from './noteKeeper';
import { PluginCards } from './PluginCards';
import { ReplyDesk } from './replyDesk';
import { createReplyHost } from './replyHost';
import { SuggestedReply } from './SuggestedReply';
import { TagEditor } from './TagEditor';

const STYLE_ID = 'wa-pro-companion-styles';
const CHECK_MS = 1000;
const LOAD_WAIT_MS = 10_000;
const SAVE_WAIT_MS = 15_000;
/** The panel's answer while it is covered. */
const NOT_CONFIRMED = 'NUMBER_NOT_CONFIRMED';
/** Why the panel is covered, see `CoverReason` there. */
const COVER_TITLES: Record<string, string> = {
  SEAT_LIMIT_REACHED: 'companionSeatsFull',
  SEAT_DISABLED: 'companionSeatDisabled',
  WHATSAPP_MISMATCH: 'companionOtherNumber',
  WORKSPACE_INACTIVE: 'companionWorkspaceInactive',
};
const COLLAPSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/><path d="m8 9 3 3-3 3"/></svg>';

/** empty: it is collapsed or not allowed, so nothing of the customer is in the page. */
type View = 'empty' | 'loading' | 'ready' | 'failed' | 'refused';

interface Waiting {
  resolve: () => void;
  reject: (error: SaveError) => void;
  session?: string;
  timer: ReturnType<typeof setTimeout>;
}

class SaveError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

/** People and groups. Channels, broadcasts and the status have no customer. */
export const hasCustomer = (chatId: string): boolean => /@(c\.us|lid|g\.us)$/.test(chatId);

/**
 * The chat companion: what WA Pro knows about the customer of the open chat, beside the chat.
 * It belongs to one chat at a time. When the chat changes, everything of the customer before goes at once.
 */
export class ChatCompanionUI extends Singleton<ChatCompanionUI> {
  private chatId = '';
  /** The name that WhatsApp shows. */
  private chatName = '';
  private view: View = 'empty';
  private session?: string;
  /** Also after the panel has refused it. */
  private lastSession?: string;
  private refusedBecause?: string;
  private denied = false;
  private data: CompanionData | null = null;
  private request?: string;
  private loadTimer?: ReturnType<typeof setTimeout>;
  private checkTimer?: ReturnType<typeof setInterval>;
  private waiting = new Map<string, Waiting>();
  private notes = new NoteKeeper(
    (contactId, notes, ifNotes) => this.saveNote(contactId, notes, ifNotes),
    (contactId, state) => this.onNoteState(contactId, state),
    (contactId, text) => this.sendDraft({ contactId, text }),
  );

  private root: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private shownRights = '';
  private mayUsePlugins?: boolean;
  private shownNext = 'null';
  private shownBlocked = false;
  private tagEditor: TagEditor | null = null;
  private followUps: FollowUps | null = null;
  private reply: SuggestedReply | null = null;
  private wa?: WAProService;
  private details: MoreDetails | null = null;
  private detailsOpen = false;
  private plugins: PluginCards | null = null;
  private desk = new ReplyDesk({
    ...createReplyHost(() => {
      if (!this.wa) throw new Error('WhatsApp is not ready');
      return this.wa;
    }),
    onChange: chatId => {
      if (chatId === this.chatId) this.reply?.update();
    },
  });
  private followUpDrafts = new Map<string, FollowUpDraft[]>();
  private noteBox: HTMLTextAreaElement | null = null;
  private noteStatus: HTMLElement | null = null;

  private layout = new CompanionLayout();
  private openOverChat = false;
  private cannotMakeRoom = false;
  private listeners = new Set<() => void>();

  constructor() {
    super();
    chatPlugins.onChange(() => {
      this.dropPlugins();
      this.plugins?.update();
    });
  }

  /** Only the plugins that are switched on now, also when the answers come late. */
  private dropPlugins(): void {
    if (this.data?.pluginIds) chatPlugins.keep(this.chatId, this.data.pluginIds);
  }

  /** How WhatsApp is asked from here. */
  public setWAPro(wa: WAProService): void {
    this.wa = wa;
  }

  // ---------- The open chat ----------

  public show(chatId: string, name = ''): void {
    if (chatId === this.chatId) return;
    if (!hasCustomer(chatId)) {
      this.hide();
      return;
    }
    this.leaveChat();
    this.chatId = chatId;
    this.chatName = name;
    this.start();
    this.updateMode();
    this.reload();
    this.announce();
  }

  /** The name came later than the chat. */
  public setName(chatId: string, name: string): void {
    if (!name || chatId !== this.chatId) return;
    this.chatName = name;
    this.fill();
  }

  public hide(): void {
    if (!this.chatId) return;
    this.leaveChat();
    this.chatId = '';
    this.chatName = '';
    this.send('COMPANION_CLOSE');
    this.renderEmpty();
    this.updateMode();
    clearInterval(this.checkTimer);
    this.checkTimer = undefined;
  }

  /** The panel has started, maybe again. Then it does not answer any more what it was asked before. */
  public onPanelStarted(): void {
    this.desk.stopWriting();
  }

  /** The panel has started, or the rights or the account have changed. */
  public onPanelReady(): void {
    this.denied = false;
    const mayUsePlugins = PermissionService.getInstance().has('pages', 'plugins');
    const isChanged = this.mayUsePlugins !== undefined && this.mayUsePlugins !== mayUsePlugins;
    this.mayUsePlugins = mayUsePlugins;
    // Also without an open chat: the last one can be opened again.
    if (isChanged) chatPlugins.clear();
    if (!this.chatId) return;
    // Without the plan the plugins answer only why they cannot be used.
    if (isChanged && !isPanelCovered()) chatPlugins.reload(this.chatId);
    if (!this.isAllowed()) {
      this.deny();
      return;
    }
    this.updateMode();
    // Only for other rights: a new box would take the focus from somebody who is typing.
    if (this.view === 'ready' && this.shownRights !== this.rights()) {
      if (!this.mayEdit()) void this.notes.flush(this.chatId);
      this.renderReady();
    }
    if (this.view === 'empty') this.reload();
    else this.load();
  }

  /** The panel does not work for its account at the moment. It says that it is ready when it goes on. */
  public onPanelCovered(reason?: string): void {
    this.refuse(reason);
  }

  /** Whether the companion is about this chat, or about none. */
  public isAbout(chatId: string): boolean {
    return !this.chatId || this.chatId === chatId;
  }

  /** Whether there is a button that opens it. */
  public isAvailable(chatId: string): boolean {
    return hasCustomer(chatId) && this.isAllowed();
  }

  private isAllowed(): boolean {
    return !this.denied && PermissionService.getInstance().has('pages', 'contacts');
  }

  private mayEdit(): boolean {
    return PermissionService.getInstance().hasOperation('contacts:update');
  }

  /** Somebody has written in some chat. One person can have two IDs, so the open chat itself is asked. */
  public onNewMessage(): void {
    if (this.chatId) void this.desk.onNewMessage(this.chatId);
  }

  /** The tags of the open chat, as they are now. */
  public getTags(chatId: string): string[] | undefined {
    return this.data?.contactId === chatId ? this.data.tags.map(tag => tag.name) : undefined;
  }

  /** The next reminder of the open chat, for the strip. */
  public getNextFollowUp(chatId: string): { text: string; late: boolean } | undefined {
    const due = this.data?.contactId === chatId ? this.data.followUps?.find(item => item.due)?.due : undefined;
    return due ? { text: dueText(due), late: due < Date.now() } : undefined;
  }

  private forgetTexts(): void {
    this.notes.forgetAll();
    this.followUpDrafts.clear();
    this.desk.forgetAll();
  }

  private leaveChat(): void {
    if (this.chatId) void this.notes.flush(this.chatId);
    clearTimeout(this.loadTimer);
    this.request = undefined;
    this.data = null;
  }

  /** Shows the open chat from the start. */
  private reload(): void {
    if (this.isOpen()) this.renderLoading();
    else this.renderEmpty();
    this.load();
  }

  private load(): void {
    clearTimeout(this.loadTimer);
    if (!this.isAllowed()) return;
    // An answer to an earlier request is not wanted any more.
    if (isPanelCovered()) {
      this.refuse(this.refusedBecause);
      return;
    }
    // The panel tells it again when it has started.
    if (!MainUI.getInstance().getAppReady()) return;
    this.request = this.send('COMPANION_OPEN', { contactId: this.chatId, tagsOnly: !this.isOpen() }, 'COMPANION_DATA');
    this.loadTimer = setTimeout(() => {
      if (this.view === 'loading') this.renderFailed();
    }, LOAD_WAIT_MS);
  }

  // ---------- Messages of the panel ----------

  public receive({ payload, requestId }: PostMessage): void {
    if (!this.chatId || !requestId || requestId !== this.request) return;
    const answer = payload as CompanionAnswer<CompanionData>;
    clearTimeout(this.loadTimer);
    if (!answer.success) {
      if (!this.obey(answer) && ['loading', 'refused'].includes(this.view)) this.renderFailed();
      return;
    }
    const { contactId, name, phone, tags, notes, knownTags, session, leftNote, followUps, details, blocked, pluginIds } = answer;
    const isOther = this.useSession(session);
    const isOpen = this.isOpen();
    this.data = isOpen ? { contactId, name, phone, tags, notes, knownTags, session, leftNote, followUps, details, blocked, pluginIds } : this.onlyTags(answer);
    this.dropPlugins();
    if (!isOpen) this.renderEmpty();
    // Nothing that was started in another session goes on in this one.
    // Blocked or not any more: the suggested reply goes or comes.
    else if (this.view === 'ready' && !isOther && !!blocked === this.shownBlocked) this.fill();
    else this.renderReady();
    if (isOpen) this.notes.confirm(contactId, notes);
    this.announce();
  }

  /** The strip shows them while the companion is collapsed. */
  private onlyTags({ contactId, tags, session, followUps, pluginIds }: CompanionData): CompanionData {
    const next = followUps?.find(({ due }) => due);
    return {
      contactId, tags, session, pluginIds, name: '', phone: '', notes: '', knownTags: [],
      followUps: followUps && (next ? [{ id: next.id, title: '', due: next.due }] : []),
    };
  }

  /** Whether it is another one. */
  private useSession(session: string): boolean {
    if (session === this.session) return false;
    const isOther = this.lastSession !== undefined && this.lastSession !== session;
    if (this.session !== undefined) this.forgetTexts();
    this.session = session;
    this.lastSession = session;
    if (isOther) chatPlugins.reload(this.chatId);
    return true;
  }

  /** What the panel says about the whole companion. True: this was it. */
  private obey({ code, reason }: { code?: string; reason?: string }): boolean {
    if (code === NOT_CONFIRMED) this.refuse(reason);
    else if (code === 'NO_ACCESS' satisfies CompanionRefusal) {
      this.denied = true;
      this.deny();
    } else if (code === 'OTHER_SESSION' satisfies CompanionRefusal) {
      this.forgetTexts();
      chatPlugins.clear();
      this.session = undefined;
      // The plugins are asked again, whichever comes next.
      this.lastSession = '';
      this.data = null;
      if (this.chatId) this.reload();
    } else return false;
    return true;
  }

  private deny(): void {
    if (this.notes.hasUnsaved()) toast.error(t('companionNoteNoRight'));
    this.leaveChat();
    this.forgetTexts();
    this.renderEmpty();
    this.updateMode();
    this.announce();
  }

  public saved({ payload, requestId }: PostMessage): void {
    const waiting = this.waiting.get(String(requestId));
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.waiting.delete(String(requestId));
    const answer = payload as CompanionAnswer;
    if (answer.success) {
      waiting.resolve();
      return;
    }
    // First this, so that nobody is told about a text that is not wanted any more.
    // A late answer about an earlier session says nothing about this one.
    if (waiting.session === this.session) this.obey(answer);
    waiting.reject(new SaveError(answer.error || 'SAVE_FAILED', answer.code));
  }

  private send(type: string, payload?: unknown, response?: string): string {
    return String(MainUI.getInstance().sendToIframe({ type, payload, response } as PostMessage).requestId);
  }

  private save(change: CompanionChange): Promise<void> {
    return new Promise((resolve, reject) => {
      const id = this.send('COMPANION_SAVE', { ...change, session: this.session }, 'COMPANION_SAVED');
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new SaveError('NO_ANSWER'));
      }, SAVE_WAIT_MS);
      this.waiting.set(id, { resolve, reject, timer, session: this.session });
    });
  }

  private sendDraft(draft: CompanionDraft): void {
    this.send('COMPANION_DRAFT', { ...draft, session: this.session });
  }

  private async saveNote(contactId: string, notes: string, ifNotes?: string[]): Promise<void> {
    try {
      await this.save({ contactId, notes, ...(ifNotes && { ifNotes }) });
    } catch (error) {
      if ((error as SaveError).code === 'NOTE_CHANGED' satisfies CompanionRefusal) {
        // The panel has kept this text and shows it beside the newer note.
        // Something newer in the box is asked about after the next save.
        if (this.notes.state(contactId) === 'saving' && this.notes.unsaved(contactId) === notes) this.notes.forget(contactId);
        if (contactId !== this.chatId) toast.error(t('companionNoteFailedElsewhere'));
        else if (!this.noteStatus) toast.error(t('companionNoteFailedHere'));
        else {
          if (!this.notes.unsaved(contactId)) this.noteStatus.textContent = '';
          this.fill();
        }
      }
      throw error;
    }
  }

  private async changeTags(change: Pick<CompanionChange, 'addTags' | 'removeTag'>): Promise<void> {
    const { chatId: contactId, session } = this;
    if (this.data) {
      // Shown at once. The panel sends the stored tags afterwards.
      const added = (change.addTags || []).map(name => this.data!.knownTags.find(tag => tag.name === name) || { name });
      this.data = { ...this.data, tags: [...this.data.tags.filter(tag => tag.name !== change.removeTag), ...added] };
      this.fill();
      this.announce();
    }
    try {
      await this.save({ contactId, ...change });
    } catch {
      if (this.view === 'refused' || session !== this.session) return;
      toast.error(t('companionTagFailed'));
      if (contactId === this.chatId) this.load();
    }
  }

  // ---------- Open and collapsed ----------

  public isOpen(): boolean {
    return ['beside', 'over'].includes(currentMode());
  }

  /** Called when it opens or collapses and when the tags change. */
  public onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  private announce(): void {
    this.listeners.forEach(listener => listener());
  }

  public open(): void {
    if (!this.chatId || !this.isAllowed()) return;
    if (this.fits()) savePreference(true);
    else this.openOverChat = true;
    this.updateMode();
    this.root?.querySelector<HTMLElement>('.wa-pro-companion-collapse')?.focus();
  }

  public collapse(returnFocus = true): void {
    if (currentMode() === 'beside') savePreference(false);
    this.openOverChat = false;
    void this.notes.flush(this.chatId);
    this.updateMode();
    if (returnFocus) document.querySelector<HTMLElement>('.wa-pro-strip-customer')?.focus();
  }

  private fits(): boolean {
    return !this.cannotMakeRoom && this.layout.hasRoom();
  }

  private updateMode(): void {
    const before = currentMode();
    let mode: CompanionMode = 'hidden';
    if (this.chatId && this.isAllowed()) {
      const fits = this.fits();
      if (fits) this.openOverChat = false;
      mode = fits ? (prefersOpen() ? 'beside' : 'collapsed') : this.openOverChat ? 'over' : 'collapsed';
    }
    if (!this.layout.apply(mode)) {
      this.cannotMakeRoom = true;
      mode = 'collapsed';
      this.layout.apply(mode);
    }
    if (mode === before) return;
    const wasOpen = ['beside', 'over'].includes(before);
    if (this.isOpen() !== wasOpen && ![before, mode].includes('hidden')) {
      if (mode === 'collapsed') {
        void this.notes.flush(this.chatId);
        if (this.data) this.data = this.onlyTags(this.data);
      }
      this.reload();
    } else {
      this.fitNote();
      this.reply?.fitBox();
    }
    this.announce();
  }

  private start(): void {
    ensureWAProUI();
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = COMPANION_CSS;
      document.head.appendChild(style);
    }
    if (!this.root) this.build();
    if (!this.root!.isConnected) document.body.appendChild(this.root!);
    // WhatsApp's contact info opens and closes without a message to us.
    if (!this.checkTimer) this.checkTimer = setInterval(() => this.check(), CHECK_MS);
  }

  private check(): void {
    this.updateMode();
    this.followUps?.tick();
    const next = JSON.stringify(this.getNextFollowUp(this.chatId) ?? null);
    if (next === this.shownNext) return;
    this.shownNext = next;
    if (!this.isOpen()) this.announce();
  }

  private build(): void {
    const root = element('aside', 'wa-pro-companion');
    root.id = 'wa-pro-companion';
    this.body = element('div', 'wa-pro-companion-body');
    this.root = root;
    this.renderHead();

    // Keys that are meant for the companion must not reach WhatsApp's shortcuts.
    for (const type of ['keydown', 'keypress', 'keyup', 'paste', 'copy', 'cut', 'beforeinput', 'input']) {
      root.addEventListener(type, event => {
        // Escape closes the panel when it is open above the page.
        if (!MainUI.getInstance().isDrawerOpen) event.stopPropagation();
      });
    }
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing && currentMode() === 'over') {
        event.preventDefault();
        this.collapse();
      }
    });
    document.addEventListener('pointerdown', event => {
      if (this.chatId && currentMode() === 'over' && !root.contains(event.target as Node)) this.collapse(false);
    }, true);
    window.addEventListener('resize', () => {
      if (this.chatId) this.updateMode();
    });
    window.addEventListener('pagehide', () => void this.notes.flush(this.chatId));
  }

  private renderHead(): void {
    if (!this.root || !this.body) return;
    this.root.setAttribute('aria-label', t('companionTitle'));
    const head = element('div', 'wa-pro-companion-head');
    const collapse = button('wa-pro-companion-collapse', '', () => this.collapse());
    collapse.innerHTML = COLLAPSE_ICON;
    collapse.setAttribute('aria-label', t('companionCollapse'));
    collapse.title = t('companionCollapse');
    head.append(createWAProMark(), element('span', '', 'WA Pro'), collapse);
    this.root.replaceChildren(head, this.body);
  }

  // ---------- Content ----------

  private renderEmpty(): void {
    this.view = 'empty';
    this.clearParts();
    this.body?.replaceChildren();
  }

  private clearParts(): void {
    this.tagEditor = null;
    this.followUps = null;
    this.reply = null;
    this.details = null;
    this.plugins = null;
    this.noteBox = null;
    this.noteStatus = null;
  }

  private renderLoading(): void {
    this.view = 'loading';
    this.clearParts();
    const name = this.chatName;
    const bars = ['70%', '100%', '55%'].map(width => {
      const bar = element('div', 'wa-pro-companion-skeleton');
      bar.style.width = width;
      return bar;
    });
    const status = element('div', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-label', t('loading'));
    status.append(...bars);
    this.body!.replaceChildren(...(name ? [element('h2', 'wa-pro-companion-name', name)] : []), status);
    this.body!.scrollTop = 0;
  }

  private renderFailed(): void {
    this.view = 'failed';
    this.renderCard('', t('companionFailed'), t('companionRetry'), () => {
      this.renderLoading();
      this.load();
    });
  }

  /** The panel is covered. The companion starts again when it goes on. */
  private refuse(reason?: string): void {
    this.refusedBecause = reason;
    clearTimeout(this.loadTimer);
    this.request = undefined;
    this.data = null;
    this.forgetTexts();
    this.announce();
    if (!this.chatId || !this.isAllowed()) return;
    this.view = 'refused';
    this.renderCard(t(COVER_TITLES[reason || ''] || 'companionRefusedTitle'), t('companionRefusedText'), t('companionRefusedAction'),
      () => MainUI.getInstance().openDrawer());
  }

  private renderCard(title: string, text: string, action: string, onClick: () => void): void {
    this.clearParts();
    const card = element('div', 'wa-pro-companion-card');
    card.setAttribute('role', 'status');
    if (title) card.append(element('strong', '', title));
    card.append(element('p', '', text), button('wa-pro-companion-primary', action, onClick));
    this.body!.replaceChildren(card);
  }

  private rights(): string {
    const permissions = PermissionService.getInstance();
    return [
      this.mayEdit(), permissions.has('contactSettings'), permissions.has('pages', 'todolist'),
      permissions.hasOperation('todolist:create'), permissions.hasOperation('todolist:update'),
      permissions.has('smartReply'),
    ].join();
  }

  private renderReady(): void {
    if (!this.data) return;
    this.view = 'ready';
    this.shownRights = this.rights();
    this.shownBlocked = !!this.data.blocked;
    const permissions = PermissionService.getInstance();
    const mayEdit = this.mayEdit();

    const name = element('h2', 'wa-pro-companion-name');
    const phone = element('p', 'wa-pro-companion-mute wa-pro-companion-phone');
    this.tagEditor = new TagEditor({
      add: addTags => void this.changeTags({ addTags }),
      remove: removeTag => void this.changeTags({ removeTag }),
    }, mayEdit);

    const note = element('div', 'wa-pro-companion-note');
    this.noteBox = null;
    this.noteStatus = null;
    if (mayEdit) {
      const contactId = this.chatId;
      const box = element('textarea', '');
      box.dir = 'auto';
      box.setAttribute('aria-label', t('companionNote'));
      box.placeholder = t('companionNotePlaceholder');
      box.addEventListener('input', () => {
        this.notes.type(contactId, box.value, this.data?.notes ?? '');
        this.fitNote();
      });
      box.addEventListener('blur', () => {
        if (this.notes.state(contactId) === 'typing') void this.notes.flush(contactId);
      });
      this.noteBox = box;
      this.noteStatus = element('div', 'wa-pro-companion-status');
      this.noteStatus.setAttribute('role', 'status');
      note.append(this.buildLeftNote(contactId, box), box, this.noteStatus);
    } else {
      const text = element('p', '');
      text.dir = 'auto';
      note.append(text);
    }

    this.buildReply();
    this.details = new MoreDetails(this.detailsOpen, open => { this.detailsOpen = open; });
    this.plugins = new PluginCards(this.chatId);
    this.body!.replaceChildren(
      ...(this.reply ? [this.reply.element] : []), name, phone, this.tagEditor.element, note, this.buildFollowUps(),
      this.details.element,
    );
    if (permissions.has('contactSettings')) {
      this.body!.append(button('wa-pro-companion-link', t('companionMore'), () => this.openContact()));
    }
    this.body!.append(this.plugins.element);
    this.fill();
    this.reply?.fitBox();
    const state = this.notes.state(this.chatId);
    if (state) this.onNoteState(this.chatId, state);
  }

  /** A text that was typed and not saved. The person decides, because the stored note can be newer. */
  private buildLeftNote(contactId: string, box: HTMLTextAreaElement): HTMLElement {
    const left = element('div', 'wa-pro-companion-card wa-pro-companion-left');
    left.setAttribute('role', 'status');
    left.hidden = true;
    const text = element('p', 'wa-pro-companion-left-text');
    text.dir = 'auto';
    const done = () => {
      this.sendDraft({ contactId, left: true });
      left.hidden = true;
      if (this.data) this.data = { ...this.data, leftNote: undefined };
      box.focus();
    };
    left.append(
      element('strong', '', t('companionLeftNote')), text,
      button('wa-pro-companion-primary', t('companionLeftNoteAdd'), () => {
        const [before, added] = [box.value.trim(), text.textContent!];
        // Often it is the note with more typed after it.
        box.value = !before || continues(added.trimStart(), before) ? added : `${before}\n${added}`;
        this.notes.type(contactId, box.value, this.data?.notes ?? '');
        this.fitNote();
        done();
      }),
      button('wa-pro-companion-link', t('companionLeftNoteDrop'), done),
    );
    return left;
  }

  /** For one person who is not blocked. A group has several who could be meant. */
  private buildReply(): void {
    const allowed = PermissionService.getInstance().has('smartReply') && !this.chatId.endsWith('@g.us') && !this.data?.blocked;
    this.reply = allowed
      ? new SuggestedReply(this.chatId, this.desk, () => postMessageToWindow({ type: 'OPEN_SETTINGS', payload: {} })) : null;
  }

  private buildFollowUps(): HTMLElement {
    const permissions = PermissionService.getInstance();
    if (!permissions.has('pages', 'todolist')) {
      const section = element('section', 'wa-pro-companion-section');
      const card = element('div', 'wa-pro-companion-card');
      card.append(
        element('p', 'wa-pro-companion-mute', t('companionFollowUpsLocked')),
        // The panel shows the plans, or asks to sign in.
        button('wa-pro-companion-secondary', t('companionSeePro'), () => this.send('MESSAGE_ACTION_LOCKED')),
      );
      section.append(element('h3', '', t('companionFollowUps')), card);
      return section;
    }
    const contactId = this.chatId;
    this.followUps = new FollowUps(contactId, {
      mayCreate: permissions.hasOperation('todolist:create'),
      mayUpdate: permissions.hasOperation('todolist:update'),
      customer: () => this.data?.name || this.chatName || this.data?.phone || '',
      save: followUp => this.saveFollowUp(contactId, followUp),
      openList: () => MainUI.getInstance().openDrawer('todolist'),
      drafts: this.followUpDrafts,
    });
    return this.followUps.element;
  }

  private async saveFollowUp(contactId: string, followUp: FollowUpChange): Promise<void> {
    const { session } = this;
    try {
      await this.save({ contactId, followUp });
      // The chat can have changed meanwhile, and come back with a new form.
      if (session !== this.session || followUp.completed !== undefined) return;
      settleDraft(this.followUpDrafts, contactId, followUp);
      if (contactId === this.chatId) this.followUps?.checkForm();
    } catch (error) {
      if (this.view !== 'refused' && session === this.session) toast.error(t('companionFollowUpFailed'));
      if (contactId === this.chatId && this.data) this.followUps?.update(this.data.followUps || []);
      throw error;
    }
  }

  /** Puts the data into the parts that are there, so that a box somebody is typing in stays. */
  private fill(): void {
    if (!this.data || !this.body || !this.tagEditor) return;
    const { phone, tags, notes, knownTags } = this.data;
    // WhatsApp knows a name also for somebody who is not stored.
    const name = this.data.name || this.chatName;
    const isGroup = this.chatId.endsWith('@g.us');
    const digits = (text: string) => text.replace(/\D/g, '');
    this.body.querySelector('.wa-pro-companion-name')!.textContent = name || phone || t('companionTitle');
    const phoneLine = this.body.querySelector<HTMLElement>('.wa-pro-companion-phone')!;
    phoneLine.textContent = phone;
    phoneLine.hidden = isGroup || !phone || !name || digits(name) === digits(phone);
    this.tagEditor.update(tags, knownTags);
    this.followUps?.update(this.data.followUps || []);
    this.details?.update(this.data.details);

    const text = this.notes.unsaved(this.chatId) ?? notes;
    if (!this.noteBox) {
      this.body.querySelector('.wa-pro-companion-note p')!.textContent = text || t('companionNoNote');
      return;
    }
    const left = this.body.querySelector<HTMLElement>('.wa-pro-companion-left')!;
    left.hidden = !this.data.leftNote;
    left.querySelector('.wa-pro-companion-left-text')!.textContent = this.data.leftNote ?? '';
    // Spaces at the end are not stored. They stay in the box while somebody types.
    if (this.noteBox.value.trim() !== text.trim()) this.noteBox.value = text;
    this.fitNote();
  }

  private fitNote(): void {
    if (!this.noteBox) return;
    this.noteBox.style.height = 'auto';
    if (this.noteBox.scrollHeight) this.noteBox.style.height = `${this.noteBox.scrollHeight}px`;
  }

  private onNoteState(contactId: string, state: NoteState): void {
    if (state === 'saved' && this.data?.contactId === contactId && this.noteBox) {
      this.data = { ...this.data, notes: this.noteBox.value.trim() };
    }
    if (state === 'failed' && !this.mayEdit()) {
      // Trying again would not help.
      this.notes.forget(contactId);
      toast.error(t('companionNoteNoRight'));
      if (contactId === this.chatId) this.fill();
      return;
    }
    if (contactId !== this.chatId || !this.noteStatus) {
      // Somebody in another chat, or with the companion collapsed, would not see it there.
      if (state === 'failed') toast.error(t(contactId === this.chatId ? 'companionNoteFailedHere' : 'companionNoteFailedElsewhere'));
      return;
    }
    const texts: Record<NoteState, string> = {
      typing: '', saving: t('companionSaving'), saved: t('companionSaved'), failed: t('companionSaveFailed'),
    };
    this.noteStatus.textContent = texts[state];
    this.noteStatus.classList.toggle('is-failed', state === 'failed');
    if (state === 'failed') {
      this.noteStatus.append(button('', t('companionRetry'), () => void this.notes.flush(contactId)));
    }
  }

  private openContact(): void {
    void this.notes.flush(this.chatId);
    postMessageToWindow({ type: 'OPEN_CONTACT_SETTINGS', payload: { contactId: this.chatId } });
  }

  public updateLanguageUI(): void {
    if (!this.root) return;
    this.renderHead();
    if (!this.chatId) return;
    if (this.view === 'ready') this.renderReady();
    else if (this.view === 'refused') this.refuse(this.refusedBecause);
    else if (this.view === 'failed') this.renderFailed();
  }
}
