import type { CampaignContactRecord, DbCampaign } from '../types/whatsapp';
import { getCurrentDatabase } from '../utils/database';
import { convertArrayToMapFormat, convertContactIdToKey } from '../utils/common';
import { debugLogger } from '../utils/debug';
import { parseContent } from '../utils/functions';
import { beginDispatch, type DispatchSession } from './bulkDispatchSession';
import { countResults, csvRowsOf, DEVICE_OFFLINE, isUnconfirmed, resultAt, SEND_UNCONFIRMED, UNANSWERED_LIMIT, WHATSAPP_NOT_ANSWERING, type ResultMap, type ResultSlot } from './campaignResults';
import { authService } from './authService';
import { campaignService } from './campaignService';
import type { CampaignChange, CampaignCreatePayload } from './dataProviders/types';

/** The campaign is not this run's any more: paused, cancelled, deleted, or another run has taken it over. */
export class RunEnded extends Error {
  constructor(readonly campaign: DbCampaign | null) {
    super('The campaign is no longer sent by this run');
  }
}

/** What WhatsApp answers to a send request. */
export interface SendAnswer { messageSendResult?: string; id?: string; ack?: number }

/** WhatsApp has the message, but does not say that it was sent. It may send it later, for example after a lost connection. */
const UNSURE_ANSWERS = ['ERROR_NETWORK', 'Message send no result'];

/** The error for an answer without a result: the request was not carried out. */
export const notSent = (message: string) => Object.assign(new Error(message), { answered: true });

/** `unknown`: WhatsApp got the request but did not answer. `taken`: the message does not wait any more. */
export interface SendOutcome { result: 'success' | 'failed' | 'unknown' | 'taken'; answer?: SendAnswer; campaign: DbCampaign }

/** How many messages each recipient gets. */
export function campaignParts(campaign: Pick<DbCampaign, 'messageContent' | 'messageMedia'>) {
  const text = campaign.messageContent?.trim() && parseContent(campaign.messageContent).type !== 'media' ? 1 : 0;
  return { text, media: campaign.messageMedia?.length ?? 0 };
}

/** One entry for each message of each recipient. */
export function fullResults(campaign: DbCampaign): ResultMap {
  const { text, media } = campaignParts(campaign);
  const results: ResultMap = convertArrayToMapFormat(campaign.contactResults ?? {}, text, media);
  for (const contactId of campaign.contactIds) {
    const entries = results[convertContactIdToKey(contactId)] ??= [];
    for (let i = entries.length; i < text + media; i++) entries.push({ contactId, status: 'pending', mediaIndex: i - text });
  }
  return results;
}

// Campaigns that this panel sends. Other tabs see them by a lock, which also ends when a tab is closed or crashes.
const sending = new Map<string, number>();
const lockName = (id: string) => `wapro-campaign:${getCurrentDatabase().name}:${id}`;

const messageOf = (error: unknown) => (error instanceof Error && error.message) || (typeof error === 'string' && error) || 'Unknown error';

async function announceSending(id: string): Promise<() => void> {
  const name = lockName(id);
  sending.set(name, (sending.get(name) ?? 0) + 1);
  const endDispatch = beginDispatch();
  let release: () => void = () => {};
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await new Promise<void>(held => {
      navigator.locks.request(name, { mode: 'shared' }, () => new Promise<void>(end => { release = end; held(); }))
        .catch(error => { debugLogger.warn('No lock for the campaign:', error); held(); });
    });
  }
  return () => {
    const left = (sending.get(name) ?? 1) - 1;
    if (left > 0) sending.set(name, left); else sending.delete(name);
    endDispatch();
    release();
  };
}

/** Whether a panel, also in another tab, is sending the campaign now. */
export async function isBeingSent(id: string): Promise<boolean> {
  const name = lockName(id);
  if (sending.has(name)) return true;
  if (typeof navigator === 'undefined' || !navigator.locks) return false;
  return Boolean((await navigator.locks.query()).held?.some(lock => lock.name === name));
}

const INTERRUPTED = 'Browser refresh or page reload interrupted sending';

/** Pauses what this panel sends, and what nobody sends any more. For the end of its work with the open database. */
export async function pauseRunningCampaigns(): Promise<void> {
  const running = await getCurrentDatabase().campaigns.filter(({ status, runId }) => status === 'running' && Boolean(runId)).toArray();
  for (const { id } of running) {
    // Another tab of the same account goes on.
    if (!id || (!sending.has(lockName(id)) && await isBeingSent(id))) continue;
    await campaignService.change(id, row => row.status === 'running'
      ? { status: 'paused', pausedAt: new Date(), failureReason: INTERRUPTED, contactResults: row.contactResults, ...countResults(row) }
      : null);
  }
}

