import type { ChatRef } from '../../content/services/smartFollowUp'
import { WEEK, type Line } from '../../content/utils/smartFollowUp'
import { isDesktopPanelRuntime } from '../utils/desktopPanelBridge'
import { apiClient } from './apiClient'
import { authService } from './authService'
import { ensure, type Scope } from './smartFollowUp'

// The limits and the price of docs/COMMERCIAL_CONTRACT.md §4.3.
export const BATCH_SIZE = 10
export const BATCH_CREDITS = 2
const MESSAGES = 20
const MESSAGE_LENGTH = 500
const CHAT_LENGTH = 4000

export type AiChat = ChatRef & { lines: Line[] }
export type AiSuggestion = {
  kind: 'request' | 'appointment' | 'promise'
  action: string
  dueAt: number | null
  dateOnly: boolean
  source: Line
}
/** A text key without its `sf_` prefix, with the seconds to wait if there are any. */
export type AiNotice = { key: 'quota' | 'wait' | 'aiSignIn' | 'denied' | 'notCharged' | 'lost'; count?: number }
export type AiResult = {
  analysed: (ChatRef & { suggestions: AiSuggestion[] })[]
  missed: ChatRef[]
  notice: AiNotice | null
}
type Answer = { chats: { ref: string; status: string; suggestions: (Omit<AiSuggestion, 'source'> & { sourceRef: string })[] }[] }

/** `signIn` when only an account is missing. The desktop panel has no AI scan. */
export function aiAccess(): 'ready' | 'signIn' | 'none' {
  if (isDesktopPanelRuntime()) return 'none'
  return authService.isAuthenticated() ? 'ready' : 'signIn'
}

/** The newest texts and media types that fit the limits, oldest first. Empty when there is no text to send. */
export function textsToSend(lines: Line[], now = Date.now()): Line[] {
  const kept: Line[] = []
  let length = 0
  const recent = lines.filter(line => (line.text.trim() || line.media) && line.at >= now - WEEK && line.at <= now + 3600000)
  for (const line of recent.sort((a, b) => a.at - b.at).slice(-MESSAGES).reverse()) {
    const characters = Array.from(line.text.trim()).slice(0, MESSAGE_LENGTH)
    length += characters.length
    if (length > CHAT_LENGTH) break
    kept.unshift({ ...line, text: characters.join('') })
  }
  return kept.some(line => line.text) ? kept : []
}

export const batchCount = (chats: number) => Math.ceil(chats / BATCH_SIZE)

/** The current balance, or null when it cannot be read. */
export async function creditsLeft(): Promise<number | null> {
  try {
    const { data } = await apiClient.request<{ aiCreditsRemaining: number }>('/billing/subscription', {
      method: 'GET', skipWebSocket: true, suppressErrorToast: true, timeout: 15000,
    })
    return data && Number.isFinite(data.aiCreditsRemaining) ? data.aiCreditsRemaining : null
  } catch {
    return null
  }
}

async function analyzeBatch(chats: AiChat[], locale: string) {
  const { data } = await apiClient.request<Answer>('/user/ai/follow-up/analyze', {
    method: 'POST', skipWebSocket: true, suppressErrorToast: true, keepPaywallEvent: true, timeout: 58000,
    body: {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      locale: ['en', 'zh', 'es', 'pt'].includes(locale) ? locale : 'en',
      // Positions instead of names, numbers and message ids.
      chats: chats.map((chat, c) => ({
        ref: 'c' + (c + 1),
        messages: chat.lines.map((line, m) => ({ ref: 'm' + (m + 1), fromMe: line.mine, at: line.at,
          ...(line.media ? { media: line.media } : { text: line.text }) })),
      })),
    },
  })
  if (!Array.isArray(data?.chats)) throw new Error('No analysis in the answer')
  return chats.map((chat, c) => {
    const answer = data.chats.find(entry => entry.ref === 'c' + (c + 1))
    if (answer?.status !== 'ok') return null
    return answer.suggestions.flatMap(({ sourceRef, ...suggestion }) => {
      const source = chat.lines[Number(sourceRef.slice(1)) - 1]
      return source?.text ? [{ ...suggestion, source }] : []
    })
  })
}

/** What a refused or failed batch means, or null when its outcome is unknown. */
function refusal(error: any): { notice: AiNotice; stop: boolean } | null {
  if (error?.code === 'FOLLOW_UP_ANALYSIS_FAILED') return { notice: { key: 'notCharged' }, stop: false }
  if (error?.code === 'AI_QUOTA_EXCEEDED') return { notice: { key: 'quota' }, stop: true }
  switch (error?.status) {
    case 400: return { notice: { key: 'notCharged' }, stop: true }
    case 401: return { notice: { key: 'aiSignIn' }, stop: true }
    case 402: case 403: return { notice: { key: 'denied' }, stop: true }
    case 429: return { notice: { key: 'wait', count: error.data?.retryAfterSeconds ?? 60 }, stop: true }
  }
  return null
}

/**
 * Analyse the chats in batches, one after another. Each batch is sent once. Finished results stay
 * when a later batch is stopped, refused or lost.
 */
export async function analyzeChats(scope: Scope, chats: AiChat[], options: {
  locale: string
  balance: number | null
  onBatch: (batch: number, total: number) => void
  stopped: () => boolean
}): Promise<AiResult> {
  const result: AiResult = { analysed: [], missed: [], notice: null }
  let { balance } = options
  let stop = false
  const total = batchCount(chats.length)
  for (let batch = 0; batch < total; batch++) {
    const part = chats.slice(batch * BATCH_SIZE, (batch + 1) * BATCH_SIZE)
    const refs = part.map(({ chatId, name }) => ({ chatId, name }))
    if (stop || options.stopped()) {
      result.missed.push(...refs)
      continue
    }
    ensure(scope)
    options.onBatch(batch + 1, total)
    try {
      const answers = await analyzeBatch(part, options.locale)
      ensure(scope)
      if (balance !== null) balance -= BATCH_CREDITS
      answers.forEach((suggestions, i) => {
        if (suggestions) result.analysed.push({ ...refs[i], suggestions })
        else result.missed.push(refs[i])
      })
    } catch (error) {
      ensure(scope)
      result.missed.push(...refs)
      let outcome = refusal(error)
      if (!outcome) {
        // The server may have finished and charged the batch. Look at the balance instead of sending it again.
        const left = await creditsLeft()
        ensure(scope)
        const unchanged = left !== null && balance !== null && left > balance - BATCH_CREDITS
        outcome = { notice: { key: unchanged ? 'notCharged' : 'lost' }, stop: true }
      }
      result.notice = outcome.notice
      stop = outcome.stop
    }
  }
  return result
}
