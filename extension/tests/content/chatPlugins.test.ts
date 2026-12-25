import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActiveChatService } from '../../content/services/ActiveChatService'
import { chatPlugins } from '../../content/services/chatPlugins'
import { MoreDetails } from '../../content/services/chatCompanion/MoreDetails'
import { PluginCards, rowsOf } from '../../content/services/chatCompanion/PluginCards'
import { contentI18n } from '../../content/services/i18nService'
import { PluginManager } from '../../content/services/smartReply/managers/PluginManager'
import { ChatStripUI } from '../../content/services/ui/ChatStripUI'
import { Singleton } from '../../content/utils/Singleton'

const ANA = 'ana@c.us'
const settle = () => new Promise(resolve => setTimeout(resolve))

beforeEach(() => contentI18n.setLanguage('en'))
afterEach(() => {
  vi.restoreAllMocks()
  chatPlugins.forget()
  document.body.replaceChildren()
})

describe('plugin cards', () => {
  const show = (content: any) => {
    chatPlugins.set(ANA, [{ id: 'crm', name: 'CRM', content }])
    return new PluginCards(ANA).element
  }
  const button = (card: HTMLElement, text: string) => [...card.querySelectorAll('button')].find(node => node.textContent === text)!

  it('shows an object as rows, with nested values', () => {
    expect(rowsOf({ stage: 'open', owner: { name: 'Mei' }, orders: [{ total: 0 }, null], none: {} })).toEqual([
      ['stage', 'open'], ['owner · name', 'Mei'], ['orders · 1 · total', '0'], ['orders · 2', '–'],
    ])
    const card = show({ name: 'Lead', content: { stage: '<b>open</b>' } })
    expect([...card.querySelectorAll('h3, strong, dt, dd')].map(node => node.textContent)).toEqual(['CRM', 'Lead', 'stage', '<b>open</b>'])
    expect(show({ content: Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`k${i}`, i])) }).textContent).toContain('+10')
  })

  it('shows text as text, zero, and that there is nothing', () => {
    expect(show({ content: '<b>x</b>' }).querySelector('.wa-pro-companion-plugin-text')!.textContent).toBe('<b>x</b>')
    expect(show({ content: 0 }).querySelector('.wa-pro-companion-plugin-text')!.textContent).toBe('0')
    for (const empty of [undefined, { content: '' }, { content: {} }]) expect(show(empty).textContent).toContain('Nothing found')
    expect(show({ name: 'Lead' }).textContent).not.toContain('Nothing found')
  })

  it('limits what it shows, and one broken answer does not stop the others', () => {
    let deep: any = 'end'
    for (let i = 0; i < 20_000; i++) deep = { a: deep }
    expect(rowsOf(deep)).toEqual([[Array(10).fill('a').join(' · '), '…']])
    const card = show({ content: { long: 'x'.repeat(5000) } })
    expect(card.querySelector('dd')!.textContent).toHaveLength(2001)
    expect(show({ content: 'x'.repeat(5000) }).querySelector('.wa-pro-companion-plugin-text')!.textContent).toHaveLength(2001)

    const broken = { get content() { throw new Error('broken') } }
    chatPlugins.set(ANA, [{ id: 'a', name: 'A', content: broken }, { id: 'b', name: 'B', content: { content: 'fine' } }])
    const { element } = new PluginCards(ANA)
    expect(element.textContent).toContain('This could not be shown.')
    expect(element.textContent).toContain('fine')
  })

  it('opens web links only', () => {
    expect(show({ link: 'https://crm.example' }).querySelector('a')!.rel).toBe('noopener noreferrer')
    expect(show({ link: 'javascript:alert(1)' }).querySelector('a')).toBeNull()
  })

  it('syncs the contact, shows why not, and goes on after it was built again', async () => {
    const answers: any[] = []
    const syncs = new Map<string, Promise<void>>()
    chatPlugins.connect({
      sync: id => {
        if (!syncs.has(id)) syncs.set(id, new Promise<void>((resolve, reject) => answers.push({ resolve, reject })).finally(() => syncs.delete(id)))
        return syncs.get(id)!
      },
      isSyncing: id => syncs.has(id),
      clear: () => undefined,
      load: () => undefined,
      remove: () => undefined,
    })
    const first = button(show({ sync: true }), 'Sync')
    const press = (repeat: boolean, key = 'Enter') => first.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, cancelable: true }))
    // The browser makes a click of each one that is not prevented.
    expect([press(false), press(true), press(true, 'Tab')]).toEqual([true, false, true])
    first.click()
    const again = new PluginCards(ANA).element
    expect(button(again, 'Syncing…').getAttribute('aria-disabled')).toBe('true')
    answers[0].reject(new Error('Several contacts match'))
    await settle()
    expect(again.querySelector('[role="alert"]')!.textContent).toBe('Several contacts match')
    button(again, 'Sync').click()
    expect(again.querySelector('[role="alert"]')!.textContent).toBe('')
    answers[1].resolve()
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(0)
    // Not a second time by a double click.
    button(again, 'Synced').click()
    expect(answers).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(2000)
    vi.useRealTimers()
    button(again, 'Sync').click()
    expect(answers).toHaveLength(3)
    answers[2].reject(new Error(''))
    await settle()
    expect(again.querySelector('[role="alert"]')!.textContent).toBe('Not synced.')
  })

  it('belongs to one chat', () => {
    chatPlugins.set(ANA, [{ id: 'crm', name: 'CRM' }])
    expect(new PluginCards('ben@c.us').element.childElementCount).toBe(0)
  })
})

