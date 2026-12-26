import type { SuggestedText } from '../message/MessageService';

export type ReplyStep = 'idle' | 'setup' | 'writing' | 'ready' | 'sending' | 'sent' | 'unsure' | 'failed';

export interface ReplyState {
  step: ReplyStep;
  text: string;
  /** The text as AI has written it. */
  written: string;
  /** The last message of the chat that the person has seen this text with. */
  basis: string;
  /** Something was written in the chat after the text. */
  newer: boolean;
  /** The text was put into the message box. From there the person sends it, so it is not sent from here too. */
  filled: boolean;
  /** Maybe it was, or another version of it. It is not sent from here either, but it stays. */
  maybeFilled: boolean;
  /** It is being put there. Meanwhile it is neither sent nor written again. */
  filling?: symbol;
  /** The key of a text that says what went wrong. */
  notice: string;
}

export interface LastMessage {
  id: string;
  mine: boolean;
}

export interface ReplyHost {
  hasBotInfo(): Promise<boolean>;
  /** After `signal` nobody waits for the answer any more. */
  write(chatId: string, signal: AbortSignal): Promise<SuggestedText>;
  /** Returns why it did not. After `signal` it does nothing any more. */
  fill(chatId: string, text: string, signal: AbortSignal): Promise<string | undefined>;
  /** True if WhatsApp has confirmed it. False says nothing about whether it was sent. */
  send(chatId: string, text: string): Promise<boolean | 'failed'>;
  isOpen(chatId: string): Promise<boolean>;
  lastMessage(chatId: string): Promise<LastMessage | undefined>;
  onChange(chatId: string): void;
}

export const CHECK_WAIT_MS = 5000;
export const FILL_WAIT_MS = 5000;
export const SEND_WAIT_MS = 20_000;
const IDLE: ReplyState = { step: 'idle', text: '', written: '', basis: '', newer: false, filled: false, maybeFilled: false, notice: '' };

