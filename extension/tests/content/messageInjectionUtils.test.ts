import { describe, expect, it } from 'vitest'
import { findMessageFunctionInsertionPoint } from '../../content/services/chatMessage/utils/MessageInsertionPoint.mjs'
import {
  findMessageLikeAncestor,
  isWAPlusMessageFunctionElement,
} from '../../content/services/chatMessage/utils/MessageMutationDetection.mjs'
import { createScrollAnchorState } from '../../content/services/chatMessage/utils/ScrollAnchorCompensation.mjs'

describe('message injection utilities', () => {
  it('waits for the owned message bubble instead of using the full-width row', () => {
    const message = document.createElement('div')
    message.dataset.id = 'message-1'

    expect(findMessageFunctionInsertionPoint(message)).toBeNull()

    const bubble = document.createElement('div')
    bubble.dataset.testid = 'msg-container'
    message.appendChild(bubble)

    expect(findMessageFunctionInsertionPoint(message)).toBe(bubble)
  })

  it('finds the owning message row for a late-rendered child', () => {
    const message = document.createElement('div')
    message.dataset.id = 'message-1'
    const content = document.createElement('div')
    message.appendChild(content)

    expect(findMessageLikeAncestor(content)).toBe(message)
  })

  it('does not treat extension controls as a WhatsApp message mutation', () => {
    const controls = document.createElement('div')
    controls.className = 'wa-plus-message-functions'
    const button = document.createElement('button')
    controls.appendChild(button)

    expect(isWAPlusMessageFunctionElement(button)).toBe(true)
    expect(findMessageLikeAncestor(button)).toBeNull()
  })

  it('preserves the visible anchor during ordinary history loading', () => {
    const container = document.createElement('div')
    const message = document.createElement('div')
    Object.defineProperty(container, 'getBoundingClientRect', {
      value: () => ({ top: 100, height: 500 }),
    })
    Object.defineProperty(message, 'getBoundingClientRect', {
      value: () => ({ top: 260, bottom: 320 }),
    })

    const anchorState = createScrollAnchorState(container, [message])

    expect(anchorState.active).toBe(true)
    expect(anchorState.anchor).toBe(message)
    expect(anchorState.beforeTop).toBe(260)
  })
})
