import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_WAIT_MS, FILL_WAIT_MS, ReplyDesk, SEND_WAIT_MS, type LastMessage } from '../../content/services/chatCompanion/replyDesk'

const ANA = 'ana@c.us'
const BEN = 'ben@c.us'

describe('suggested replies', () => {
  let open: string
  let last: Record<string, LastMessage | undefined>
  let desk: ReplyDesk
  const host = { hasBotInfo: vi.fn(), write: vi.fn(), fill: vi.fn(), send: vi.fn(), isOpen: vi.fn(), lastMessage: vi.fn(), onChange: vi.fn() }
  const settle = () => vi.advanceTimersByTimeAsync(0)
  const later = <T>() => {
    let done!: (value: T) => void
    const promise = new Promise<T>(resolve => { done = resolve })
    return { promise, done }
  }

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetAllMocks()
    open = ANA
    last = { [ANA]: { id: 'a1', mine: false }, [BEN]: { id: 'b1', mine: false } }
    host.hasBotInfo.mockResolvedValue(true)
    host.write.mockImplementation(async (id: string) => ({ text: `for ${id}`, basis: last[id]!.id }))
    host.send.mockResolvedValue(true)
    host.fill.mockResolvedValue(undefined)
    host.isOpen.mockImplementation(async (id: string) => id === open)
    host.lastMessage.mockImplementation(async (id: string) => last[id])
    desk = new ReplyDesk(host)
  })
  afterEach(() => vi.useRealTimers())

  it('writes only when asked and sends only when asked', async () => {
    await desk.onNewMessage(ANA)
    expect(host.write).not.toHaveBeenCalled()
    await desk.write(ANA)
    await desk.onNewMessage(ANA)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(host.write).toHaveBeenCalledTimes(1)
    expect(host.send).not.toHaveBeenCalled()
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', text: `for ${ANA}`, newer: false })
  })

  it('pays once for two clicks', async () => {
    await Promise.all([desk.write(ANA), desk.write(ANA)])
    expect(host.write).toHaveBeenCalledTimes(1)
  })

  it('sends the changed text once, however often it is clicked', async () => {
    await desk.write(ANA)
    desk.edit(ANA, ' changed ')
    await Promise.all([desk.send(ANA), desk.send(ANA), desk.send(ANA)])
    await desk.send(ANA)
    expect(host.send.mock.calls).toEqual([[ANA, 'changed']])
    expect(desk.get(ANA)).toMatchObject({ step: 'sent', text: 'changed' })
  })

  it('keeps an answer for the chat it was asked for when the chat changes meanwhile', async () => {
    const answer = later<any>()
    host.write.mockReturnValueOnce(answer.promise)
    const writing = desk.write(ANA)
    await settle()
    open = BEN
    answer.done({ text: 'for Ana', basis: 'a1' })
    await writing
    expect(desk.get(BEN).step).toBe('idle')
    expect(desk.get(ANA).text).toBe('for Ana')
    await desk.send(BEN)
    await desk.send(ANA)
    expect(host.send).not.toHaveBeenCalled()
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', text: 'for Ana', notice: 'companionReplyOtherChat' })
  })

  it('sends to the chat it was written for when the chat changes at the last moment', async () => {
    await desk.write(ANA)
    host.isOpen.mockImplementationOnce(async () => {
      open = BEN
      return true
    })
    await desk.send(ANA)
    expect(host.send.mock.calls).toEqual([[ANA, `for ${ANA}`]])
    expect(desk.get(BEN).step).toBe('idle')
  })

  it('asks again when something new was written, and again for something newer', async () => {
    await desk.write(ANA)
    last[ANA] = { id: 'a2', mine: false }
    await desk.send(ANA)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', newer: true })
    last[ANA] = { id: 'a3', mine: false }
    await desk.send(ANA)
    expect(host.send).not.toHaveBeenCalled()
    await desk.send(ANA)
    expect(host.send).toHaveBeenCalledTimes(1)
  })

  it('says at once that something new was written', async () => {
    await desk.write(ANA)
    last[ANA] = { id: 'a2', mine: false }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', newer: true, text: `for ${ANA}` })
  })

  it('notices what was written while the answer was made', async () => {
    host.write.mockResolvedValue({ text: 'old', basis: 'a0' })
    await desk.write(ANA)
    expect(desk.get(ANA).newer).toBe(true)
  })

  it.each([
    ['cannot be read', () => host.lastMessage.mockRejectedValue(new Error('x'))],
    ['says nothing', () => host.lastMessage.mockResolvedValue(undefined)],
  ])('sends nothing when the chat %s', async (_name, prepare) => {
    await desk.write(ANA)
    prepare()
    await desk.send(ANA)
    expect(host.send).not.toHaveBeenCalled()
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', notice: 'companionReplyUnchecked' })
  })

  it.each([
    ['says no', () => host.send.mockResolvedValue(false)],
    ['fails', () => host.send.mockRejectedValue(new Error('x'))],
  ])('never sends again when WhatsApp %s', async (_name, prepare) => {
    await desk.write(ANA)
    prepare()
    await desk.send(ANA)
    expect(desk.get(ANA).step).toBe('unsure')
    await desk.send(ANA)
    expect(host.send).toHaveBeenCalledTimes(1)
  })

  it('shows a definite refusal without sending it again', async () => {
    await desk.write(ANA)
    host.send.mockResolvedValue('failed')
    await desk.send(ANA)
    expect(desk.get(ANA).step).toBe('failed')
    await desk.send(ANA)
    expect(host.send).toHaveBeenCalledOnce()
  })

  it('is not sure when WhatsApp takes long, and says when it was sent after all', async () => {
    const answer = later<boolean>()
    host.send.mockReturnValue(answer.promise)
    await desk.write(ANA)
    const sending = desk.send(ANA)
    await vi.advanceTimersByTimeAsync(SEND_WAIT_MS)
    await sending
    expect(desk.get(ANA).step).toBe('unsure')
    await desk.send(ANA)
    answer.done(true)
    await settle()
    expect(desk.get(ANA).step).toBe('sent')
    expect(host.send).toHaveBeenCalledTimes(1)
  })

  it('forgets everything and stops before sending when the account is covered', async () => {
    await desk.write(ANA)
    const check = later<LastMessage>()
    host.lastMessage.mockReturnValueOnce(check.promise)
    const sending = desk.send(ANA)
    const writing = desk.write(BEN)
    desk.forgetAll()
    check.done({ id: 'a1', mine: false })
    await Promise.all([sending, writing])
    expect(host.send).not.toHaveBeenCalled()
    expect(desk.get(ANA).step).toBe('idle')
    expect(desk.get(BEN).step).toBe('idle')
  })

  it('asks for the business details before it uses credits', async () => {
    host.hasBotInfo.mockResolvedValueOnce(false)
    await desk.write(ANA)
    expect(desk.get(ANA).step).toBe('setup')
    expect(host.write).not.toHaveBeenCalled()
    await desk.write(ANA)
    expect(desk.get(ANA).step).toBe('ready')
  })

  it('keeps the text before when no new one comes', async () => {
    await desk.write(ANA)
    desk.edit(ANA, 'mine')
    host.write.mockResolvedValueOnce({ failure: 'aiDraftNoReply' })
    await desk.write(ANA)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', text: 'mine', notice: 'aiDraftNoReply' })
    host.write.mockResolvedValueOnce({ failure: 'accessPromptShown' })
    await desk.write(BEN)
    expect(desk.get(BEN)).toMatchObject({ step: 'idle', notice: '' })
  })

  it('says why a text was not filled in', async () => {
    await desk.write(ANA)
    host.fill.mockResolvedValueOnce('aiDraftOccupied')
    expect(await desk.fill(ANA)).toBe(false)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', notice: 'companionFillOccupied' })
    host.fill.mockResolvedValueOnce(undefined)
    expect(await desk.fill(ANA)).toBe(true)
    expect(desk.get(ANA).notice).toBe('')
    expect(host.send).not.toHaveBeenCalled()
  })

  it('starts over when the customer answers', async () => {
    await desk.write(ANA)
    await desk.send(ANA)
    last[ANA] = { id: 'own', mine: true }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA).step).toBe('sent')
    last[ANA] = { id: 'a9', mine: false }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA).step).toBe('idle')
  })

  it('notices a message that comes while it checks the chat', async () => {
    await desk.write(ANA)
    const open = later<boolean>()
    host.isOpen.mockReturnValueOnce(open.promise)
    const sending = desk.send(ANA)
    await settle()
    last[ANA] = { id: 'a2', mine: false }
    await desk.onNewMessage(ANA)
    open.done(true)
    await sending
    expect(host.send).not.toHaveBeenCalled()
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', newer: true, basis: 'a2', text: `for ${ANA}` })
  })

  it('sends when the message that came meanwhile is in another chat', async () => {
    await desk.write(ANA)
    const open = later<boolean>()
    host.isOpen.mockReturnValueOnce(open.promise)
    const sending = desk.send(ANA)
    await settle()
    await desk.onNewMessage(ANA)
    open.done(true)
    await sending
    expect(host.lastMessage).toHaveBeenCalledTimes(3)
    expect(host.send).toHaveBeenCalledTimes(1)
  })

  it('does not wait long for the check, and a late answer sends nothing', async () => {
    await desk.write(ANA)
    const check = later<LastMessage>()
    host.lastMessage.mockReturnValueOnce(check.promise)
    const sending = desk.send(ANA)
    await vi.advanceTimersByTimeAsync(CHECK_WAIT_MS)
    await sending
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', notice: 'companionReplyUnchecked' })
    check.done({ id: 'a1', mine: false })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(host.send).not.toHaveBeenCalled()
  })

  it('does not send what was put into the message box, and starts over when the person sends it', async () => {
    await desk.write(ANA)
    await desk.fill(ANA)
    await desk.send(ANA)
    expect(host.send).not.toHaveBeenCalled()
    last[ANA] = { id: 'a2', mine: false }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', newer: true, filled: true })
    last[ANA] = { id: 'own', mine: true }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA).step).toBe('idle')
  })

  it('can still send when the text did not get into the message box', async () => {
    await desk.write(ANA)
    host.fill.mockResolvedValueOnce('aiDraftOccupied')
    await desk.fill(ANA)
    await desk.send(ANA)
    expect(host.send).toHaveBeenCalledTimes(1)
  })

  it('keeps the changed text when the business details are gone', async () => {
    await desk.write(ANA)
    desk.edit(ANA, 'mine')
    host.hasBotInfo.mockResolvedValueOnce(false)
    await desk.write(ANA)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', text: 'mine', notice: 'companionReplySetup' })
  })

  it.each([
    ['comes', (answer: any) => answer.done({ text: 'old', basis: 'a1' })],
    ['fails', (answer: any) => answer.done(Promise.reject(new Error('x')))],
  ])('shows nothing from before when the answer %s after everything was forgotten', async (_name, finish) => {
    const answer = later<any>()
    host.write.mockReturnValueOnce(answer.promise)
    const writing = desk.write(ANA)
    await settle()
    desk.forgetAll()
    host.onChange.mockClear()
    finish(answer)
    await writing
    expect(desk.get(ANA)).toMatchObject({ step: 'idle', text: '', notice: '' })
    expect(host.onChange).not.toHaveBeenCalled()
  })

  it('asks for no text when everything was forgotten before it began', async () => {
    const ready = later<boolean>()
    host.hasBotInfo.mockReturnValueOnce(ready.promise)
    const writing = desk.write(ANA)
    desk.forgetAll()
    ready.done(true)
    await writing
    expect(host.write).not.toHaveBeenCalled()
    expect(desk.get(ANA).step).toBe('idle')
  })

  it('goes on when the panel has started again', async () => {
    await desk.write(ANA)
    desk.edit(ANA, 'mine')
    host.write.mockReturnValueOnce(new Promise(() => undefined))
    const again = desk.write(ANA)
    await settle()
    host.hasBotInfo.mockReturnValueOnce(new Promise(() => undefined))
    const other = desk.write(BEN)
    desk.stopWriting()
    await Promise.all([again, other])
    expect(host.write.mock.calls[1][1].aborted).toBe(true)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', text: 'mine', notice: 'companionReplyFailed' })
    expect(desk.get(BEN)).toMatchObject({ step: 'idle', notice: 'companionReplyFailed' })
    await desk.write(BEN)
    expect(host.write.mock.lastCall![1].aborted).toBe(false)
    expect(desk.get(BEN).step).toBe('ready')
  })

  it.each([
    ['the text', () => { const answer = later<any>(); host.write.mockReturnValueOnce(answer.promise); return () => answer.done({ text: 'old', basis: 'a1' }) }],
    ['the business details', () => { const answer = later<any>(); host.hasBotInfo.mockReturnValueOnce(answer.promise); return () => answer.done(true) }],
  ])('shows nothing from before when %s came right before everything was forgotten', async (_name, prepare) => {
    const answer = prepare()
    const writing = desk.write(ANA)
    await settle()
    answer()
    desk.forgetAll()
    host.onChange.mockClear()
    const asked = host.write.mock.calls.length
    await writing
    expect(host.write).toHaveBeenCalledTimes(asked)
    expect(host.onChange).not.toHaveBeenCalled()
    expect(desk.get(ANA)).toMatchObject({ step: 'idle', text: '' })
  })

  it.each([
    ['fill', () => host.fill, 'aiDraftOccupied'],
    ['send', () => host.send, true],
  ] as const)('shows nothing from before when everything is forgotten during "%s"', async (name, mock, value) => {
    await desk.write(ANA)
    const answer = later<any>()
    mock().mockReturnValueOnce(answer.promise)
    const working = desk[name](ANA)
    await settle()
    desk.forgetAll()
    answer.done(value)
    await working
    expect(desk.get(ANA)).toMatchObject({ step: 'idle', text: '', notice: '' })
  })

  it('takes a look at the chat for nothing when everything is forgotten or sent meanwhile', async () => {
    for (const change of [() => desk.forgetAll(), () => desk.send(ANA)]) {
      await desk.write(ANA)
      const look = later<LastMessage>()
      host.lastMessage.mockReturnValueOnce(look.promise)
      const looking = desk.onNewMessage(ANA)
      await change()
      const before = desk.get(ANA)
      look.done({ id: 'a2', mine: false })
      await looking
      expect(desk.get(ANA)).toBe(before)
    }
  })

  it('writes nothing while it sends', async () => {
    await desk.write(ANA)
    host.send.mockReturnValueOnce(new Promise(() => undefined))
    void desk.send(ANA)
    await settle()
    await desk.write(ANA)
    expect(host.write).toHaveBeenCalledTimes(1)
    expect(desk.get(ANA).step).toBe('sending')
  })

  it.each([
    ['is not one', false, false],
    ['comes after a new text', true, true],
  ])('does not say "sent" when a late answer %s', async (_name, confirmed, again) => {
    const answer = later<boolean>()
    host.send.mockReturnValueOnce(answer.promise)
    await desk.write(ANA)
    const sending = desk.send(ANA)
    await vi.advanceTimersByTimeAsync(SEND_WAIT_MS)
    await sending
    if (again) {
      host.write.mockResolvedValueOnce({ text: 'other', basis: 'a1' })
      await desk.write(ANA)
      host.send.mockResolvedValueOnce(false)
      await desk.send(ANA)
    }
    answer.done(confirmed)
    await settle()
    expect(desk.get(ANA)).toMatchObject({ step: 'unsure', text: again ? 'other' : `for ${ANA}` })
  })

  it.each([
    ['filling in', () => host.fill, () => desk.fill(ANA), undefined],
    ['a look at the chat', () => host.lastMessage, () => desk.onNewMessage(ANA), { id: 'old', mine: false }],
  ] as const)('does not mix %s from before with a text that was written after everything was forgotten', async (_name, mock, start, value) => {
    await desk.write(ANA)
    const answer = later<any>()
    mock().mockReturnValueOnce(answer.promise)
    const working = start()
    desk.forgetAll()
    await desk.write(ANA)
    const now = desk.get(ANA)
    answer.done(value)
    await working
    expect(desk.get(ANA)).toBe(now)
    expect(now).toMatchObject({ step: 'ready', filled: false, newer: false })
  })

  it('stops the request when everything is forgotten', async () => {
    host.write.mockReturnValueOnce(new Promise(() => undefined))
    const writing = desk.write(ANA)
    await settle()
    desk.forgetAll()
    await writing
    expect(host.write.mock.calls[0][1].aborted).toBe(true)
  })

  it.each([undefined, 'aiDraftOccupied'])('neither sends nor writes while it fills in (%s)', async problem => {
    await desk.write(ANA)
    const answer = later<any>()
    host.fill.mockReturnValueOnce(answer.promise)
    const filling = desk.fill(ANA)
    await Promise.all([desk.send(ANA), desk.write(ANA), desk.fill(ANA)])
    expect(desk.get(ANA).filling).toBeDefined()
    answer.done(problem)
    await filling
    expect(host.send).not.toHaveBeenCalled()
    expect(host.write).toHaveBeenCalledTimes(1)
    expect(host.fill).toHaveBeenCalledTimes(1)
    await desk.send(ANA)
    expect(host.send).toHaveBeenCalledTimes(problem ? 1 : 0)
  })

  it('does not wait long for filling in, and does not send what can still arrive there', async () => {
    await desk.write(ANA)
    const answer = later<any>()
    host.fill.mockReturnValueOnce(answer.promise)
    const filling = desk.fill(ANA)
    await vi.advanceTimersByTimeAsync(FILL_WAIT_MS - 1)
    expect(host.fill.mock.calls[0][2].aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await filling
    expect(host.fill.mock.calls[0][2].aborted).toBe(true)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', filling: undefined, filled: false, maybeFilled: true, notice: 'companionFillUnclear' })
    await desk.write(ANA)
    answer.done(undefined)
    await settle()
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', filled: false, notice: '' })
  })

  it('does not take a new text for the one that is still being put there', async () => {
    await desk.write(ANA)
    await desk.fill(ANA)
    const answer = later<any>()
    host.fill.mockReturnValueOnce(answer.promise)
    const again = desk.fill(ANA)
    last[ANA] = { id: 'own', mine: true }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA).step).toBe('idle')
    await desk.write(ANA)
    answer.done(undefined)
    await again
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', filled: false })
  })

  it.each(['late', 'unclear'])('keeps the text when it is not clear whether it is in the message box (%s)', async problem => {
    await desk.write(ANA)
    desk.edit(ANA, 'my own words')
    host.fill.mockReturnValueOnce(problem === 'late' ? new Promise(() => undefined) : Promise.resolve(problem))
    const filling = desk.fill(ANA)
    await vi.advanceTimersByTimeAsync(FILL_WAIT_MS)
    await filling
    expect(desk.get(ANA)).toMatchObject({ filled: false, maybeFilled: true, notice: 'companionFillUnclear' })
    // Something else, for example from the phone.
    last[ANA] = { id: 'own', mine: true }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', text: 'my own words', newer: true })
    await desk.send(ANA)
    expect(host.send).not.toHaveBeenCalled()
  })

  it.each(['before', 'after'])('keeps what the person changes %s the text has arrived in the message box', async when => {
    await desk.write(ANA)
    const answer = later<any>()
    host.fill.mockReturnValueOnce(answer.promise)
    const filling = desk.fill(ANA)
    if (when === 'before') desk.edit(ANA, 'my own words')
    answer.done(undefined)
    await filling
    if (when === 'after') desk.edit(ANA, 'my own words')
    last[ANA] = { id: 'own', mine: true }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', text: 'my own words' })
    await desk.send(ANA)
    expect(host.send).not.toHaveBeenCalled()
  })

  it('still knows that a text is in the message box when it cannot be put there again', async () => {
    await desk.write(ANA)
    await desk.fill(ANA)
    host.fill.mockResolvedValueOnce('aiDraftOccupied')
    await desk.fill(ANA)
    await desk.send(ANA)
    expect(host.send).not.toHaveBeenCalled()
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', filled: true })
    last[ANA] = { id: 'own', mine: true }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA).step).toBe('idle')
  })

  it.each(['unclear', 'aiDraftCancelled', 'aiDraftNotApplied'])('keeps the text when it is put there once more and does not surely arrive (%s)', async problem => {
    await desk.write(ANA)
    await desk.fill(ANA)
    host.fill.mockResolvedValueOnce(problem)
    await desk.fill(ANA)
    expect(desk.get(ANA)).toMatchObject({ filled: false, maybeFilled: true })
    last[ANA] = { id: 'own', mine: true }
    await desk.onNewMessage(ANA)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', text: expect.stringMatching(/./) })
    await desk.send(ANA)
    expect(host.send).not.toHaveBeenCalled()
  })

  it('does not forget that a text can be in the message box when it cannot be put there again', async () => {
    await desk.write(ANA)
    host.fill.mockResolvedValueOnce('unclear').mockResolvedValueOnce('aiDraftOccupied')
    await desk.fill(ANA)
    await desk.fill(ANA)
    await desk.send(ANA)
    expect(host.send).not.toHaveBeenCalled()
  })

  it('goes on when filling in fails', async () => {
    await desk.write(ANA)
    host.fill.mockRejectedValueOnce(new Error('x'))
    await desk.fill(ANA)
    expect(desk.get(ANA)).toMatchObject({ step: 'ready', filling: undefined, filled: false, notice: 'companionFillFailed' })
  })
})
