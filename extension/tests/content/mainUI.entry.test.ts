import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MainUI, findNavRailAnchor, findWhatsAppNavRail } from '../../content/services/ui/MainUI'
import { Singleton } from '../../content/utils/Singleton'

type Rect = { left: number; top: number; width: number; height: number }

const setRect = (el: Element, rect: Rect) => {
  ;(el as HTMLElement).getBoundingClientRect = () =>
    ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect
}

/** A WhatsApp-like left rail: five buttons at the top, settings and profile at the bottom. */
const buildRail = () => {
  const rail = document.createElement('header')
  setRect(rail, { left: 0, top: 0, width: 64, height: 800 })
  const top = document.createElement('div')
  const ids = ['chats', 'calls', 'status', 'channels', 'communities']
  ids.forEach((id, i) => {
    const item = document.createElement('div')
    item.dataset.item = id
    const button = document.createElement('button')
    setRect(button, { left: 12, top: 12 + i * 52, width: 40, height: 40 })
    item.appendChild(button)
    top.appendChild(item)
  })
  const bottom = document.createElement('div')
  const settings = document.createElement('button')
  setRect(settings, { left: 12, top: 700, width: 40, height: 40 })
  bottom.appendChild(settings)
  rail.appendChild(top)
  rail.appendChild(bottom)
  document.body.appendChild(rail)
  return { rail, top, firstButton: top.querySelector('button') as HTMLElement }
}

describe('WA Pro entry in the left nav rail', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    ;(Singleton as any).instances = new Map()
    document.body.innerHTML = ''
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })
    Object.defineProperty(window, 'location', {
      value: new URL('https://web.whatsapp.com/'),
      configurable: true,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    delete (document as any).elementsFromPoint
  })

  it('finds the rail by shape and anchors after the last top item', () => {
    const { rail, top, firstButton } = buildRail()
    ;(document as any).elementsFromPoint = vi.fn(() => [firstButton])

    expect(findWhatsAppNavRail()).toBe(rail)
    const anchor = findNavRailAnchor(rail)
    expect(anchor).toBe(top.lastElementChild)
    expect((anchor as HTMLElement).dataset.item).toBe('communities')
  })

  it('places the tile after the communities item, not in the floating fallback', () => {
    const { top, firstButton } = buildRail()
    ;(document as any).elementsFromPoint = vi.fn(() => [firstButton])

    const ui = MainUI.getInstance() as MainUI
    ui.createEntry()

    const slot = top.querySelector('.wa-pro-rail-slot') as HTMLElement
    expect(slot).not.toBeNull()
    expect(slot.previousElementSibling?.getAttribute('data-item')).toBe('communities')
    expect(slot.querySelector('.wa-pro-rail-tile')?.classList.contains('is-floating')).toBe(false)
  })

  it('falls back to a floating tile when no rail is found, then moves into the rail', () => {
    ;(document as any).elementsFromPoint = vi.fn(() => [])
    const ui = MainUI.getInstance() as MainUI
    ui.createEntry()

    const tile = document.querySelector('.wa-pro-rail-tile') as HTMLElement
    expect(tile.classList.contains('is-floating')).toBe(true)
    expect(tile.parentElement).toBe(document.body)

    const { top, firstButton } = buildRail()
    ;(document as any).elementsFromPoint = vi.fn(() => [firstButton])
    vi.advanceTimersByTime(2100)

    expect(tile.classList.contains('is-floating')).toBe(false)
    expect(top.contains(tile)).toBe(true)
  })

  it('shows to-dos on the badge, overdue first', () => {
    ;(document as any).elementsFromPoint = vi.fn(() => [])
    const ui = MainUI.getInstance() as MainUI
    ui.createEntry()
    const badge = document.querySelector('.wa-pro-badge') as HTMLElement

    ui.updateTodoBadge(0, 0)
    expect(badge.classList.contains('is-visible')).toBe(false)

    ui.updateTodoBadge(5, 0)
    expect(badge.textContent).toBe('5')
    expect(badge.classList.contains('is-late')).toBe(false)

    ui.updateTodoBadge(5, 2)
    expect(badge.textContent).toBe('2')
    expect(badge.classList.contains('is-late')).toBe(true)
  })

  it('keeps the auto-reply switch and the tile status in step', async () => {
    ;(document as any).elementsFromPoint = vi.fn(() => [])
    const ui = MainUI.getInstance() as MainUI
    ui.createEntry()
    const tile = document.querySelector('.wa-pro-rail-tile') as HTMLElement
    const sw = ui.getAutoReplySwitch()
    vi.spyOn(ui, 'sendToIframe').mockImplementation((m: any) => m)

    expect(sw.getAttribute('role')).toBe('switch')
    expect(sw.getAttribute('aria-checked')).toBe('false')

    sw.click()
    await Promise.resolve()

    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(tile.classList.contains('is-auto-on')).toBe(true)
    expect(ui.sendToIframe).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'AUTO_REPLY_TOGGLE_CHANGED', payload: { enabled: true } }),
    )
  })

  it('leaves room beside the drawer in a narrow window', () => {
    // jsdom drops min(), so read what is set.
    const minWidth = vi.spyOn(CSSStyleDeclaration.prototype, 'minWidth', 'set')
    const ui = MainUI.getInstance() as MainUI
    ui.createDrawer()
    expect(minWidth).toHaveBeenCalledWith('min(950px, 90vw)')
    minWidth.mockRestore()
    ui.destroyDrawer()
  })
})
