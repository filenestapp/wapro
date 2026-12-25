import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatCompanionUI } from '../../content/services/chatCompanion/ChatCompanionUI'
import { chatPlugins } from '../../content/services/chatPlugins'
import { contentI18n } from '../../content/services/i18nService'
import { setPanelCovered } from '../../content/services/panelCover'
import { PermissionService } from '../../content/services/PermissionService'
import { PluginManager } from '../../content/services/smartReply/managers/PluginManager'
import { ChatStripUI } from '../../content/services/ui/ChatStripUI'
import { MainUI } from '../../content/services/ui/MainUI'
import { Singleton } from '../../content/utils/Singleton'

const ANA = 'ana@c.us'
const BEN = 'ben@c.us'

let chatWidth: number
const data = (contactId: string, more = {}) => ({
  success: true, contactId, name: contactId === ANA ? 'Ana' : 'Ben', phone: '+65 8111 0001', tags: [{ name: 'VIP' }], notes: `note of ${contactId}`,
  knownTags: [{ name: 'VIP' }, { name: 'Wholesale', color: '#0A7A55' }, { name: 'Late payer' }], session: 's1', ...more,
})

describe('chat companion beside the chat', () => {
  let sent: any[]
  let companion: ChatCompanionUI
  const root = () => document.querySelector('.wa-pro-companion') as HTMLElement
  const box = () => root().querySelector('textarea') as HTMLTextAreaElement
  const mode = () => document.documentElement.getAttribute('data-wa-pro-companion')
  const tags = () => [...root().querySelectorAll('.wa-pro-companion-tag > span')].map(tag => tag.textContent)
  const of = (type: string) => sent.filter(message => message.type === type)
  const answerOpen = (payload: any) => companion.receive({ type: 'COMPANION_DATA', requestId: of('COMPANION_OPEN').at(-1).requestId, payload })
  const answerSave = (index: number, payload: any = { success: true }) =>
    companion.saved({ type: 'COMPANION_SAVED', requestId: of('COMPANION_SAVE').at(index).requestId, payload })
  const openChat = (id: string, more = {}) => {
    companion.show(id, 'From WhatsApp')
    answerOpen(data(id, more))
  }
  const type = (text: string) => {
    box().value = text
    box().dispatchEvent(new Event('input', { bubbles: true }))
  }
  const key = (target: HTMLElement, name: string, init = {}) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init })
    target.dispatchEvent(event)
    return event
  }
  const resize = (width: number) => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
    window.dispatchEvent(new Event('resize'))
  }

  beforeEach(() => {
    vi.useFakeTimers()
    ;(Singleton as any).instances = new Map()
    localStorage.clear()
    document.documentElement.removeAttribute('data-wa-pro-companion')
    document.body.innerHTML = '<div id="app"><div id="main"><header></header></div></div>'
    chatWidth = 900
    // A page that gets narrower as it is told to.
    document.querySelector('#main')!.getBoundingClientRect = () => {
      const companion = mode() === 'beside' ? parseInt(document.documentElement.style.getPropertyValue('--wapro-companion-width')) : 0
      return { width: chatWidth - companion, right: window.innerWidth - companion } as DOMRect
    }
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true })
    contentI18n.setLanguage('en')
    sent = []
    const main = MainUI.getInstance() as MainUI
    main.setAppReady(true)
    main.sendToIframe = (message: any) => {
      const full = { ...message, requestId: `r${sent.length}` }
      sent.push(full)
      return full
    }
    companion = ChatCompanionUI.getInstance() as ChatCompanionUI
  })
  afterEach(() => {
    companion.hide()
    // Every companion of this file hears when the window closes.
    ;(companion as any).notes.forgetAll()
    vi.useRealTimers()
  })

  it('is not there without a chat and in channels', () => {
    expect(mode()).toBeNull()
    companion.show('123@newsletter')
    expect(mode()).toBeNull()
    openChat(ANA)
    expect(mode()).toBe('beside')
    companion.hide()
    expect(mode()).toBeNull()
    expect(root().textContent).not.toContain('Ana')
    expect(of('COMPANION_CLOSE')).toHaveLength(1)
  })

  it('shows the customer', () => {
    openChat(ANA)
    expect(root().querySelector('h2')!.textContent).toBe('Ana')
    expect(tags()).toEqual(['VIP'])
    expect(box().value).toBe('note of ana@c.us')
  })

  it('clears the customer before at once and ignores a late answer', () => {
    openChat(ANA)
    const early = of('COMPANION_OPEN')[0].requestId
    companion.show(BEN, 'Ben')
    expect(root().textContent).not.toContain('Ana')
    expect(root().querySelector('textarea')).toBeNull()
    companion.receive({ type: 'COMPANION_DATA', requestId: early, payload: data(ANA) })
    expect(root().querySelector('textarea')).toBeNull()
    answerOpen(data(BEN))
    expect(box().value).toBe('note of ben@c.us')
  })

  it('saves a note that is being typed to the customer before', () => {
    openChat(ANA)
    type('for Ana')
    openChat(BEN)
    expect(of('COMPANION_SAVE').map(message => message.payload)).toEqual([{ contactId: ANA, notes: 'for Ana', session: 's1' }])
    expect(box().value).toBe('note of ben@c.us')
  })

  it('does not write over a note while somebody types', async () => {
    openChat(ANA)
    type('my text ')
    answerOpen(data(ANA, { notes: 'from the panel', tags: [] }))
    expect(box().value).toBe('my text ')
    expect(tags()).toEqual([])
    await vi.advanceTimersByTimeAsync(800)
    answerSave(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(root().querySelector('.wa-pro-companion-status')!.textContent).toBe('Saved')
    answerOpen(data(ANA, { notes: 'my text' }))
    expect(box().value).toBe('my text ')
    answerOpen(data(ANA, { notes: 'changed in the panel' }))
    expect(box().value).toBe('changed in the panel')
  })

  it('keeps a note that was not saved, also after another chat', async () => {
    openChat(ANA)
    type('important')
    await vi.advanceTimersByTimeAsync(800)
    answerSave(0, { success: false, error: 'x' })
    await vi.advanceTimersByTimeAsync(0)
    const status = root().querySelector('.wa-pro-companion-status')!
    expect(status.classList.contains('is-failed')).toBe(true)
    openChat(BEN)
    answerSave(-1, { success: false, error: 'x' })
    await vi.advanceTimersByTimeAsync(0)
    openChat(ANA)
    expect(box().value).toBe('important')
    ;(root().querySelector('.wa-pro-companion-status button') as HTMLElement).click()
    expect(of('COMPANION_SAVE').at(-1).payload).toEqual({ contactId: ANA, notes: 'important', ifNotes: ['note of ana@c.us', 'important', 'important'], session: 's1' })
  })

  it('keeps the box when the panel only says again that it is ready', () => {
    openChat(ANA)
    const before = box()
    before.focus()
    companion.onPanelReady()
    answerOpen(data(ANA))
    expect(box()).toBe(before)
    expect(document.activeElement).toBe(before)
  })

  it('adds and removes tags with the keyboard', () => {
    openChat(ANA)
    const add = root().querySelector('.wa-pro-companion-add') as HTMLElement
    add.click()
    const input = root().querySelector('input') as HTMLInputElement
    expect(document.activeElement).toBe(input)
    const options = () => [...root().querySelectorAll('[role="option"]')].map(option => option.textContent)
    expect(options()).toEqual(['Wholesale', 'Late payer'])
    key(input, 'ArrowDown')
    key(input, 'Enter')
    expect(of('COMPANION_SAVE').at(-1).payload).toEqual({ contactId: ANA, addTags: ['Wholesale'], session: 's1' })
    expect(tags()).toContain('Wholesale')

    input.value = 'late'
    input.dispatchEvent(new Event('input'))
    expect(options()).toEqual(['Late payer', 'New tag “late”'])
    // Enter that confirms a word of an input method is not an answer.
    key(input, 'Enter', { isComposing: true })
    expect(of('COMPANION_SAVE')).toHaveLength(1)
    input.value = 'one，LATE PAYER, vip'
    key(input, 'Enter')
    expect(of('COMPANION_SAVE').at(-1).payload).toEqual({ contactId: ANA, addTags: ['one', 'Late payer'], session: 's1' })

    key(input, 'Escape')
    expect(document.activeElement).toBe(root().querySelector('.wa-pro-companion-add'))
    ;(root().querySelector('[aria-label="Remove tag “VIP”"]') as HTMLElement).click()
    expect(of('COMPANION_SAVE').at(-1).payload).toEqual({ contactId: ANA, removeTag: 'VIP', session: 's1' })
    expect(tags()).not.toContain('VIP')
  })

  it('shows the stored tags again when a change was not saved', async () => {
    openChat(ANA)
    ;(root().querySelector('.wa-pro-companion-untag') as HTMLElement).click()
    expect(tags()).toEqual([])
    answerSave(0, { success: false, error: 'x' })
    await vi.advanceTimersByTimeAsync(0)
    answerOpen(data(ANA))
    expect(tags()).toEqual(['VIP'])
    expect(document.querySelector('.wa-plus-toast')!.textContent).toContain('not saved')
  })

  it('writes names and tags as text', () => {
    openChat(ANA, { name: '<img src=x onerror=alert(1)>', tags: [{ name: '<b>x</b>', color: 'red;background:url(x)' }], notes: '</textarea><i>' })
    expect(root().querySelector('.wa-pro-companion-body')!.querySelector('img, b, i')).toBeNull()
    expect(root().querySelector('.wa-pro-companion-dot')).toBeNull()
  })

  it('is empty while the panel is covered', async () => {
    openChat(ANA)
    type('half a note')
    companion.onPanelReady()
    answerOpen({ success: false, code: 'NUMBER_NOT_CONFIRMED' })
    await vi.advanceTimersByTimeAsync(5000)
    expect(of('COMPANION_SAVE')).toHaveLength(0)
    expect(root().textContent).not.toContain('Ana')
    expect(root().textContent).toContain('WA Pro is paused')
    companion.onPanelReady()
    answerOpen(data(ANA, { notes: 'note of today' }))
    expect(box().value).toBe('note of today')
  })

  it('starts again after the panel was covered', async () => {
    openChat(ANA)
    type('half a note')
    const early = of('COMPANION_OPEN')[0].requestId
    companion.onPanelCovered()
    companion.receive({ type: 'COMPANION_DATA', requestId: early, payload: data(ANA) })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(root().textContent).not.toContain('Ana')
    expect(of('COMPANION_SAVE')).toHaveLength(0)
    companion.onPanelReady()
    answerOpen(data(ANA))
    expect(box().value).toBe('note of ana@c.us')
  })

  it('offers to try again when the panel does not answer', () => {
    companion.show(ANA, 'Ana')
    vi.advanceTimersByTime(10_000)
    ;(root().querySelector('.wa-pro-companion-primary') as HTMLElement).click()
    expect(of('COMPANION_OPEN')).toHaveLength(2)
    answerOpen(data(ANA))
    expect(box()).not.toBeNull()
  })

  it('has nothing to edit without the right', () => {
    const permissions = PermissionService.getInstance() as PermissionService
    vi.spyOn(permissions, 'hasOperation').mockReturnValue(false)
    openChat(ANA)
    expect(root().querySelector('textarea, input:not([hidden] input), .wa-pro-companion-untag, .wa-pro-companion-add')).toBeNull()
    expect(root().textContent).toContain('note of ana@c.us')
    vi.mocked(permissions.hasOperation).mockReturnValue(true)
    companion.onPanelReady()
    expect(box()).not.toBeNull()
  })

  it('remembers that it was collapsed', () => {
    openChat(ANA)
    ;(root().querySelector('.wa-pro-companion-collapse') as HTMLElement).click()
    expect(mode()).toBe('collapsed')
    companion.hide()
    openChat(BEN)
    expect(mode()).toBe('collapsed')
    companion.open()
    expect(mode()).toBe('beside')
  })

  it('lies over the chat in a small window and does not change what was remembered', () => {
    resize(1100)
    openChat(ANA)
    expect(mode()).toBe('collapsed')
    companion.open()
    expect(mode()).toBe('over')
    answerOpen(data(ANA))
    const escape = key(box(), 'Escape')
    expect(escape.defaultPrevented).toBe(true)
    expect(mode()).toBe('collapsed')
    companion.open()
    document.querySelector('#main')!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(mode()).toBe('collapsed')
    resize(1440)
    expect(mode()).toBe('beside')
  })

  it('makes room for the contact info of WhatsApp and comes back', () => {
    openChat(ANA)
    chatWidth = 700
    vi.advanceTimersByTime(1000)
    expect(mode()).toBe('collapsed')
    vi.advanceTimersByTime(5000)
    expect(mode()).toBe('collapsed')
    chatWidth = 900
    vi.advanceTimersByTime(1000)
    expect(mode()).toBe('beside')
  })

  it('lies over the chat when WhatsApp does not get narrower', () => {
    document.querySelector('#main')!.getBoundingClientRect = () => ({ width: 900, right: 1440 }) as DOMRect
    openChat(ANA)
    expect(mode()).toBe('collapsed')
    companion.open()
    expect(mode()).toBe('over')
  })

  it('keeps its keys from the shortcuts of WhatsApp', () => {
    openChat(ANA)
    const shortcut = vi.fn()
    document.addEventListener('keydown', shortcut)
    key(box(), 'a')
    expect(shortcut).not.toHaveBeenCalled()
    ;(MainUI.getInstance() as MainUI).isDrawerOpen = true
    key(box(), 'Escape')
    expect(shortcut).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', shortcut)
  })

  it('shows the tags in the strip only while it is collapsed, as they are now', () => {
    const strip = ChatStripUI.getInstance() as ChatStripUI
    strip.mount(ANA, { customTags: ['old'] } as any)
    openChat(ANA)
    const text = () => document.querySelector('.wa-pro-strip-left')!.textContent
    expect(text()).toBe('')
    companion.collapse()
    expect(text()).toBe('VIPCustomer details')
    expect(document.activeElement!.textContent).toBe('Customer details')
    answerOpen(data(ANA, { tags: [{ name: 'New' }] }))
    expect(text()).toBe('NewCustomer details')
    expect(document.activeElement!.textContent).toBe('Customer details')
    ;(document.querySelector('.wa-pro-strip-customer') as HTMLElement).click()
    expect(mode()).toBe('beside')
    strip.unmount()
  })

  it('does not show the tags of the chat before in the strip', () => {
    const strip = ChatStripUI.getInstance() as ChatStripUI
    openChat(ANA)
    companion.collapse()
    strip.mount(ANA, { customTags: ['tag of Ana'] } as any)
    // WhatsApp builds a new header for Ben, the strip of Ana goes with the old one.
    document.querySelector('#main')!.innerHTML = '<header></header>'
    companion.show(BEN, 'Ben')
    answerOpen(data(BEN, { tags: [] }))
    expect(document.querySelector('.wa-pro-strip-left')?.textContent ?? '').not.toContain('tag of Ana')
    strip.unmount()
  })

  it('keeps the name from WhatsApp for a contact that is not stored', () => {
    openChat(ANA, { name: '', phone: '', tags: [], notes: '' })
    expect(root().querySelector('h2')!.textContent).toBe('From WhatsApp')
  })

  it('does not name another chat when the right to edit ends while typing', async () => {
    openChat(ANA)
    type('half')
    vi.spyOn(PermissionService.getInstance() as PermissionService, 'hasOperation').mockReturnValue(false)
    companion.onPanelReady()
    await vi.advanceTimersByTimeAsync(800)
    answerSave(-1, { success: false, error: 'No permission' })
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector('.wa-plus-toast')?.textContent ?? '').toContain('no longer edit contacts')
    // The panel shows it again once it may be edited.
    expect(of('COMPANION_DRAFT').at(-1).payload).toEqual({ contactId: ANA, text: 'half', session: 's1' })
    expect(root().textContent).toContain('note of ana@c.us')
  })

  it('has nothing of the customer in the page while it is collapsed, except the tags', () => {
    openChat(ANA)
    companion.collapse()
    expect((companion as any).data).toMatchObject({ name: '', phone: '', notes: '', tags: [{ name: 'VIP' }] })
    expect(root().textContent).not.toMatch(/Ana|8111/)
    expect(box()).toBeNull()
    expect(of('COMPANION_OPEN').map(message => message.payload.tagsOnly)).toEqual([false, true])
    answerOpen(data(ANA))
    expect(box()).toBeNull()
    expect((companion as any).data).toMatchObject({ name: '', phone: '', notes: '', knownTags: [] })
    companion.open()
    expect(box()).toBeNull()
    expect(of('COMPANION_OPEN').at(-1).payload).toEqual({ contactId: ANA, tagsOnly: false })
    answerOpen(data(ANA))
    expect(box().value).toBe('note of ana@c.us')
  })

  it('saves at once when it is collapsed and when the box is left', async () => {
    openChat(ANA)
    type('left')
    box().dispatchEvent(new Event('blur'))
    expect(of('COMPANION_SAVE').at(-1).payload).toEqual({ contactId: ANA, notes: 'left', session: 's1' })
    answerSave(-1)
    await vi.advanceTimersByTimeAsync(0)
    type('collapsed')
    companion.collapse()
    expect(of('COMPANION_SAVE').at(-1).payload.notes).toBe('collapsed')
    answerSave(-1, { success: false, error: 'x' })
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector('.wa-plus-toast')!.textContent).toContain('Open the customer details')
    companion.open()
    answerOpen(data(ANA))
    expect(box().value).toBe('collapsed')
    type('no room any more')
    resize(1100)
    expect(mode()).toBe('collapsed')
    expect(of('COMPANION_SAVE').at(-1).payload.notes).toBe('no room any more')
  })

  it('asks nothing before the panel has started', () => {
    const main = MainUI.getInstance() as MainUI
    main.setAppReady(false)
    companion.show(ANA, 'Ana')
    expect(of('COMPANION_OPEN')).toHaveLength(0)
    main.setAppReady(true)
    companion.onPanelReady()
    answerOpen(data(ANA))
    expect(box().value).toBe('note of ana@c.us')
  })

  it('tries a failed note once more when the right to edit ends, and then says why', async () => {
    openChat(ANA)
    type('failed')
    await vi.advanceTimersByTimeAsync(800)
    answerSave(-1, { success: false, error: 'x' })
    await vi.advanceTimersByTimeAsync(0)
    vi.spyOn(PermissionService.getInstance() as PermissionService, 'hasOperation').mockReturnValue(false)
    companion.onPanelReady()
    expect(of('COMPANION_SAVE')).toHaveLength(2)
    answerSave(-1, { success: false, code: 'NO_PERMISSION' })
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector('.wa-plus-toast')!.textContent).toContain('no longer edit contacts')
  })

  it('asks when a failed note was changed meanwhile, and does not send it again once the panel has it', async () => {
    openChat(ANA)
    type('late')
    await vi.advanceTimersByTimeAsync(800)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(root().querySelector('.wa-pro-companion-status')!.classList.contains('is-failed')).toBe(true)
    answerOpen(data(ANA, { notes: 'late' }))
    expect(root().querySelector('.wa-pro-companion-status')!.textContent).toBe('Saved')
    answerOpen(data(ANA, { notes: 'newer' }))
    expect(box().value).toBe('newer')
    openChat(BEN)
    expect(of('COMPANION_SAVE')).toHaveLength(1)

    openChat(ANA)
    type('mine')
    await vi.advanceTimersByTimeAsync(800)
    answerSave(-1, { success: false, error: 'x' })
    await vi.advanceTimersByTimeAsync(0)
    answerOpen(data(ANA, { notes: 'theirs' }))
    ;(root().querySelector('.wa-pro-companion-status button') as HTMLElement).click()
    answerSave(-1, { success: false, code: 'NOTE_CHANGED' })
    await vi.advanceTimersByTimeAsync(0)
    expect(box().value).toBe('theirs')
    expect(root().querySelector('.wa-pro-companion-status')!.textContent).toBe('')
  })

  it('keeps what is typed while a second try is refused, and asks about it too', async () => {
    openChat(ANA)
    type('mine')
    await vi.advanceTimersByTimeAsync(800)
    answerSave(-1, { success: false, error: 'x' })
    await vi.advanceTimersByTimeAsync(0)
    ;(root().querySelector('.wa-pro-companion-status button') as HTMLElement).click()
    type('mine and more')
    answerOpen(data(ANA, { notes: 'theirs', leftNote: 'mine' }))
    answerSave(-1, { success: false, code: 'NOTE_CHANGED' })
    await vi.advanceTimersByTimeAsync(0)
    expect(box().value).toBe('mine and more')
    await vi.advanceTimersByTimeAsync(800)
    expect(of('COMPANION_SAVE').at(-1).payload).toMatchObject({ notes: 'mine and more', ifNotes: ['note of ana@c.us', 'mine', 'mine'] })
    answerSave(-1, { success: false, code: 'NOTE_CHANGED' })
    await vi.advanceTimersByTimeAsync(0)
    expect(box().value).toBe('theirs')
  })

  it('tells about a changed note also while it is collapsed', async () => {
    openChat(ANA)
    type('mine')
    await vi.advanceTimersByTimeAsync(800)
    answerSave(-1, { success: false, error: 'x' })
    await vi.advanceTimersByTimeAsync(0)
    companion.collapse()
    document.querySelectorAll('.wa-plus-toast').forEach(toast => toast.remove())
    answerSave(-1, { success: false, code: 'NOTE_CHANGED' })
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector('.wa-plus-toast')!.textContent).toContain('Open the customer details')
  })

  it('leaves the text of this session when an earlier one is refused late', async () => {
    openChat(ANA)
    type('one')
    await vi.advanceTimersByTimeAsync(800)
    answerOpen(data(ANA, { session: 's2' }))
    type('two')
    answerSave(0, { success: false, code: 'OTHER_SESSION' })
    await vi.advanceTimersByTimeAsync(0)
    expect(box().value).toBe('two')
  })

  it('shows a name that comes later', () => {
    companion.show(ANA)
    companion.setName(BEN, 'Ben')
    companion.setName(ANA, 'Ana from WhatsApp')
    answerOpen(data(ANA, { name: '', phone: '' }))
    expect(root().querySelector('h2')!.textContent).toBe('Ana from WhatsApp')
    companion.show(BEN)
    answerOpen(data(BEN, { name: '', phone: '' }))
    companion.setName(BEN, 'Ben from WhatsApp')
    expect(root().querySelector('h2')!.textContent).toBe('Ben from WhatsApp')
  })

  it('says nothing about a tag of an earlier session', async () => {
    openChat(ANA)
    ;(root().querySelector('.wa-pro-companion-untag') as HTMLElement).click()
    answerSave(-1, { success: false, code: 'OTHER_SESSION' })
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector('.wa-plus-toast')).toBeNull()
  })

  it('tells the panel about every key', async () => {
    openChat(ANA)
    type('one')
    await vi.advanceTimersByTimeAsync(800)
    type('one two')
    expect(of('COMPANION_DRAFT').map(message => message.payload)).toEqual([
      { contactId: ANA, text: 'one', session: 's1' },
      { contactId: ANA, text: 'one two', session: 's1' },
    ])
    window.dispatchEvent(new Event('pagehide'))
    expect(of('COMPANION_SAVE').at(-1).payload.notes).toBe('one two')
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain('one')
  })

  it.each([['Add to the note', 'note of ana@c.us\n<b>last time</b>'], ['Discard', 'note of ana@c.us']])('shows what was not saved: %s', (action, note) => {
    openChat(ANA, { leftNote: '<b>last time</b>' })
    const left = () => root().querySelector('.wa-pro-companion-left') as HTMLElement
    expect(left().hidden).toBe(false)
    expect(left().textContent).toContain('This note was not saved<b>last time</b>')
    ;([...left().querySelectorAll('button')].find(node => node.textContent === action) as HTMLElement).click()
    expect(left().hidden).toBe(true)
    expect(box().value).toBe(note)
    expect(document.activeElement).toBe(box())
    expect(of('COMPANION_DRAFT').at(-1).payload).toEqual({ contactId: ANA, left: true, session: 's1' })
    vi.advanceTimersByTime(800)
    expect(of('COMPANION_SAVE').map(message => message.payload.notes)).toEqual(action === 'Discard' ? [] : [note])
    openChat(BEN)
    expect(left().hidden).toBe(true)
  })

  it.each([
    ['likes blue', '  likes blue and red', '  likes blue and red'],
    ['no', 'not interested', 'no\nnot interested'],
  ])('adds a text to the note, but not the note to itself: %s + %s', (notes, leftNote, expected) => {
    openChat(ANA, { notes, leftNote })
    ;(root().querySelector('.wa-pro-companion-left .wa-pro-companion-primary') as HTMLElement).click()
    expect(box().value).toBe(expected)
  })

  it.each(['data', 'refusal', 'save'])('starts again in a new session (%s)', async how => {
    openChat(ANA)
    type('half a note')
    if (how === 'save') {
      await vi.advanceTimersByTimeAsync(800)
      answerSave(-1, { success: false, code: 'OTHER_SESSION' })
    } else if (how === 'refusal') answerOpen({ success: false, code: 'OTHER_SESSION' })
    if (how !== 'data') expect(box()).toBeNull()
    const saves = of('COMPANION_SAVE').length
    answerOpen(data(ANA, { notes: 'now', session: 's2' }))
    await vi.advanceTimersByTimeAsync(5000)
    expect(box().value).toBe('now')
    expect(of('COMPANION_SAVE')).toHaveLength(saves)
    type('new')
    await vi.advanceTimersByTimeAsync(800)
    expect(of('COMPANION_SAVE').at(-1).payload).toEqual({ contactId: ANA, notes: 'new', session: 's2' })
  })

  it('is not there without the contacts page, and comes back with it', () => {
    const permissions = PermissionService.getInstance() as PermissionService
    const pages = (contacts: boolean) => { (permissions as any).permissions = permissions.withDefaults({ pages: { contacts } }) }
    const strip = ChatStripUI.getInstance() as ChatStripUI
    openChat(ANA)
    strip.mount(ANA, undefined)
    type('half a note')
    pages(false)
    companion.onPanelReady()
    expect(mode()).toBeNull()
    expect(root().textContent).not.toContain('Ana')
    expect(document.querySelector('.wa-pro-strip-customer')).toBeNull()
    expect((companion as any).notes.unsaved(ANA)).toBeUndefined()
    expect(document.querySelector('.wa-plus-toast')!.textContent).toContain('no longer edit contacts')
    const count = sent.length
    vi.advanceTimersByTime(5000)
    companion.show(BEN, 'Ben')
    companion.open()
    expect(mode()).toBeNull()
    expect(sent.slice(count)).toEqual([])
    pages(true)
    companion.onPanelReady()
    answerOpen(data(BEN))
    expect(mode()).toBe('beside')
    // The panel can know it earlier than the page.
    answerOpen({ success: false, code: 'NO_ACCESS' })
    expect(mode()).toBeNull()
    expect(root().textContent).not.toContain('Ben')
    expect(companion.getTags(BEN)).toBeUndefined()
    strip.unmount()
  })

  it('shows plugins and details, and the strip only its switch while the companion is open', () => {
    const strip = ChatStripUI.getInstance() as ChatStripUI
    const [load, clear] = [vi.fn(), vi.fn()]
    chatPlugins.connect({ sync: async () => undefined, isSyncing: () => false, load, clear, remove: vi.fn() })
    openChat(ANA, { details: { email: 'ana@example.com' } })
    strip.mount(ANA, { ced: new Date() } as any)
    chatPlugins.set(ANA, [{ id: 'crm', name: 'CRM', content: { content: 'lead' } }])
    const badges = () => strip.getPluginContainer()!
    expect(root().textContent).toContain('lead')
    expect(root().textContent).toContain('ana@example.com')
    expect(badges().hidden).toBe(true)
    expect(document.querySelector('.wa-pro-strip')!.textContent).not.toContain('Contract')

    companion.collapse()
    expect(root().textContent).not.toContain('lead')
    expect((companion as any).data.details).toBeUndefined()
    expect(badges().hidden).toBe(false)
    expect(document.querySelector('.wa-pro-strip')!.textContent).toContain('Contract ends today')
    companion.open()
    answerOpen(data(ANA))
    expect(root().textContent).toContain('lead')

    // Another session can have other plugins.
    expect(load).not.toHaveBeenCalled()
    answerOpen(data(ANA, { session: 's2' }))
    expect(load.mock.calls).toEqual([[ANA]])
    clear.mockClear()
    answerOpen({ success: false, code: 'OTHER_SESSION' })
    expect(chatPlugins.get(ANA)).toBeUndefined()
    expect(clear).toHaveBeenCalledTimes(1)
    // Asked again also when it is the same session as before.
    answerOpen(data(ANA, { session: 's2' }))
    expect(load).toHaveBeenCalledTimes(2)
    strip.unmount()
  })

  it('never shows what the plugins said about the customer before, also when the account changes in between', async () => {
    const manager = PluginManager.getInstance() as PluginManager
    const asked: Array<{ chatId: string; answer: (content: string) => void }> = []
    vi.spyOn(manager, 'getEnabledPluginsFromIframe').mockImplementation(() => new Promise(resolve => {
      asked.push({
        chatId: (manager as any).chatId,
        answer: content => resolve({ enabledPlugins: [{ id: 'crm', name: 'CRM', content: { content } }] }),
      })
    }))
    const activate = (id: string) => {
      manager.initialize(id)
      manager.clearAllPlugins()
      void manager.displayPluginsInChat()
    }
    const badges = () => document.querySelectorAll('.wa-plugin-badge').length
    openChat(ANA)
    activate(ANA)
    asked[0].answer('about Ana')
    await vi.advanceTimersByTimeAsync(0)
    expect(root().textContent).toContain('about Ana')

    // As the listener does it. The tools of a chat come one second after it.
    setPanelCovered(true)
    manager.clearAllPlugins()
    companion.onPanelCovered()
    companion.show(BEN)
    setPanelCovered(false)
    companion.onPanelReady()
    answerOpen(data(BEN, { session: 's2' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toHaveLength(1)
    activate(BEN)
    expect(asked.map(({ chatId }) => chatId)).toEqual([ANA, BEN])
    asked[1].answer('about Ben')
    await vi.advanceTimersByTimeAsync(0)
    expect(root().textContent).toContain('about Ben')

    // An answer that comes after the next chat was opened.
    manager.clearAllPlugins()
    void manager.displayPluginsInChat()
    openChat(ANA, { session: 's2' })
    asked[2].answer('about Ben')
    await vi.advanceTimersByTimeAsync(0)
    expect(chatPlugins.get(BEN)).toBeUndefined()
    expect(badges()).toBe(0)
  })

  it('drops the cards of plugins that are switched off, and asks again when the right to use them changes', async () => {
    const manager = PluginManager.getInstance() as PluginManager
    const plugins = ['crm', 'shop'].map(id => ({ id, name: id, content: { content: `from ${id}` } }))
    const ask = vi.spyOn(manager, 'getEnabledPluginsFromIframe').mockResolvedValue({ enabledPlugins: plugins })
    manager.initialize(ANA)
    openChat(ANA, { pluginIds: ['crm', 'shop'] })
    await manager.displayPluginsInChat()
    expect(root().textContent).toContain('from shop')
    answerOpen(data(ANA, { pluginIds: ['crm'] }))
    expect(root().textContent).toContain('from crm')
    expect(root().textContent).not.toContain('from shop')
    // Asked before it was switched off.
    await manager.displayPluginsInChat()
    expect(root().textContent).not.toContain('from shop')
    companion.collapse()
    answerOpen(data(ANA, { pluginIds: [] }))
    expect(chatPlugins.get(ANA)).toEqual([])

    companion.onPanelReady()
    expect(ask).toHaveBeenCalledTimes(2)
    const permissions = PermissionService.getInstance() as PermissionService
    const before = permissions.has('pages', 'plugins')
    vi.spyOn(permissions, 'has').mockImplementation((_name, key) => (key === 'plugins' ? !before : true))
    companion.onPanelReady()
    companion.onPanelReady()
    expect(ask).toHaveBeenCalledTimes(3)

    // Without an open chat too: the last one can be opened again.
    await vi.advanceTimersByTimeAsync(0)
    expect(chatPlugins.get(ANA)).toHaveLength(0)
    companion.hide()
    vi.mocked(permissions.has).mockImplementation((_name, key) => (key === 'plugins' ? before : true))
    companion.onPanelReady()
    expect(chatPlugins.get(ANA)).toBeUndefined()
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it('keeps the details open or folded in the next chat', () => {
    openChat(ANA, { details: { email: 'ana@example.com' } })
    const details = () => root().querySelector('details')!
    expect(details().open).toBe(false)
    details().open = true
    details().dispatchEvent(new Event('toggle'))
    openChat(BEN, { details: { email: 'ben@example.com' } })
    expect(details().open).toBe(true)
  })

  it('says why the panel is covered', () => {
    openChat(ANA)
    companion.onPanelCovered('SEAT_LIMIT_REACHED')
    expect(root().textContent).toContain('All seats are in use')
    companion.onPanelReady()
    answerOpen({ success: false, code: 'NUMBER_NOT_CONFIRMED', reason: 'SEAT_DISABLED' })
    expect(root().textContent).toContain('Your seat is deactivated')
  })

  describe('reminders', () => {
    const NOW = new Date(2026, 11, 23, 9, 0)
    const at = (day: number, hour: number) => +new Date(2026, 11, day, hour)
    let rights: Record<string, boolean>
    const section = () => root().querySelector('[aria-labelledby="wa-pro-companion-follow-ups"]') as HTMLElement
    const rows = () => [...root().querySelectorAll('.wa-pro-companion-follow-up')].map(row => row.textContent)
    const form = () => root().querySelector('form') as HTMLFormElement
    const field = (type: string) => form().querySelector(type === 'text' ? 'textarea' : `input[type="${type}"]`) as HTMLInputElement
    const fill = (type: string, value: string) => {
      field(type).value = value
      field(type).dispatchEvent(new Event('input', { bubbles: true }))
    }
    const press = (text: string) => ([...root().querySelectorAll('button')].find(node => node.textContent === text) as HTMLElement).click()
    const submit = () => form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    const saves = () => of('COMPANION_SAVE').map(({ payload: { session, ...change } }) => change)
    const NEW = { id: expect.stringMatching(/^todo_[-0-9a-f]{36}$/), isNew: true }
    const editTime = (row = 0) => ([...root().querySelectorAll('.wa-pro-companion-time')][row] as HTMLElement).click()
    const answer = async (payload?: any) => {
      answerSave(-1, payload)
      await vi.advanceTimersByTimeAsync(0)
    }

    beforeEach(() => {
      vi.setSystemTime(NOW)
      rights = { contacts: true, todolist: true, 'todolist:create': true, 'todolist:update': true, 'contacts:update': true }
      const permissions = PermissionService.getInstance() as PermissionService
      vi.spyOn(permissions, 'hasOperation').mockImplementation(name => !!rights[name])
      vi.spyOn(permissions, 'has').mockImplementation((name, page) => (name === 'pages' ? !!rights[page!] : true))
    })

    it('shows them with their time, the late ones marked', () => {
      openChat(ANA, { followUps: [{ id: '1', title: 'Ask', due: at(22, 10) }, { id: '2', title: 'Call', due: at(23, 18) }, { id: '3', title: 'Send', automatic: true }] })
      expect(rows()).toEqual(['AskOverdue, Dec 22 10:00', 'Calltoday 18:00', 'SendNo time setRuns by itself when it is due'])
      expect(root().querySelectorAll('.is-late')).toHaveLength(1)
    })

    it('marks one as late while the chat stays open', () => {
      openChat(ANA, { followUps: [{ id: '1', title: 'Ask', due: +NOW + 1500 }] })
      expect(root().querySelector('.is-late')).toBeNull()
      vi.advanceTimersByTime(2000)
      expect(root().querySelector('.is-late')).not.toBeNull()
    })

    it('adds one', async () => {
      openChat(ANA, { followUps: [] })
      expect(section().textContent).toContain('No reminders yet.')
      press('+ Add')
      expect(document.activeElement).toBe(field('text'))
      expect(field('datetime-local').value).toBe('2026-12-24T10:00')
      press('Today 18:00')
      submit()
      submit()
      expect(saves()).toEqual([{ contactId: ANA, followUp: { ...NEW, title: 'Follow up with Ana', due: at(23, 18) } }])
      await answer()
      expect(form()).toBeNull()
    })

    it('takes no time in the past', () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      for (const time of ['2026-12-23T08:00', '']) {
        fill('datetime-local', time)
        submit()
        expect(root().querySelector('.wa-pro-companion-error')!.textContent).toBe('Choose a time in the future.')
      }
      expect(saves()).toEqual([])
    })

    it('keeps what was written for the customer it was written for', () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      fill('text', 'for Ana')
      openChat(BEN, { followUps: [] })
      expect(form()).toBeNull()
      openChat(ANA, { followUps: [] })
      expect(field('text').value).toBe('for Ana')
      companion.onPanelCovered()
      companion.onPanelReady()
      answerOpen(data(ANA, { followUps: [] }))
      expect(form()).toBeNull()
    })

    it('saves to the customer it was written for when the chat changes meanwhile', async () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      fill('text', 'for Ana')
      submit()
      openChat(BEN, { followUps: [] })
      press('+ Add')
      fill('text', 'for Ben')
      await answer()
      expect(saves().map(({ contactId }) => contactId)).toEqual([ANA])
      expect(field('text').value).toBe('for Ben')
      openChat(ANA, { followUps: [] })
      expect(form()).toBeNull()
    })

    it('keeps the form when it was not saved', async () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      fill('text', 'important')
      submit()
      await answer({ success: false, error: 'x' })
      expect(field('text').value).toBe('important')
      expect(document.querySelector('.wa-plus-toast')!.textContent).toContain('not saved')
      submit()
      expect(saves()).toHaveLength(2)
    })

    it('changes the text of a late one without a new time, also after another chat', () => {
      const followUps = [{ id: '1', title: 'Ask', due: at(22, 10) }]
      openChat(ANA, { followUps })
      ;(root().querySelector('.wa-pro-companion-time') as HTMLElement).click()
      fill('text', 'Ask again')
      openChat(BEN, { followUps: [] })
      openChat(ANA, { followUps })
      submit()
      expect(saves()).toEqual([{ contactId: ANA, followUp: { id: '1', title: 'Ask again' } }])
    })

    it('sends only what was changed', async () => {
      const followUps = [{ id: '1', title: 'Send offer\nCall Bob', due: at(23, 18) }]
      openChat(ANA, { followUps })
      editTime()
      expect(field('text').value).toBe('Send offer\nCall Bob')
      submit()
      expect(form()).toBeNull()
      editTime()
      fill('datetime-local', '2026-12-28T10:00')
      submit()
      await answer()
      editTime()
      fill('text', 'Send offer\nCall Ben')
      submit()
      expect(saves().map(({ followUp }) => followUp)).toEqual([{ id: '1', due: at(28, 10) }, { id: '1', title: 'Send offer\nCall Ben' }])
    })

    it('saves with Enter and starts a line with Shift', () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      fill('text', 'Ask')
      expect(key(field('text'), 'Enter', { shiftKey: true }).defaultPrevented).toBe(false)
      key(field('text'), 'Enter', { isComposing: true })
      expect(saves()).toHaveLength(0)
      expect(key(field('text'), 'Enter').defaultPrevented).toBe(true)
      expect(saves()).toHaveLength(1)
    })

    it('comes back to what was started when another one is changed meanwhile', async () => {
      openChat(ANA, { followUps: [{ id: '1', title: 'Ask', due: at(23, 18) }, { id: '2', title: 'Call', due: at(24, 18) }] })
      press('+ Add')
      fill('text', 'new one')
      editTime()
      fill('text', 'Ask again')
      editTime(1)
      editTime()
      expect(field('text').value).toBe('Ask again')
      editTime(1)
      press('Cancel')
      expect(field('text').value).toBe('Ask again')
      submit()
      await answer()
      expect(field('text').value).toBe('new one')
      press('Cancel')
      expect(form()).toBeNull()
    })

    it('stays one reminder when it is saved again', async () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      fill('text', 'Ask')
      submit()
      await vi.advanceTimersByTimeAsync(15_000)
      expect(document.querySelector('.wa-plus-toast')!.textContent).toContain('not saved')
      openChat(BEN, { followUps: [] })
      openChat(ANA, { followUps: [] })
      submit()
      const [first, second] = saves()
      expect(second).toEqual(first)
      await answer()
      expect(form()).toBeNull()
    })

    it.each(['answer', 'list'])('closes the form that is open when it is saved (%s)', async how => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      submit()
      openChat(BEN, { followUps: [] })
      openChat(ANA, { followUps: [] })
      expect(form()).not.toBeNull()
      if (how === 'answer') await answer()
      else {
        const [{ followUp: { id, title, due } }] = saves()
        answerOpen(data(ANA, { followUps: [{ id, title, due }] }))
      }
      expect(form()).toBeNull()
      openChat(BEN, { followUps: [] })
      openChat(ANA, { followUps: [] })
      expect(form()).toBeNull()
    })

    it('keeps what was typed while it was being saved', async () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      fill('text', 'Ask')
      submit()
      fill('text', 'Ask again')
      await answer()
      expect(field('text').value).toBe('Ask again')
      submit()
      const [first, second] = saves()
      expect(second.followUp).toEqual({ ...first.followUp, title: 'Ask again' })
    })

    it('does not take an older answer for the last one', async () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      fill('text', 'Ask')
      submit()
      await vi.advanceTimersByTimeAsync(15_000)
      fill('datetime-local', '2026-12-28T10:00')
      submit()
      const [{ followUp: { id, title, due } }] = saves()
      // The first one was stored, the second one fails.
      answerOpen(data(ANA, { followUps: [{ id, title, due }] }))
      expect(form()).not.toBeNull()
      await answer({ success: false, error: 'x' })
      expect(field('datetime-local').value).toBe('2026-12-28T10:00')
      answerOpen(data(ANA, { followUps: [{ id, title: 'Other', due: at(28, 10) }] }))
      expect(form()).not.toBeNull()
      answerOpen(data(ANA, { followUps: [{ id, title, due: at(28, 10) }] }))
      expect(form()).toBeNull()
    })

    it('waits for the answer to what was sent last', async () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      submit()
      openChat(BEN, { followUps: [] })
      openChat(ANA, { followUps: [] })
      fill('datetime-local', '2026-12-28T10:00')
      submit()
      answerSave(-2)
      await vi.advanceTimersByTimeAsync(0)
      expect(form()).not.toBeNull()
      await answer({ success: false, error: 'x' })
      expect(field('datetime-local').value).toBe('2026-12-28T10:00')
    })

    it('sends the former time again when nobody knows which one is stored', async () => {
      openChat(ANA, { followUps: [{ id: '1', title: 'Ask', due: at(22, 10) }] })
      editTime()
      fill('datetime-local', '2026-12-28T10:00')
      submit()
      await vi.advanceTimersByTimeAsync(15_000)
      fill('datetime-local', '2026-12-22T10:00')
      submit()
      expect(saves().map(({ followUp }) => followUp)).toEqual([{ id: '1', due: at(28, 10) }, { id: '1', due: at(22, 10) }])
    })

    it('never sends an empty time', async () => {
      openChat(ANA, { followUps: [{ id: '1', title: 'Ask' }] })
      editTime()
      fill('datetime-local', '2026-12-28T10:00')
      submit()
      await vi.advanceTimersByTimeAsync(15_000)
      fill('datetime-local', '')
      submit()
      expect(saves()).toHaveLength(1)
      expect(form().querySelector('[role="alert"]')!.textContent).not.toBe('')
      fill('datetime-local', '2026-12-29T10:00')
      submit()
      expect(saves().at(-1).followUp).toEqual({ id: '1', due: at(29, 10) })
    })

    it('knows the time that was stored while more was typed', async () => {
      openChat(ANA, { followUps: [{ id: '1', title: 'Ask', due: at(23, 18) }] })
      editTime()
      fill('datetime-local', '2026-12-28T10:00')
      submit()
      fill('text', 'Ask again')
      await answer()
      submit()
      expect(saves().at(-1).followUp).toEqual({ id: '1', title: 'Ask again' })
    })

    it.each(['touched', 'untouched'])('closes the form of one that is gone (%s)', async how => {
      const followUps = [{ id: '1', title: 'Ask', due: at(23, 18) }]
      openChat(ANA, { followUps })
      editTime()
      if (how === 'touched') fill('text', 'Ask again')
      ;(root().querySelector('.wa-pro-companion-follow-up input') as HTMLElement).click()
      // It is only gone when it is stored.
      await answer({ success: false, error: 'x' })
      expect(form()).not.toBeNull()
      answerOpen(data(ANA, { followUps: [] }))
      expect(form()).toBeNull()
      openChat(BEN, { followUps: [] })
      openChat(ANA, { followUps })
      expect(form()).toBeNull()
    })

    it('takes a long title and no key that is still down', () => {
      openChat(ANA, { followUps: [{ id: '1', title: 'x'.repeat(300), due: at(23, 18) }] })
      editTime()
      expect((field('text') as any).maxLength).toBe(300)
      press('Cancel')
      press('+ Add')
      expect(key(field('text'), 'Enter', { repeat: true }).defaultPrevented).toBe(true)
      expect(saves()).toEqual([])
    })

    it('gives more lines their height when the form comes back', () => {
      const height = vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.isConnected ? 60 : 0 })
      openChat(ANA, { followUps: [] })
      press('+ Add')
      fill('text', 'one\ntwo')
      openChat(BEN, { followUps: [] })
      openChat(ANA, { followUps: [] })
      expect(field('text').style.height).toBe('62px')
      height.mockRestore()
    })

    it('names somebody who is not stored', () => {
      openChat(ANA, { followUps: [], name: '', phone: '' })
      press('+ Add')
      expect(field('text').placeholder).toBe('Follow up with From WhatsApp')
      companion.show(BEN, '')
      answerOpen(data(BEN, { followUps: [], name: '', phone: '' }))
      press('+ Add')
      expect(field('text').placeholder).toBe('Follow-ups')
      companion.setName(BEN, 'Ben B')
      expect(field('text').placeholder).toBe('Follow up with Ben B')
    })

    it.each(['todolist:create', 'todolist:update'])('does not open a form again without %s', right => {
      const followUps = [{ id: '1', title: 'Ask', due: at(23, 18) }]
      openChat(ANA, { followUps })
      if (right === 'todolist:create') press('+ Add')
      else editTime()
      fill('text', 'started')
      rights[right] = false
      companion.onPanelReady()
      answerOpen(data(ANA, { followUps }))
      expect(form()).toBeNull()
      rights[right] = true
      companion.onPanelReady()
      expect(field('text').value).toBe('started')
    })

    it('does not go on in another session', () => {
      openChat(ANA, { followUps: [] })
      press('+ Add')
      fill('text', 'started')
      answerOpen(data(ANA, { followUps: [], session: 's2' }))
      expect(form()).toBeNull()
    })

    it('completes one and opens it again', async () => {
      const followUps = [{ id: '1', title: 'Ask', due: at(23, 18) }]
      openChat(ANA, { followUps })
      ;(root().querySelector('.wa-pro-companion-follow-up input') as HTMLElement).click()
      expect(rows()).toEqual([])
      await answer()
      press('Undo')
      expect(saves().map(({ followUp }) => followUp)).toEqual([{ id: '1', completed: true }, { id: '1', completed: false }])
    })

    it('shows it again when it was not completed', async () => {
      openChat(ANA, { followUps: [{ id: '1', title: 'Ask' }] })
      ;(root().querySelector('.wa-pro-companion-follow-up input') as HTMLElement).click()
      await answer({ success: false, error: 'x' })
      expect(rows()).toEqual(['AskNo time set'])
      expect(root().textContent).not.toContain('Undo')
    })

    it('opens the to-dos for the time of an automatic one and offers no undo', async () => {
      const open = vi.spyOn(MainUI.getInstance() as MainUI, 'openDrawer').mockImplementation(() => undefined as any)
      openChat(ANA, { followUps: [{ id: '1', title: 'Send', due: at(23, 18), automatic: true }] })
      ;(root().querySelector('.wa-pro-companion-time') as HTMLElement).click()
      expect(open).toHaveBeenCalledWith('todolist')
      expect(form()).toBeNull()
      ;(root().querySelector('.wa-pro-companion-follow-up input') as HTMLElement).click()
      await answer()
      expect(root().textContent).not.toContain('Undo')
    })

    it('offers PRO without the right to see to-dos', () => {
      rights = { contacts: true, 'contacts:update': true }
      openChat(ANA)
      expect(root().querySelector('.wa-pro-companion-follow-up, form')).toBeNull()
      press('See PRO')
      expect(of('MESSAGE_ACTION_LOCKED')).toHaveLength(1)
    })

    it('changes nothing with the right to see only', () => {
      rights = { contacts: true, todolist: true }
      openChat(ANA, { followUps: [{ id: '1', title: 'Ask', due: at(23, 18) }] })
      expect(rows()).toEqual(['Asktoday 18:00'])
      expect(section().querySelector('button')).toBeNull()
      expect((section().querySelector('input') as HTMLInputElement).disabled).toBe(true)
    })

    it('writes the title as text', () => {
      openChat(ANA, { followUps: [{ id: '1', title: '<img src=x onerror=alert(1)>' }] })
      expect(section().querySelector('img')).toBeNull()
    })

    it('shows the next one in the strip while it is collapsed', () => {
      const strip = ChatStripUI.getInstance() as ChatStripUI
      strip.mount(ANA, {} as any)
      openChat(ANA, { followUps: [{ id: '1', title: 'Ask', due: +NOW + 1500 }] })
      const text = () => document.querySelector('.wa-pro-strip-left')!.textContent
      expect(text()).toBe('')
      companion.collapse()
      expect(JSON.stringify((companion as any).data)).not.toContain('Ask')
      expect(text()).toContain('Follow up: today 09:00')
      vi.advanceTimersByTime(3000)
      expect(text()).toContain('Follow up: Overdue')
      expect(document.querySelector('.wa-pro-strip-left .is-urgent')).not.toBeNull()
      companion.show(BEN, 'Ben')
      strip.mount(BEN, {} as any)
      expect(text()).not.toContain('Follow up')
      strip.unmount()
    })
  })

  describe('suggested reply', () => {
    let host: any
    const card = () => root().querySelector('.wa-pro-companion-reply') as HTMLElement
    const act = (name: string) => card().querySelector(`[data-act="${name}"]`) as HTMLButtonElement
    const text = () => card().querySelector('textarea') as HTMLTextAreaElement
    const settle = () => vi.advanceTimersByTimeAsync(0)
    const written = async () => {
      act('write').click()
      await vi.advanceTimersByTimeAsync(1000)
    }

    beforeEach(() => {
      const permissions = PermissionService.getInstance() as PermissionService
      vi.spyOn(permissions, 'has').mockReturnValue(true)
      host = (companion as any).desk.host
      Object.assign(host, {
        hasBotInfo: vi.fn(async () => true), write: vi.fn(async (id: string) => ({ text: `for ${id}`, basis: 'm1' })), fill: vi.fn(async () => undefined),
        send: vi.fn(async () => true), isOpen: vi.fn(async () => true), lastMessage: vi.fn(async () => ({ id: 'm1', mine: false })),
      })
    })

    it('does nothing by itself and names the price', async () => {
      openChat(ANA)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(card().textContent).toContain('Uses 3 AI credits')
      expect(host.write).not.toHaveBeenCalled()
      expect(host.hasBotInfo).not.toHaveBeenCalled()
    })

    it('writes, is changed and is sent once', async () => {
      openChat(ANA)
      act('write').focus()
      await written()
      expect(document.activeElement).toBe(text())
      text().value = 'better'
      text().dispatchEvent(new Event('input', { bubbles: true }))
      const send = act('send')
      send.click()
      send.click()
      await settle()
      expect(host.send.mock.calls).toEqual([[ANA, 'better']])
      expect(card().textContent).toContain('Sent')
      expect(act('send')).toBeNull()
    })

    it('does not send with a double click that began on another button', async () => {
      openChat(ANA)
      act('write').click()
      await settle()
      act('send').click()
      await settle()
      expect(host.send).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1000)
      host.lastMessage.mockResolvedValue({ id: 'm2', mine: false })
      act('send').click()
      await settle()
      expect(act('send').textContent).toBe('Send anyway')
      act('send').click()
      await settle()
      expect(host.send).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1000)
      act('send').click()
      await settle()
      expect(host.send).toHaveBeenCalledTimes(1)
    })

    it('uses no credits with the second click on "send"', async () => {
      openChat(ANA)
      await written()
      act('send').click()
      await settle()
      expect(act('write').textContent).toBe('Write another one')
      act('write').click()
      await settle()
      expect(host.write).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1000)
      act('write').click()
      await settle()
      expect(host.write).toHaveBeenCalledTimes(2)
    })

    it('waits again when one more message comes', async () => {
      openChat(ANA)
      await written()
      for (const id of ['m2', 'm3']) {
        host.lastMessage.mockResolvedValue({ id, mine: false })
        companion.onNewMessage()
        await settle()
        act('send').click()
        await settle()
        expect(act('send').textContent).toBe('Send anyway')
        expect(host.send).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1000)
      }
      act('send').click()
      await settle()
      expect(host.send).toHaveBeenCalledTimes(1)
    })

    it('always says that it is not clear whether it was sent', async () => {
      host.send.mockResolvedValue(false)
      host.fill.mockResolvedValue('aiDraftOccupied')
      openChat(ANA)
      await written()
      act('send').click()
      await vi.advanceTimersByTimeAsync(1000)
      act('fill').click()
      await settle()
      expect(card().textContent).toContain('It is not clear whether this was sent')
      expect(card().querySelector('.wa-pro-companion-reply-notice')!.textContent!.split('\n')).toHaveLength(2)
    })

    it('offers no "send" after the text was put into the message box', async () => {
      openChat(ANA)
      await written()
      act('fill').click()
      await settle()
      expect(act('send')).toBeNull()
      text().value = 'other'
      text().dispatchEvent(new Event('input', { bubbles: true }))
      expect(act('send')).toBeNull()
    })

    it('asks at the first click before it replaces what was changed after filling in', async () => {
      openChat(ANA)
      await written()
      act('fill').click()
      await vi.advanceTimersByTimeAsync(1000)
      text().value = 'my own words'
      text().dispatchEvent(new Event('input', { bubbles: true }))
      act('write').focus()
      act('write').click()
      expect(act('keep')).not.toBeNull()
      expect(document.activeElement).toBe(act('keep'))
      expect(host.write).toHaveBeenCalledTimes(1)
      act('keep').click()
      expect(text().value).toBe('my own words')
    })

    it('offers no "send" and says to look first when the text can be in the message box', async () => {
      host.fill.mockResolvedValue('unclear')
      openChat(ANA)
      await written()
      act('fill').click()
      await settle()
      expect(act('send')).toBeNull()
      expect(act('fill').disabled).toBe(false)
      expect(card().textContent).toContain('Look there first')
      host.lastMessage.mockResolvedValue({ id: 'own', mine: true })
      companion.onNewMessage()
      await settle()
      expect(text().value).toBe('for ana@c.us')
      expect(act('send')).toBeNull()
    })

    it('cannot be changed while it is sent, also after another chat was open', async () => {
      host.send.mockReturnValue(new Promise(() => undefined))
      openChat(ANA)
      await written()
      expect(text().readOnly).toBe(false)
      act('send').click()
      await settle()
      openChat(BEN)
      openChat(ANA)
      expect(text().readOnly).toBe(true)
    })

    it('names the price wherever it writes, and leads to the settings with the text still there', async () => {
      openChat(ANA)
      await written()
      expect(card().textContent).toContain('Uses 3 AI credits')
      expect(text().dir).toBe('auto')
      host.hasBotInfo.mockResolvedValue(false)
      await written()
      expect(text().value).toBe('for ana@c.us')
      expect(act('setup')).not.toBeNull()
      act('send').click()
      await settle()
      expect(card().textContent).toContain('Uses 3 AI credits')
    })

    it('puts it into the message box once with a double click', async () => {
      openChat(ANA)
      await written()
      act('fill').click()
      await settle()
      act('fill').click()
      await settle()
      expect(host.fill).toHaveBeenCalledTimes(1)
    })

    it('offers no "send" while it fills in', async () => {
      let done!: (problem?: string) => void
      host.fill.mockReturnValue(new Promise(resolve => { done = resolve }))
      openChat(ANA)
      await written()
      act('fill').focus()
      act('fill').click()
      expect(['send', 'fill', 'write'].map(name => act(name).disabled)).toEqual([true, true, true])
      expect(document.activeElement).toBe(text())
      text().value = ''
      text().dispatchEvent(new Event('input', { bubbles: true }))
      text().value = 'x'
      text().dispatchEvent(new Event('input', { bubbles: true }))
      expect(act('send').disabled).toBe(true)
      done('aiDraftOccupied')
      await settle()
      expect(['send', 'fill', 'write'].map(name => act(name).disabled)).toEqual([false, false, false])
    })

    it('waits no longer for a panel that has started again', async () => {
      host.write.mockReturnValue(new Promise(() => undefined))
      openChat(ANA)
      act('write').click()
      await settle()
      expect(card().textContent).toContain('Writing')
      companion.onPanelStarted()
      await settle()
      expect(card().textContent).toContain('No reply could be written')
      expect(act('write')).not.toBeNull()
    })

    it('asks before it replaces a changed text', async () => {
      openChat(ANA)
      await written()
      text().value = 'mine'
      text().dispatchEvent(new Event('input', { bubbles: true }))
      act('write').focus()
      act('write').click()
      expect(card().textContent).toContain('This replaces the text that you have changed.')
      expect(document.activeElement).toBe(act('keep'))
      act('write').click()
      await vi.advanceTimersByTimeAsync(1000)
      expect(host.write).toHaveBeenCalledTimes(1)
      act('keep').click()
      expect(card().textContent).not.toContain('This replaces')
      expect([text().value, act('send').textContent]).toEqual(['mine', 'Send'])
      await vi.advanceTimersByTimeAsync(1000)
      act('write').click()
      await vi.advanceTimersByTimeAsync(1000)
      act('write').click()
      await settle()
      expect(host.write).toHaveBeenCalledTimes(2)
      expect(text().value).toBe('for ana@c.us')
    })

    it('does not give "send" the focus, so that a key that is held down does not send', async () => {
      openChat(ANA)
      await written()
      act('send').focus()
      host.lastMessage.mockResolvedValue({ id: 'm2', mine: false })
      companion.onNewMessage()
      await settle()
      expect(act('send').textContent).toBe('Send anyway')
      expect(document.activeElement).toBe(text())
    })

    it('does not send with Enter in the text', async () => {
      openChat(ANA)
      await written()
      key(text(), 'Enter')
      key(text(), 'Enter', { ctrlKey: true })
      await settle()
      expect(host.send).not.toHaveBeenCalled()
    })

    it('sends no empty text', async () => {
      openChat(ANA)
      await written()
      text().value = '  '
      text().dispatchEvent(new Event('input', { bubbles: true }))
      expect(act('send').disabled && act('fill').disabled).toBe(true)
      text().value = 'x'
      text().dispatchEvent(new Event('input', { bubbles: true }))
      expect(act('send').disabled).toBe(false)
    })

    it('never shows the text of one customer to another, over many fast changes', async () => {
      const waiting: Array<() => void> = []
      host.write.mockImplementation((id: string) => new Promise(resolve => waiting.push(() => resolve({ text: `for ${id}`, basis: 'm1' }))))
      const chats = Array.from({ length: 20 }, (_, i) => `person${i}@c.us`)
      for (const id of chats) {
        openChat(id)
        act('write').click()
        await settle()
      }
      waiting.reverse().forEach(done => done())
      await vi.advanceTimersByTimeAsync(1000)
      for (const id of chats) {
        openChat(id)
        expect(text().value).toBe(`for ${id}`)
      }
      await vi.advanceTimersByTimeAsync(1000)
      act('send').click()
      await settle()
      expect(host.send.mock.calls).toEqual([['person19@c.us', 'for person19@c.us']])
      expect(host.write).toHaveBeenCalledTimes(20)
    })

    it('keeps the place in the text when a new message comes', async () => {
      openChat(ANA)
      await written()
      const box = text()
      box.focus()
      box.setSelectionRange(2, 2)
      host.lastMessage.mockResolvedValue({ id: 'm2', mine: false })
      companion.onNewMessage()
      await settle()
      expect(card().textContent).toContain('There is a new message')
      expect(text()).toBe(box)
      expect([document.activeElement, box.selectionStart]).toEqual([box, 2])
    })

    it('forgets the texts when the panel is covered', async () => {
      openChat(ANA)
      await written()
      companion.onPanelCovered()
      expect(root().textContent).not.toContain('for ana')
      companion.onPanelReady()
      answerOpen(data(ANA))
      expect(text()).toBeNull()
    })

    it('leads to the settings without the business details', async () => {
      host.hasBotInfo.mockResolvedValue(false)
      openChat(ANA)
      act('write').click()
      await settle()
      const posted = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined)
      act('setup').click()
      expect(posted.mock.calls[0][0]).toMatchObject({ type: 'OPEN_SETTINGS' })
      posted.mockRestore()
      expect(host.write).not.toHaveBeenCalled()
    })

    it('is not there for groups, blocked people and without the right', () => {
      openChat('1@g.us')
      expect(card()).toBeNull()
      openChat(BEN, { blocked: true })
      expect(card()).toBeNull()
      answerOpen(data(BEN))
      expect(card()).not.toBeNull()
      vi.mocked(PermissionService.getInstance().has).mockImplementation(name => name !== 'smartReply')
      openChat(ANA)
      expect(card()).toBeNull()
    })
  })
})
