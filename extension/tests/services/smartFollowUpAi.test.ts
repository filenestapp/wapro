import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { analyzeChats, aiAccess, textsToSend, type AiChat } from '../../src/services/smartFollowUpAi'
import { account, saveSuggestion } from '../../src/services/smartFollowUp'
import { apiClient } from '../../src/services/apiClient'
import { todoService } from '../../src/services/todoService'
import whatsapp from '../../src/services/whatsapp'

const env = vi.hoisted(() => ({ generation: 1, create: true, signedIn: true, desktop: false, read: { status: 'clear' } as any }))
vi.mock('../../src/utils/database', () => ({ getCurrentDatabase: () => env }))
vi.mock('../../src/services/accountDatabase', () => ({ isDatabaseOf: () => true }))
vi.mock('../../src/services/apiClient', () => ({ apiClient: { request: vi.fn() } }))
vi.mock('../../src/services/whatsapp', () => ({ default: {
  getConnectionInfo: () => ({ ready: true, user: { id: '1@c.us' } }), sendToContent: vi.fn(),
} }))
vi.mock('../../src/services/authService', () => ({ authService: {
  isAuthenticated: () => env.signedIn, getSessionGeneration: () => env.generation,
  getState: () => ({ userId: 7, userAuth: { tenant: { id: 12 } }, lastPermissions: { operations: { 'todolist:create': env.create } } }),
} }))
vi.mock('../../src/services/todoService', () => ({ todoService: { list: vi.fn(), create: vi.fn() } }))
vi.mock('../../src/utils/desktopPanelBridge', () => ({ isDesktopPanelRuntime: () => env.desktop }))

const NOW = new Date(2026, 2, 11, 15).getTime()
const line = (id: string, text = 'text ' + id, at = NOW - 1000, mine = false) => ({ id, text, at, mine })
const chats = (n: number): AiChat[] => Array.from({ length: n }, (_, i) => ({
  chatId: 100 + i + '@c.us', name: 'Customer ' + i, lines: [line('id-' + i + '-a'), line('id-' + i + '-b')],
}))
const suggestion = (sourceRef: string) => ({ kind: 'request', action: 'Send price', dueAt: null, dateOnly: false, sourceRef })
const analyze = vi.fn()
const balance = vi.fn()
const run = (n: number, options = {}) => analyzeChats(account(), chats(n), {
  locale: 'zh', balance: 50, onBatch: () => {}, stopped: () => false, ...options,
})
const ok = (body: any) => ({ code: 0, data: { creditsCharged: 2, chats: body.chats.map((c: any) => ({ ref: c.ref, status: 'ok', suggestions: [] })) } })

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(env, { generation: 1, create: true, signedIn: true, desktop: false, read: { status: 'clear' } })
  vi.mocked(apiClient.request).mockImplementation(async (path: string, options: any) =>
    path === '/billing/subscription' ? { code: 0, data: { aiCreditsRemaining: await balance() } } : analyze(options.body))
  analyze.mockImplementation(async body => ok(body))
  balance.mockResolvedValue(50)
  vi.mocked(todoService.list).mockResolvedValue([])
  vi.mocked(todoService.create).mockResolvedValue({ id: 'new' } as any)
  vi.mocked(whatsapp.sendToContent).mockImplementation(((_: string, __: any, requestId: string) => {
    const source = env.desktop ? window : window.parent
    window.dispatchEvent(new MessageEvent('message', { source, origin: env.desktop ? window.location.origin : 'https://web.whatsapp.com',
      data: { type: 'SMART_FOLLOW_UP_RESULT', requestId, payload: env.read } }))
  }) as any)
})
afterEach(() => vi.useRealTimers())

