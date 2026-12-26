import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILL_WAIT_MS } from '../../content/services/chatCompanion/replyDesk'
import { createReplyHost } from '../../content/services/chatCompanion/replyHost'
import { ApiProxyService } from '../../content/services/ApiProxyService'
import { setPanelCovered } from '../../content/services/panelCover'
import { MessageService } from '../../content/services/message/MessageService'
import { WAProService } from '../../content/services/WAProService'
import { createWAProProxy } from '../../content/utils/waProProxy'

const ANA = 'ana@c.us'
const message = (id: string, body: string, more = {}) => ({ id, body, chatId: ANA, fromMe: false, type: 'chat', ...more })

describe('what the suggested reply does in WhatsApp', () => {
  // The content script has no window.WPP. It asks this page through messages.
  const wa = Object.fromEntries(['getChatMessage', 'getMessageById', 'getActiveChatId', 'setInputText', 'sendMessage']
    .map(name => [name, vi.fn()])) as Record<string, any>
  const replyHost = createReplyHost(() => createWAProProxy())
  // As the page does it, with what WhatsApp itself is told.
  wa.fillEmptyInput = (...args: [string, string, number]) => {
    const service = WAProService.getInstance() as any
    const setInputText = vi.spyOn(service, 'setInputText').mockImplementation((...given) => wa.setInputText(...given))
    ;(window as any).WPP = { chat: { getActiveChat: () => ({ id: { _serialized: pageChat } }) } }
    try {
      return service.fillEmptyInput(...args)
    } finally {
      delete (window as any).WPP
      setInputText.mockRestore()
    }
  }
  const page = async ({ data }: MessageEvent) => {
    if (data?.type !== 'WA_PLUS_REQUEST') return
    const payload = await wa[data.payload.method](...data.payload.args)
      .then((result: unknown) => ({ result }), (error: Error) => ({ error: error.message }))
    window.postMessage({ type: 'WA_PLUS_RESPONSE', requestId: data.requestId, payload }, '*')
  }
  const signal = () => new AbortController().signal
  let editor: HTMLElement
  let pageChat = ANA
  let ask: any

  beforeEach(() => {
    expect((window as any).WPP).toBeUndefined()
    window.addEventListener('message', page)
    pageChat = ANA
    setPanelCovered(false)
    document.body.innerHTML = '<div id="main"><footer><div contenteditable="true" role="textbox" data-tab="10"></div></footer></div>'
    editor = document.querySelector('[contenteditable]')!
    wa.getChatMessage.mockReset().mockResolvedValue([message('1', 'Is it in stock?'), message('2', '', { type: 'image' })])
    wa.getMessageById.mockReset().mockResolvedValue(message('1', 'Is it in stock?'))
    wa.getActiveChatId.mockReset().mockResolvedValue(ANA)
    wa.setInputText.mockReset().mockImplementation(async (text: any) => { editor.textContent = text; return {} })
    wa.sendMessage.mockReset().mockResolvedValue({ messageSendResult: 'OK' })
    ask = vi.spyOn(ApiProxyService.getInstance() as any, 'sendToIframe')
      .mockResolvedValue({ payload: { success: true, data: { type: 'reply', replyContent: 'Yes, it is.' } } })
  })
  afterEach(() => {
    window.removeEventListener('message', page)
    setPanelCovered(false)
    vi.restoreAllMocks()
  })

  it('returns a text and changes nothing in the chat', async () => {
    expect(await replyHost.write(ANA, signal())).toEqual({ text: 'Yes, it is.', basis: '2' })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0][0]).toMatchObject({ type: 'AI_ASSISTANT_ANALYZE', payload: { mode: 'draft', chatId: ANA, messageText: 'Is it in stock?' } })
    expect(wa.setInputText).not.toHaveBeenCalled()
    expect(wa.sendMessage).not.toHaveBeenCalled()
  })

  it('returns no text when the panel was covered meanwhile', async () => {
    ask.mockImplementation(async () => {
      setPanelCovered(true)
      setPanelCovered(false)
      return { payload: { success: true, data: { type: 'reply', replyContent: 'x' } } }
    })
    expect(await replyHost.write(ANA, signal())).toEqual({ failure: 'aiDraftCancelled' })
  })

  it.each([
    [{ success: true, data: { type: 'workflow', workflowId: 'w' } }, 'aiDraftNoReply'],
    [{ success: false, accessPromptShown: true }, 'accessPromptShown'],
    [{ success: false, error: 'ANALYSIS_FAILED' }, 'aiAssistantDraftFailed'],
  ])('says why there is none: %j', async (payload, failure) => {
    ask.mockResolvedValue({ payload })
    expect(await replyHost.write(ANA, signal())).toEqual({ failure })
  })

  it('asks nobody for a chat without a text', async () => {
    wa.getChatMessage.mockResolvedValue([message('2', '', { type: 'image' })])
    expect(await replyHost.write(ANA, signal())).toEqual({ failure: 'aiDraftMissing' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('fills only the empty box of the open chat', async () => {
    editor.textContent = 'mine'
    expect(await replyHost.fill(ANA, 'text', signal())).toBe('aiDraftOccupied')
    expect(editor.textContent).toBe('mine')
    editor.textContent = ''
    wa.getActiveChatId.mockResolvedValue('ben@c.us')
    expect(await replyHost.fill(ANA, 'text', signal())).toBe('aiDraftCancelled')
    expect(wa.setInputText).not.toHaveBeenCalled()
    wa.getActiveChatId.mockResolvedValue(ANA)
    expect(await replyHost.fill(ANA, 'text', signal())).toBeUndefined()
    expect(editor.textContent).toBe('text')
    expect(wa.sendMessage).not.toHaveBeenCalled()
  })

  it('does not put a text into the box when nobody waits for it any more', async () => {
    const stop = new AbortController()
    wa.getActiveChatId.mockImplementationOnce(async () => {
      stop.abort()
      return ANA
    })
    expect(await replyHost.fill(ANA, 'text', stop.signal)).toBe('aiDraftCancelled')
    expect(wa.setInputText).not.toHaveBeenCalled()
  })

  it('says when it is not clear whether the text is in the box', async () => {
    // The person has pressed Enter before the last look.
    wa.getActiveChatId.mockResolvedValueOnce(ANA).mockImplementationOnce(async () => {
      editor.textContent = ''
      return ANA
    })
    expect(await replyHost.fill(ANA, 'text', signal())).toBe('unclear')
    editor.textContent = ''
    wa.setInputText.mockRejectedValueOnce(new Error('No answer'))
    expect(await replyHost.fill(ANA, 'text', signal())).toBe('unclear')
    wa.setInputText.mockResolvedValueOnce(false)
    expect(await replyHost.fill(ANA, 'text', signal())).toBe('aiDraftNotApplied')
  })

  it('looks once more in the page, in the moment before it writes', async () => {
    const { fillEmptyInput } = wa
    const meanwhile = (change: () => void) => {
      wa.fillEmptyInput = async (...args: any[]) => {
        change()
        return fillEmptyInput(...args)
      }
    }
    try {
      meanwhile(() => { editor.textContent = 'typed' })
      expect(await replyHost.fill(ANA, 'text', signal())).toBe('aiDraftOccupied')
      expect(editor.textContent).toBe('typed')
      editor.textContent = ''
      meanwhile(() => { pageChat = 'ben@c.us' })
      expect(await replyHost.fill(ANA, 'text', signal())).toBe('aiDraftNotApplied')
      pageChat = ANA
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now')
      meanwhile(() => { clock.mockReturnValue(now + 60_000) })
      expect(await replyHost.fill(ANA, 'text', signal())).toBe('aiDraftNotApplied')
      expect(wa.setInputText).not.toHaveBeenCalled()
      clock.mockRestore()
      // The companion waits this long, so later nothing may arrive.
      const [before, until] = [Date.now(), vi.fn()]
      wa.fillEmptyInput = async (...args: any[]) => {
        until(args[2])
        return false
      }
      await replyHost.fill(ANA, 'text', signal())
      expect(until.mock.calls[0][0] - before).toBeGreaterThanOrEqual(FILL_WAIT_MS)
      expect(until.mock.calls[0][0] - Date.now()).toBeLessThanOrEqual(FILL_WAIT_MS)
      // Without the ID, WhatsApp writes at once.
      meanwhile(() => undefined)
      expect(await replyHost.fill(ANA, 'text', signal())).toBeUndefined()
      expect(wa.setInputText.mock.calls).toEqual([['text']])
    } finally {
      wa.fillEmptyInput = fillEmptyInput
    }
  })

  it('counts a message as sent only when WhatsApp says so', async () => {
    expect(await replyHost.send(ANA, 'text')).toBe(true)
    expect(wa.sendMessage.mock.calls).toEqual([[ANA, 'text']])
    wa.sendMessage.mockResolvedValue({ outcome: 'failed', messageSendResult: 'Invalid recipient' })
    expect(await replyHost.send(ANA, 'text')).toBe('failed')
    for (const messageSendResult of ['Message send no result', 'ERROR_NETWORK', undefined]) {
      wa.sendMessage.mockResolvedValue({ messageSendResult })
      expect(await replyHost.send(ANA, 'text')).toBe(false)
    }
  })

  it('knows the last message and the business details', async () => {
    expect(await replyHost.lastMessage(ANA)).toEqual({ id: '2', mine: false })
    // Without the quoted message, which can take long.
    expect(wa.getChatMessage).toHaveBeenLastCalledWith(ANA, { count: 1 }, false)
    ask.mockResolvedValue({ payload: { success: true, data: { role: 'Shop', workContent: ' ' } } })
    expect(await replyHost.hasBotInfo()).toBe(false)
    ask.mockResolvedValue({ payload: { success: false } })
    await expect(replyHost.hasBotInfo()).rejects.toThrow()
  })

  it('leaves what answers the customers by itself as it is', async () => {
    const messages = MessageService.getInstance() as any
    const own = messages.WAPro
    const direct = vi.spyOn(WAProService.getInstance() as any, 'getChatMessage')
    await replyHost.write(ANA, signal())
    await replyHost.fill(ANA, 'text', signal())
    await replyHost.send(ANA, 'text')
    expect(messages.WAPro).toBe(own)
    expect(direct).not.toHaveBeenCalled()
  })

  it('takes only the messages of this chat', async () => {
    wa.getChatMessage.mockResolvedValue([message('0', 'Secret', { chatId: 'ben@c.us' }), message('00', 'Hello'), message('1', 'Is it in stock?')])
    await replyHost.write(ANA, signal())
    const { contextMessages } = ask.mock.calls[0][0].payload
    expect(contextMessages.map((item: any) => item.body)).toEqual(['Hello'])
  })

  it('writes one at a time for a chat, and again when the panel has started again', async () => {
    ask.mockReturnValueOnce(new Promise(() => undefined))
    const first = new AbortController()
    void replyHost.write(ANA, first.signal)
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
    expect(await replyHost.write(ANA, signal())).toEqual({ failure: 'aiDraftBusy' })
    expect(ask).toHaveBeenCalledTimes(1)
    first.abort()
    expect(await replyHost.write(ANA, signal())).toMatchObject({ text: 'Yes, it is.' })
  })

  it('uses no credits when it was stopped before AI is asked', async () => {
    const stop = new AbortController()
    wa.getChatMessage.mockImplementation(async () => {
      stop.abort()
      return [message('1', 'Is it in stock?')]
    })
    expect(await replyHost.write(ANA, stop.signal)).toEqual({ failure: 'aiDraftCancelled' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('does not take the place of a newer request when an older one ends', async () => {
    const answers: Array<(value: any) => void> = []
    ask.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
    const first = new AbortController()
    const older = replyHost.write(ANA, first.signal)
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    first.abort()
    const newer = replyHost.write(ANA, signal())
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[0]({ payload: { success: true, data: { type: 'reply', replyContent: 'old' } } })
    expect(await older).toEqual({ failure: 'aiDraftCancelled' })
    expect(await replyHost.write(ANA, signal())).toEqual({ failure: 'aiDraftBusy' })
    answers[1]({ payload: { success: true, data: { type: 'reply', replyContent: 'new' } } })
    expect(await newer).toMatchObject({ text: 'new' })
  })
})