/**
 * Pauses a campaign whose panel was closed while it was sent. Returns null if it is still being sent, or was not
 * running, or is sent by another device: pausing it here would replace the newer results of that device in the cloud.
 */
export async function pauseInterrupted(id: string): Promise<DbCampaign | null> {
  if (await isBeingSent(id)) return null;
  let paused = false;
  const campaign = await campaignService.change(id, row => {
    if (row.status !== 'running' || !row.runId) return null;
    paused = true;
    return {
      status: 'paused', pausedAt: new Date(), failureReason: INTERRUPTED,
      contactResults: row.contactResults, ...countResults(row),
    };
  });
  return paused ? campaign : null;
}

/**
 * One run of sending a campaign. Only the newest run of a campaign may send, and it takes each message in the database
 * before it hands it to WhatsApp. So nobody gets a message twice, whatever ends the run.
 */
export class CampaignRun {
  private readonly id = crypto.randomUUID();
  private readonly database = getCurrentDatabase();
  private release?: () => void;
  private unpublished = false;
  private claimed = false;
  /** How many messages in a row WhatsApp got without answering. */
  private unanswered = 0;

  constructor(private readonly campaignId: string, private readonly session?: DispatchSession) {}

  /** Creates a campaign that this run sends. If the panel closes at any time after that, it is found and paused. */
  static async create(payload: CampaignCreatePayload, session?: DispatchSession): Promise<{ run: CampaignRun; campaign: DbCampaign }> {
    const id = authService.generateUniqueId('campaign');
    const run = new CampaignRun(id, session);
    const campaign = await run.claiming(() => campaignService.create({ ...payload, id, status: 'running', runId: run.id }));
    return { run, campaign: campaign! };
  }

  /** Takes a campaign that waits, and marks it as running. `change` returns nothing if it does not wait any more. */
  claim(change: CampaignChange): Promise<DbCampaign | null> {
    return this.claiming(async () => {
      let taken = false;
      const campaign = await campaignService.change(this.campaignId, row => {
        const patch = change(row);
        taken = Boolean(patch);
        // If WhatsApp still does not answer, one more message is enough to notice it.
        if (row.failureReason === WHATSAPP_NOT_ANSWERING) this.unanswered = UNANSWERED_LIMIT - 1;
        return patch && { ...patch, status: 'running', runId: this.id };
      });
      return taken ? campaign : null;
    });
  }

  /** The lock comes first. A page that opens in between would see a running campaign that nobody sends. */
  private async claiming(claim: () => Promise<DbCampaign | null>): Promise<DbCampaign | null> {
    this.release ??= await announceSending(this.campaignId);
    try {
      const campaign = await claim();
      this.claimed = campaign !== null;
      return campaign;
    } finally {
      if (!this.claimed) this.end();
    }
  }

  /** Starts to send. A campaign that was not claimed before has to be `running`, and is taken over. */
  async start(): Promise<DbCampaign> {
    this.release ??= await announceSending(this.campaignId);
    return this.changeOwn(row => {
      if (!csvRowsOf(row)) row.contactResults = fullResults(row) as any;
      return { runId: this.id, contactResults: row.contactResults, ...countResults(row) };
    }, { localOnly: true, taking: !this.claimed });
  }

  /** Call it when the run is over, however it ended. */
  end(): void {
    this.release?.();
    this.release = undefined;
  }