/** The answer, or "late" if it takes longer. */
async function within<T>(answer: Promise<T>, time: number): Promise<T | 'late'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([answer, new Promise<'late'>(resolve => { timer = setTimeout(() => resolve('late'), time); })]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The suggested replies of all chats, until the page is loaded again. Each belongs to the chat it was asked for.
 * Only a click writes one, and only a click sends one. A text whose sending is not confirmed is never sent again from here.
 */
export class ReplyDesk {
  private states = new Map<string, ReplyState>();
  /** Goes up when everything is forgotten, so that what still runs has no effect any more. */
  private round = 0;
  /** Goes up with every new message, in any chat. */
  private news = 0;
  private writing = new AbortController();

  constructor(private host: ReplyHost) {}

  get(chatId: string): ReplyState {
    return this.states.get(chatId) || IDLE;
  }

  forgetAll(): void {
    this.round += 1;
    this.states.clear();
    this.stopWriting();
  }

  /** No answer comes any more. What was there before a text was asked for comes back. */
  stopWriting(): void {
    this.writing.abort();
    this.writing = new AbortController();
  }

  /** What the person changes in the text. */
  edit(chatId: string, text: string): void {
    const state = this.states.get(chatId);
    if (state?.step !== 'ready') return;
    const { filled, maybeFilled } = state;
    this.states.set(chatId, { ...state, text, filled: false, maybeFilled: maybeFilled || filled });
  }

  async write(chatId: string): Promise<void> {
    const before = this.get(chatId);
    if (before.step === 'writing' || before.step === 'sending' || before.filling) return;
    const round = this.round;
    const { signal } = this.writing;
    const stopped = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Stopped')), { once: true });
    });
    this.set(chatId, { ...before, step: 'writing', notice: '' });
    // A text that is there already stays when no new one comes.
    const back = (notice: string) => this.set(chatId, { ...before, step: before.step === 'setup' ? 'idle' : before.step, notice });
    try {
      const ready = await Promise.race([stopped, this.host.hasBotInfo()]);
      if (round !== this.round) return;
      if (!ready) {
        if (before.text) back('companionReplySetup');
        else this.set(chatId, { ...IDLE, step: 'setup' });
        return;
      }
      const result = await Promise.race([stopped, this.host.write(chatId, signal)]);
      if (round !== this.round) return;
      if ('text' in result) this.set(chatId, { ...IDLE, step: 'ready', text: result.text, written: result.text, basis: result.basis });
      // The panel has opened and says what is missing.
      else back(result.failure === 'accessPromptShown' ? '' : NOTICES[result.failure] || 'companionReplyFailed');
    } catch {
      if (round === this.round) back('companionReplyFailed');
      return;
    }
    await this.look(chatId);
  }

  async fill(chatId: string): Promise<boolean> {
    const state = this.get(chatId);
    if ((state.step !== 'ready' && state.step !== 'unsure' && state.step !== 'failed') || state.filling || !state.text.trim()) return false;
    const round = this.round;
    const filling = Symbol(chatId);
    this.set(chatId, { ...state, filling, notice: '' });
    const stop = new AbortController();
    const answer = this.host.fill(chatId, state.text.trim(), stop.signal).catch(() => 'aiDraftNotApplied');
    const problem = await within(answer, FILL_WAIT_MS);
    stop.abort();
    if (round !== this.round) return false;
    const now = this.get(chatId);
    const isSame = now.text === state.text;
    // Text that is in the box is the one from before. Otherwise the box was empty, and nobody knows what became of it.
    const filled = problem ? now.filled && problem === 'aiDraftOccupied' : isSame;
    // After a wait that is too long it can be there already.
    const maybeFilled = now.maybeFilled || problem === 'late' || problem === 'unclear' || (!filled && (!problem || now.filled));
    // Not for another text that was written meanwhile.
    if (now.filling === filling) this.set(chatId, { ...now, filling: undefined, filled, maybeFilled, notice: problem ? NOTICES[problem] || 'companionFillFailed' : '' });
    return !problem;
  }

  async send(chatId: string): Promise<void> {
    const state = this.get(chatId);
    const text = state.text.trim();
    if (state.step !== 'ready' || state.filled || state.maybeFilled || state.filling || !text) return;
    const round = this.round;
    // Before anything that waits: a second click finds it here.
    this.set(chatId, { ...state, step: 'sending', notice: '' });
    const back = (change: Partial<ReplyState>) => this.set(chatId, { ...this.get(chatId), step: 'ready', ...change });

    const checked = await within(this.check(chatId), CHECK_WAIT_MS);
    if (round !== this.round) return;
    if (!checked || checked === 'late') return back({ notice: 'companionReplyUnchecked' });
    const { last, open } = checked;
    if (last.id !== state.basis) return back({ newer: true, basis: last.id });
    if (!open) return back({ notice: 'companionReplyOtherChat' });

    const finish = (step: ReplyStep) => {
      if (round === this.round) this.set(chatId, { ...IDLE, step, text, written: state.written });
    };
    const sent = this.host.send(chatId, text).catch(() => false);
    const inTime = await within(sent, SEND_WAIT_MS);
    finish(inTime === true ? 'sent' : inTime === 'failed' ? 'failed' : 'unsure');
    if (inTime !== 'late') return;
    void sent.then(confirmed => {
      if (confirmed && this.get(chatId).step === 'unsure' && this.get(chatId).text === text) {
        finish(confirmed === true ? 'sent' : 'failed');
      }
    });
  }

  /** How the chat is now. What is written during the check counts too. */
  private async check(chatId: string): Promise<{ last: LastMessage; open: boolean } | undefined> {
    const until = Date.now() + CHECK_WAIT_MS;
    try {
      while (Date.now() < until) {
        const { news } = this;
        const last = await this.host.lastMessage(chatId);
        const open = await this.host.isOpen(chatId);
        if (!last) return undefined;
        if (news === this.news) return { last, open };
      }
    } catch { /* It could not be checked. */ }
    return undefined;
  }

  /** Something was written in this chat or in another one, by anybody. */
  async onNewMessage(chatId: string): Promise<void> {
    this.news += 1;
    await this.look(chatId);
  }

  /** Compares a text that is there with the last message of its chat. */
  private async look(chatId: string): Promise<void> {
    const { step } = this.get(chatId);
    if (step !== 'ready' && step !== 'sent') return;
    const round = this.round;
    const last = await this.host.lastMessage(chatId).catch(() => undefined);
    const state = this.get(chatId);
    if (!last || round !== this.round || state.step !== step) return;
    if (step === 'sent') {
      if (!last.mine) this.set(chatId, IDLE);
    } else if (last.id !== state.basis && last.mine && state.filled) {
      this.set(chatId, IDLE);
    } else if (last.id !== state.basis) {
      this.set(chatId, { ...state, newer: true, basis: last.id });
    }
  }

  private set(chatId: string, state: ReplyState): void {
    this.states.set(chatId, state);
    this.host.onChange(chatId);
  }
}

const NOTICES: Record<string, string> = {
  late: 'companionFillUnclear',
  unclear: 'companionFillUnclear',
  aiDraftMissing: 'companionReplyNoText',
  aiDraftNoReply: 'aiDraftNoReply',
  aiDraftBusy: 'aiDraftBusy',
  aiDraftOccupied: 'companionFillOccupied',
  aiDraftCancelled: 'companionReplyOtherChat',
};