describe('the plugins of the open chat', () => {
  // The tests above put something else in the place of the manager.
  beforeEach(() => { (Singleton as any).instances = new Map() })

  const plugins = { enabledPlugins: [{ id: 'crm', name: 'CRM', content: { content: 'x' } }] }

  it('come back with a new strip without asking again, and are asked for again once they were forgotten', async () => {
    document.body.innerHTML = '<div id="main"><header></header></div>'
    const manager = PluginManager.getInstance()
    const ask = vi.spyOn(manager, 'getEnabledPluginsFromIframe').mockResolvedValue(plugins)
    const strip = ChatStripUI.getInstance()
    const badges = () => document.querySelectorAll('.wa-plugin-badge').length
    manager.initialize(ANA)
    strip.mount(ANA, undefined)
    manager.restorePlugins(ANA)
    manager.restorePlugins(ANA)
    await settle()
    expect([ask.mock.calls.length, badges()]).toEqual([1, 1])

    strip.unmount()
    strip.mount(ANA, undefined)
    expect(badges()).toBe(0)
    manager.restorePlugins(ANA)
    manager.restorePlugins(ANA)
    expect([ask.mock.calls.length, badges()]).toEqual([1, 1])
    manager.restorePlugins('ben@c.us')
    expect(ask).toHaveBeenCalledTimes(1)

    manager.clearAllPlugins()
    expect(chatPlugins.get(ANA)).toBeUndefined()
    manager.restorePlugins(ANA)
    await settle()
    expect([ask.mock.calls.length, badges()]).toEqual([2, 1])

    // The chat tells itself again, for example after the settings were open.
    strip.unmount()
    const chats = ActiveChatService.getInstance() as any
    chats.currentActiveChatId = ANA
    chats.handleActiveChatChange(ANA, {}, {})
    expect(badges()).toBe(1)
    strip.unmount()
  })

  it('are cleared with their badges, and one that is not used any more goes alone', async () => {
    document.body.innerHTML = '<div id="main"><header></header></div>'
    const manager = PluginManager.getInstance()
    const two = { enabledPlugins: [...plugins.enabledPlugins, { id: 'crm-2', name: 'Second', content: { content: 'y' } }] }
    const ask = vi.spyOn(manager, 'getEnabledPluginsFromIframe').mockResolvedValue(two)
    const strip = ChatStripUI.getInstance()
    const badges = () => [...document.querySelectorAll('.wa-plugin-badge')].map(node => node.textContent)
    manager.initialize(ANA)
    strip.mount(ANA, undefined)
    await manager.displayPluginsInChat()
    expect(badges()).toEqual(['CRM', 'Second'])
    chatPlugins.keep(ANA, ['crm-2'])
    expect([badges(), chatPlugins.get(ANA)!.map(({ id }) => id)]).toEqual([['Second'], ['crm-2']])
    chatPlugins.clear()
    expect([badges(), chatPlugins.get(ANA)]).toEqual([[], undefined])
    chatPlugins.reload(ANA)
    await settle()
    expect([badges(), ask.mock.calls.length]).toEqual([['CRM', 'Second'], 2])
    // The manager still knows the chat before.
    chatPlugins.reload('ben@c.us')
    await settle()
    expect([badges(), ask.mock.calls.length]).toEqual([[], 2])
    strip.unmount()
  })

  it('are asked for again when they could not be read', async () => {
    const manager = PluginManager.getInstance()
    manager.clearAllPlugins()
    const ask = vi.spyOn(manager, 'getEnabledPluginsFromIframe').mockRejectedValueOnce(new Error('Timeout')).mockResolvedValue(plugins)
    manager.initialize(ANA)
    manager.restorePlugins(ANA)
    await settle()
    manager.restorePlugins(ANA)
    await settle()
    expect(ask).toHaveBeenCalledTimes(2)
    expect(chatPlugins.get(ANA)).toHaveLength(1)
  })
})

describe('more details', () => {
  const rows = (details: MoreDetails) => [...details.element.querySelectorAll('dt, dd')].map(node => node.textContent)

  it('shows only what is filled in, and a contract that ends soon also when folded', () => {
    const details = new MoreDetails(false, () => undefined)
    details.update({})
    expect(details.element.hidden).toBe(true)
    details.update({ email: 'a@example.com', language: 'zh', birthday: '1990-03-14', contractEnd: Date.now() })
    expect(details.element.hidden).toBe(false)
    expect(details.element.open).toBe(false)
    expect(rows(details)).toEqual(['Email', 'a@example.com', 'Language', 'Chinese', 'Birthday', 'March 14', 'Contract end', expect.any(String)])
    expect(details.element.querySelector('summary .is-urgent')!.textContent).toBe('Contract ends today')
    for (const [birthday, text] of [
      ['1990-03-14T00:00:00Z', 'March 14'], ['1990-03-14T23:30:00-08:00', 'March 14'], ['1990-03-14 10:00', 'March 14'],
      ['1990-02-30', '1990-02-30'], ['1990-13-01', '1990-13-01'], ['room 5', 'room 5'], ['1990-03-145', '1990-03-145'], ['5', '5'],
    ]) {
      details.update({ birthday })
      expect(rows(details)).toEqual(['Birthday', text])
    }
    details.update({ language: 'not a code', birthday: 'spring', contractEnd: new Date(2090, 0, 1).getTime() })
    expect(rows(details).slice(0, 4)).toEqual(['Language', 'not a code', 'Birthday', 'spring'])
    expect(details.element.querySelector('.wa-pro-companion-more-contract')!.textContent).toBe('')
  })
})