  /**
   * Sends one message. `request` prepares it and calls `take` directly before it hands it to WhatsApp. An error before
   * that is a failure, because nothing was sent. After that, only an answer of WhatsApp counts as a result.
   */
  async send(slot: ResultSlot, request: (take: () => Promise<void>) => Promise<SendAnswer>): Promise<SendOutcome> {
    let taken = false;
    let gone = false;
    const take = async () => {
      this.session?.assertCurrent();
      await this.changeOwn(row => {
        const entry = resultAt(row, slot);
        if (entry?.status !== 'pending') { gone = true; return null; }
        Object.assign(entry, { status: 'failed', error: SEND_UNCONFIRMED, sentAt: new Date() });
        return { contactResults: row.contactResults };
      }, { localOnly: true });
      if (gone) throw new RunEnded(null);
      if (this.session && !this.session.current()) {
        await this.record(slot, { status: 'pending', error: undefined, sentAt: undefined });
        this.session.assertCurrent();
      }
      taken = true;
    };

    let outcome: Omit<SendOutcome, 'campaign'>;
    try {
      const answer = await request(take);
      const { messageSendResult = '' } = answer;
      outcome = UNSURE_ANSWERS.includes(messageSendResult) ? { result: 'unknown' }
        : { result: messageSendResult === 'OK' ? 'success' : 'failed', answer };
    } catch (error) {
      if (gone) return { result: 'taken', campaign: await this.read() };
      if (error instanceof RunEnded) throw error;
      if (!taken) this.session?.assertCurrent();
      debugLogger.error('Failed to send a campaign message:', error);
      const answered = !taken || (error as { answered?: boolean })?.answered === true;
      outcome = answered ? { result: 'failed', answer: { messageSendResult: messageOf(error) } } : { result: 'unknown' };
    }

    const { result, answer } = outcome;
    // A message that was not handed over says nothing about WhatsApp.
    if (taken) this.unanswered = result === 'unknown' ? this.unanswered + 1 : 0;
    const campaign = await this.record(slot, result === 'unknown' ? {} : {
      status: result === 'success' ? 'success' : 'failed',
      error: result === 'success' ? undefined : answer?.messageSendResult || 'Message send result was not OK',
      sentAt: new Date(),
      messageId: answer?.id || undefined,
      ...(result === 'success' ? { ackStatus: ({ 2: 'delivered', 3: 'read' } as const)[answer?.ack as 2 | 3] ?? 'sent' } : {}),
    }, !taken);
    this.session?.assertCurrent();
    return { ...outcome, campaign };
  }

  /** WhatsApp does not answer any more, so the rest would also be used up without anybody knowing what arrived. */
  get isUnanswered(): boolean {
    return this.unanswered >= UNANSWERED_LIMIT;
  }

  /** If WhatsApp was already about to count as not answering, that stays the reason, so that the next run knows it too. */
  get offlineReason(): string {
    return this.unanswered >= UNANSWERED_LIMIT - 1 ? WHATSAPP_NOT_ANSWERING : DEVICE_OFFLINE;
  }

  /** Changes the state of the campaign, if it is still this run's. */
  async change(patch: Partial<DbCampaign>): Promise<DbCampaign> {
    this.session?.assertCurrent();
    const campaign = await this.changeOwn(row => ({ ...patch, contactResults: row.contactResults, ...countResults(row) }));
    this.unpublished = false;
    return campaign;
  }

  /** Sends the results since the last time to the cloud, also those of a run that has ended. */
  async publish(): Promise<void> {
    if (!this.unpublished || this.database !== getCurrentDatabase() || (this.session && !this.session.current())) return;
    this.unpublished = false;
    await campaignService.change(this.campaignId, row => ({
      contactResults: row.contactResults, ...countResults(row), updatedAt: new Date(),
    }));
  }

  /**
   * Writes the result of a message that this run has taken, to the database it was taken from. It does not matter who
   * is signed in now, or whether the campaign was paused or taken over meanwhile: the message was sent.
   */
  private async record(slot: ResultSlot, result: Partial<CampaignContactRecord>, untaken = false): Promise<DbCampaign> {
    const campaign = await campaignService.change(this.campaignId, row => {
      const entry = resultAt(row, slot);
      if (!entry || !(untaken ? row.runId === this.id && entry.status === 'pending' : isUnconfirmed(entry))) return null;
      Object.assign(entry, result);
      return { contactResults: row.contactResults, ...countResults(row) };
    }, { database: this.database, localOnly: true });
    if (!campaign) throw new RunEnded(null);
    this.unpublished = true;
    return campaign;
  }

  private async read(): Promise<DbCampaign> {
    const campaign = await campaignService.change(this.campaignId, () => null, { database: this.database, localOnly: true });
    if (!campaign) throw new RunEnded(null);
    return campaign;
  }

  private async changeOwn(change: CampaignChange, { localOnly = false, taking = false } = {}): Promise<DbCampaign> {
    let own = false;
    const campaign = await campaignService.change(this.campaignId, row => {
      own = row.status === 'running' && (taking || row.runId === this.id);
      return own ? change(row) : null;
    }, { database: this.database, localOnly });
    if (!own || !campaign) throw new RunEnded(campaign);
    return campaign;
  }
}