describe('texts for the AI analysis', () => {
  it('keeps the newest texts that fit, oldest first', () => {
    const lines = Array.from({ length: 12 }, (_, i) => line('m' + i, String(i % 10).repeat(600), NOW - 1000 * (12 - i)))
    const kept = textsToSend(lines, NOW)
    expect(kept.map(l => l.id)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11'])
    expect(kept.every(l => l.text.length === 500)).toBe(true)
  })
  it('counts characters, not code units, and never splits one', () => {
    const [kept] = textsToSend([line('a', '😀'.repeat(501))], NOW)
    expect(kept.text).toBe('😀'.repeat(500))
  })
  it('keeps media types between texts, and sends nothing without a text', () => {
    const photo = { ...line('p', ''), media: 'image' as const }
    expect(textsToSend([line('a'), photo], NOW).map(l => l.id)).toEqual(['a', 'p'])
    expect(textsToSend([photo], NOW)).toEqual([])
    expect(textsToSend([line('a'), ...Array.from({ length: 20 }, () => photo)], NOW)).toEqual([])
  })
  it('leaves out blank, old and future messages and sends at most twenty', () => {
    const day = 86400000
    expect(textsToSend([line('old', 'x', NOW - 7 * day - 1), line('blank', '  '), line('future', 'x', NOW + 3600001)], NOW)).toEqual([])
    expect(textsToSend([line('edge', 'x', NOW - 7 * day), line('ahead', 'x', NOW + 3600000)], NOW)).toHaveLength(2)
    expect(textsToSend(Array.from({ length: 25 }, (_, i) => line('m' + i)), NOW)).toHaveLength(20)
  })
})

describe('AI analysis in batches', () => {
  it('sends neutral references and maps the answer to the cited message', async () => {
    analyze.mockImplementation(async () => ({ code: 0, data: { chats: [
      { ref: 'c2', status: 'ok', suggestions: [suggestion('m2'), suggestion('m9')] },
      { ref: 'c1', status: 'failed', suggestions: [] },
    ] } }))
    const result = await run(2)
    const [path, options] = vi.mocked(apiClient.request).mock.calls[0] as any
    expect(path).toBe('/user/ai/follow-up/analyze')
    expect(options).toMatchObject({ method: 'POST', skipWebSocket: true, suppressErrorToast: true, timeout: 58000 })
    expect(options.body.locale).toBe('zh')
    expect(options.body.chats[1]).toEqual({ ref: 'c2', messages: [
      { ref: 'm1', fromMe: false, at: NOW - 1000, text: 'text id-1-a' }, { ref: 'm2', fromMe: false, at: NOW - 1000, text: 'text id-1-b' }] })
    expect(JSON.stringify(options.body)).not.toMatch(/@c\.us|Customer/)
    expect(result.analysed).toEqual([{ chatId: '101@c.us', name: 'Customer 1', suggestions: [
      { kind: 'request', action: 'Send price', dueAt: null, dateOnly: false, source: line('id-1-b') }] }])
    expect(result.missed).toEqual([{ chatId: '100@c.us', name: 'Customer 0' }])
    expect(result.notice).toBeNull()
  })
  it('sends only the type of a media message and never cites one', async () => {
    const list = chats(1)
    list[0].lines.push({ ...line('photo', ''), mine: true, media: 'image' })
    analyze.mockImplementation(async () => ({ code: 0, data: { chats: [
      { ref: 'c1', status: 'ok', suggestions: [suggestion('m3'), suggestion('m1')] }] } }))
    const result = await analyzeChats(account(), list, { locale: 'zh', balance: 50, onBatch: () => {}, stopped: () => false })
    const [, options] = vi.mocked(apiClient.request).mock.calls[0] as any
    expect(options.body.chats[0].messages[2]).toEqual({ ref: 'm3', fromMe: true, at: NOW - 1000, media: 'image' })
    expect(result.analysed[0].suggestions.map(s => s.source.id)).toEqual(['id-0-a'])
  })
  it('splits into batches of ten, one after another', async () => {
    let running = 0
    analyze.mockImplementation(async body => {
      expect(++running).toBe(1)
      await new Promise(resolve => setTimeout(resolve, 5))
      running--
      return ok(body)
    })
    const steps: number[][] = []
    const result = await run(23, { onBatch: (i: number, n: number) => steps.push([i, n]) })
    expect(analyze.mock.calls.map(([body]) => body.chats.length)).toEqual([10, 10, 3])
    expect(steps).toEqual([[1, 3], [2, 3], [3, 3]])
    expect(result.analysed).toHaveLength(23)
  })
  it('stops before the next batch and keeps the one on its way', async () => {
    let stop = false
    analyze.mockImplementation(async body => { stop = true; return ok(body) })
    const result = await run(25, { stopped: () => stop })
    expect(analyze).toHaveBeenCalledTimes(1)
    expect(result.analysed).toHaveLength(10)
    expect(result.missed).toHaveLength(15)
  })
  it.each([
    [{ status: 429, code: 'AI_QUOTA_EXCEEDED' }, { key: 'quota' }],
    [{ status: 429, code: 429, data: { retryAfterSeconds: 42 } }, { key: 'wait', count: 42 }],
    [{ status: 401, code: 'SIGN_IN_REQUIRED' }, { key: 'aiSignIn' }],
    [{ status: 402, code: 'UPGRADE_REQUIRED' }, { key: 'denied' }],
    [{ status: 403, code: 'EMAIL_VERIFICATION_REQUIRED' }, { key: 'denied' }],
    [{ status: 400, code: 400 }, { key: 'notCharged' }],
  ])('keeps finished results and stops after %j', async (error, notice) => {
    analyze.mockImplementationOnce(async body => ok(body)).mockRejectedValue(error)
    const result = await run(30)
    expect(analyze).toHaveBeenCalledTimes(2)
    expect(result.analysed).toHaveLength(10)
    expect(result.missed).toHaveLength(20)
    expect(result.notice).toEqual(notice)
    expect(balance).not.toHaveBeenCalled()
  })
  it('goes on after a batch that the server reports as failed', async () => {
    analyze.mockRejectedValueOnce({ status: 502, code: 'FOLLOW_UP_ANALYSIS_FAILED' })
    const result = await run(20)
    expect(result.analysed).toHaveLength(10)
    expect(result.missed).toHaveLength(10)
    expect(result.notice).toEqual({ key: 'notCharged' })
  })
  it.each([
    ['nothing charged', 48, 'notCharged'],
    ['charged', 46, 'lost'],
    ['balance unreadable', null, 'lost'],
  ])('never sends a batch again after an unknown outcome: %s', async (_, left, key) => {
    for (const error of [{ status: 0, code: -2 }, new TypeError('Failed to fetch'), { status: 500, code: -1 }, { status: 502, code: 502 }]) {
      analyze.mockReset().mockImplementationOnce(async body => ok(body)).mockRejectedValue(error)
      balance.mockResolvedValue(left)
      const result = await run(30)
      expect(analyze).toHaveBeenCalledTimes(2)
      expect(result.analysed).toHaveLength(10)
      expect(result.notice).toEqual({ key })
    }
  })
  it('says that credits may be gone when an answer cannot be used', async () => {
    analyze.mockResolvedValue({ code: 0, data: {} })
    balance.mockResolvedValue(48)
    expect((await run(1)).notice).toEqual({ key: 'lost' })
  })
  it('discards the results after an account change', async () => {
    analyze.mockImplementation(async body => { env.generation++; return ok(body) })
    await expect(run(20)).rejects.toThrow('account')
    expect(analyze).toHaveBeenCalledTimes(1)
  })
  it('is offered in the browser panel to a signed-in account only', () => {
    expect(aiAccess()).toBe('ready')
    env.signedIn = false
    expect(aiAccess()).toBe('signIn')
    env.desktop = true
    expect(aiAccess()).toBe('none')
  })
})

describe('saving a suggestion', () => {
  const due = new Date(NOW)
  const save = () => saveSuggestion(account(), '100@c.us', 'id-a', ' Send price ', due)
  it.each(['clear', 'pause', 'found'])('saves one normal to-do when the chat reads as %s', async status => {
    env.read = { status }
    await expect(save()).resolves.toBe('new')
    expect(todoService.create).toHaveBeenCalledWith({
      title: 'Send price', dueDate: due, messageId: 'id-a', contactIds: ['100@c.us'], completed: false, autoExecute: false })
  })
  it.each(['blocked', 'unavailable'])('refuses when the chat reads as %s', async status => {
    env.read = { status }
    await expect(save()).rejects.toThrow(status)
    expect(todoService.create).not.toHaveBeenCalled()
  })
  it('refuses a duplicate, a second click, a missing permission and another account', async () => {
    const first = save()
    await expect(save()).rejects.toThrow('busy')
    await first
    vi.mocked(todoService.list).mockResolvedValue([{ id: 'new', messageId: 'id-a', contactIds: ['100@c.us'], completed: true } as any])
    await expect(save()).rejects.toThrow('duplicate')
    vi.mocked(todoService.list).mockResolvedValue([{ id: 'x', messageId: 'id-a', contactIds: ['999@c.us'] } as any])
    env.create = false
    await expect(save()).rejects.toThrow('denied')
    const scope = account()
    env.generation++
    await expect(saveSuggestion(scope, '100@c.us', 'id-a', 'x', due)).rejects.toThrow('account')
    expect(todoService.create).toHaveBeenCalledTimes(1)
  })
})
