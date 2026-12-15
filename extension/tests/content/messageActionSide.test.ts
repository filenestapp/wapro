import { describe, expect, it } from 'vitest'
import { isOutgoingMessage } from '../../content/services/chatMessage/ChatMessageObserverUI'

const withRect = (el: HTMLElement, left: number, width: number) => {
  el.getBoundingClientRect = () => ({ left, width, top: 0, height: 30, right: left + width, bottom: 30, x: left, y: 0, toJSON: () => ({}) }) as DOMRect
  return el
}

describe('message action bar side', () => {
  it('uses WhatsApp markers when they exist', () => {
    const row = document.createElement('div')
    row.innerHTML = '<div class="message-out"></div>'
    expect(isOutgoingMessage(row, document.createElement('div'), 'abc')).toBe(true)
    expect(isOutgoingMessage(document.createElement('div'), document.createElement('div'), 'true_1@c.us_X')).toBe(true)
    expect(isOutgoingMessage(document.createElement('div'), document.createElement('div'), 'false_1@c.us_X')).toBe(false)
  })

  it('falls back to where the bubble sits in its row', () => {
    const row = withRect(document.createElement('div'), 500, 900)
    expect(isOutgoingMessage(row, withRect(document.createElement('div'), 1160, 210), '8B4DB')).toBe(true)
    expect(isOutgoingMessage(row, withRect(document.createElement('div'), 520, 300), '8B4DB')).toBe(false)
  })
})
