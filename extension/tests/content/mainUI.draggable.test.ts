import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MainUI } from '../../content/services/ui/MainUI'
import { Singleton } from '../../content/utils/Singleton'

const dispatchPointer = (
  target: EventTarget,
  type: string,
  init: MouseEventInit & { pointerId?: number } = {},
) => {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? 0,
      button: init.button ?? 0,
    }) as Event,
  )
}

describe('MainUI draggable menu bar', () => {
  beforeEach(() => {
    ;(Singleton as any).instances = new Map()
    document.body.innerHTML = ''
    window.localStorage.clear()
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })
    Object.defineProperty(window, 'location', {
      value: new URL('https://web.whatsapp.com/'),
      configurable: true,
    })
  })

  it('moves the menu bar vertically along the right edge and suppresses the accidental click', () => {
    const ui = MainUI.getInstance() as MainUI
    ui.createMenuBar()

    const menuBar = document.getElementById('wa-plus-menu-bar') as HTMLDivElement
    const firstMenuItem = menuBar.querySelector('.wa-plus-menu-item') as HTMLButtonElement
    const openDrawerSpy = vi.spyOn(ui, 'openDrawerWithPage')

    Object.defineProperty(menuBar, 'getBoundingClientRect', {
      value: () => ({ left: 900, top: 6, width: 250, height: 48, right: 1150, bottom: 54 }),
      configurable: true,
    })

    dispatchPointer(firstMenuItem, 'pointerdown', { clientX: 930, clientY: 25 })
    dispatchPointer(document, 'pointermove', { clientX: 760, clientY: 135 })
    dispatchPointer(document, 'pointerup', { clientX: 760, clientY: 135 })
    firstMenuItem.click()

    expect(menuBar.style.top).toBe('116px')
    expect(menuBar.style.right).toBe('12px')
    expect(menuBar.style.left).toBe('auto')
    expect(JSON.parse(window.localStorage.getItem('wa-plus-menu-bar-position-v1') || '{}')).toEqual({
      top: 116,
    })
    expect(openDrawerSpy).not.toHaveBeenCalled()
  })

  it('uses a vertical layout that collapses upward and expands downward', () => {
    const ui = MainUI.getInstance() as MainUI
    ui.createMenuBar()

    const menuBar = document.getElementById('wa-plus-menu-bar') as HTMLDivElement
    const controls = menuBar.firstElementChild as HTMLDivElement
    const menuItems = menuBar.lastElementChild as HTMLDivElement
    const toggle = controls.firstElementChild as HTMLButtonElement

    expect(getComputedStyle(menuBar).flexDirection).toBe('column')
    expect(controls.classList.contains('wa-plus-menu-controls')).toBe(true)
    expect(menuItems.id).toBe('wa-plus-menu-items')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    toggle.click()

    expect(menuBar.classList.contains('collapsed')).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps a saved menu position visible after the desktop viewport is resized', () => {
    const ui = MainUI.getInstance() as MainUI
    ui.createMenuBar()

    const menuBar = document.getElementById('wa-plus-menu-bar') as HTMLDivElement
    menuBar.style.top = '500px'
    Object.defineProperty(menuBar, 'getBoundingClientRect', {
      value: () => ({ left: 1138, top: 500, width: 50, height: 320, right: 1188, bottom: 820 }),
      configurable: true,
    })
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })

    ui.handleWindowResize()

    expect(menuBar.style.top).toBe('268px')
    expect(menuBar.style.right).toBe('12px')
  })
})
