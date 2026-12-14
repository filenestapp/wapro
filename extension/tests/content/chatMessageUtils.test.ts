import { describe, it, expect } from 'vitest'

// ---- MessageMutationDetection ----

const elementHasClassToken = (element: any, token: string): boolean => {
  const className = element?.className
  if (typeof className === 'string') return className.includes(token)
  if (className?.baseVal && typeof className.baseVal === 'string') return className.baseVal.includes(token)
  return false
}

const isMessageLikeElement = (element: any): boolean => {
  if (!element) return false
  if (element.classList?.contains?.('wa-plus-message-functions') || element.closest?.('.wa-plus-message-functions')) return false
  if (element.getAttribute?.('data-id') || element.getAttribute?.('data-message-id')) return true
  if (elementHasClassToken(element, 'message-in') || elementHasClassToken(element, 'message-out')) return true
  return Boolean(element.querySelector?.('[data-id], [data-message-id], [class*="message-in"], [class*="message-out"]'))
}

// ---- MessageFunctionInjectionState ----

const messageHasFunctionButtons = (el: any) => !!el?.querySelector?.('.wa-plus-message-functions')

const shouldInjectMessageFunctions = (rawId: string, processedMessages: Set<string>, messageElement: any) => {
  if (!rawId) return false
  if (messageHasFunctionButtons(messageElement)) return false
  return true
}

// ---- MessageInsertionPoint ----

const findMessageFunctionInsertionPoint = (messageContainer: any) => {
  if (!messageContainer) return null
  const messageIdElement = messageContainer.getAttribute?.('data-id') || messageContainer.getAttribute?.('data-message-id')
    ? messageContainer
    : messageContainer.querySelector?.('[data-id], [data-message-id]')
  if (messageIdElement) {
    const containers = Array.from(messageIdElement.querySelectorAll?.('div[data-testid="msg-container"]') || []) as any[]
    const ownedContainer = containers.find((container) => {
      const owner = container?.closest?.('[data-id], [data-message-id]')
      return !owner || owner === messageIdElement
    })
    if (ownedContainer) return ownedContainer

    const singleContainer = messageIdElement.querySelector?.('div[data-testid="msg-container"]')
    if (singleContainer && !singleContainer.closest) return singleContainer

    return null
  }
  for (const selector of ['[class*="message-in"]', '[class*="message-out"]']) {
    const element = messageContainer.querySelector?.(selector)
    if (element) return element
  }
  if (elementHasClassToken(messageContainer, 'message-in') || elementHasClassToken(messageContainer, 'message-out')) {
    return messageContainer
  }
  return null
}

// ---- FieldDependencySync ----

const getFieldKey = (field: any) => field?.originalKey || field?.key || ''

const getDependentFieldUpdates = (changedKey: string, changedValue: string, fields: any[]) => {
  return (fields || [])
    .filter(field => field?.dependsOn === changedKey && field?.valuesByDependency)
    .map(field => ({
      key: getFieldKey(field),
      value: field.valuesByDependency[changedValue] ?? '',
    }))
}

// ---- ScrollAnchorCompensation ----

const shouldPreserveBottomScroll = (container: any, bottomThreshold = 24) => {
  if (!container) return false
  const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight
  return distanceFromBottom <= bottomThreshold
}

const calculateScrollAnchorAdjustment = (beforeTop: number, afterTop: number) => {
  if (!Number.isFinite(beforeTop) || !Number.isFinite(afterTop)) return 0
  return afterTop - beforeTop
}

const isLikelySearchFocusedMessage = (message: any) => {
  if (!message) return false
  const className = typeof message.className === 'string' ? message.className : ''
  if (/highlight|selected|focus|search/i.test(className)) return true
  if (message.getAttribute?.('aria-selected') === 'true') return true
  return Boolean(message.querySelector?.([
    '[aria-selected="true"]', '[data-focus="true"]', '[data-focused="true"]',
    '[data-search-highlight]', '[class*="highlight"]', '[class*="selected"]',
    '[class*="focus"]', '[class*="search"]',
  ].join(',')))
}

// ---- Tests ----

describe('elementHasClassToken', () => {
  it('detects token in string className', () => {
    expect(elementHasClassToken({ className: 'message-in focusable' }, 'message-in')).toBe(true)
  })

  it('returns false when token not present', () => {
    expect(elementHasClassToken({ className: 'search-result' }, 'message-in')).toBe(false)
  })

  it('handles SVG elements with baseVal', () => {
    expect(elementHasClassToken({ className: { baseVal: 'message-out' } }, 'message-out')).toBe(true)
  })

  it('returns false for null element', () => {
    expect(elementHasClassToken(null, 'message-in')).toBe(false)
  })

  it('returns false for element without className', () => {
    expect(elementHasClassToken({}, 'message-in')).toBe(false)
  })
})

describe('isMessageLikeElement', () => {
  const makeElement = (attrs: Record<string, string>, className: string, querySelectorResult: any = null) => ({
    getAttribute: (name: string) => attrs[name] || null,
    className,
    querySelector: () => querySelectorResult,
    classList: { contains: (name: string) => className.includes(name) },
    closest: () => null,
  })

  it('returns true for element with data-id', () => {
    expect(isMessageLikeElement(makeElement({ 'data-id': 'msg_123' }, ''))).toBe(true)
  })

  it('returns true for element with data-message-id', () => {
    expect(isMessageLikeElement(makeElement({ 'data-message-id': 'msg_456' }, ''))).toBe(true)
  })

  it('returns true for element with message-in class', () => {
    expect(isMessageLikeElement(makeElement({}, 'message-in focusable'))).toBe(true)
  })

  it('returns true for element with message-out class', () => {
    expect(isMessageLikeElement(makeElement({}, 'message-out'))).toBe(true)
  })

  it('returns true for element with nested data-id child', () => {
    expect(isMessageLikeElement(makeElement({}, 'wrapper', {}))).toBe(true)
  })

  it('returns false for unrelated element', () => {
    expect(isMessageLikeElement(makeElement({}, 'search-result', null))).toBe(false)
  })

  it('returns false for null', () => {
    expect(isMessageLikeElement(null)).toBe(false)
  })

  it('returns false for wa-plus injected buttons', () => {
    const el = {
      getAttribute: () => 'msg-1',
      className: 'wa-plus-message-functions',
      querySelector: () => null,
      classList: { contains: (name: string) => name === 'wa-plus-message-functions' },
      closest: (selector: string) => selector === '.wa-plus-message-functions' ? {} : null,
    }
    expect(isMessageLikeElement(el)).toBe(false)
  })
})

describe('shouldInjectMessageFunctions', () => {
  const noButtons = { querySelector: () => null }
  const withButtons = { querySelector: (sel: string) => sel === '.wa-plus-message-functions' ? {} : null }

  it('injects for new message without buttons', () => {
    expect(shouldInjectMessageFunctions('msg-1', new Set(), noButtons)).toBe(true)
  })

  it('skips when element already has buttons', () => {
    expect(shouldInjectMessageFunctions('msg-1', new Set(), withButtons)).toBe(false)
  })

  it('skips without rawId', () => {
    expect(shouldInjectMessageFunctions('', new Set(), noButtons)).toBe(false)
  })

  it('re-injects when DOM lost buttons', () => {
    expect(shouldInjectMessageFunctions('msg-1', new Set(['msg-1']), noButtons)).toBe(true)
  })
})

describe('findMessageFunctionInsertionPoint', () => {
  it('returns container when it has message-in class', () => {
    const node = { className: 'message-in focusable', querySelector: () => null }
    expect(findMessageFunctionInsertionPoint(node)).toBe(node)
  })

  it('returns container when it has message-out class', () => {
    const node = { className: 'message-out', querySelector: () => null }
    expect(findMessageFunctionInsertionPoint(node)).toBe(node)
  })

  it('finds nested message element', () => {
    const nested = { className: 'message-out' }
    const node = {
      className: 'copyable-area',
      querySelector: (sel: string) => sel === '[class*="message-out"]' ? nested : null,
    }
    expect(findMessageFunctionInsertionPoint(node)).toBe(nested)
  })

  it('defers a data-id message until its bubble is available', () => {
    const node = {
      className: 'focusable-list-item',
      getAttribute: (name: string) => name === 'data-id' ? 'false_chat_msg' : null,
      querySelector: () => null,
    }
    expect(findMessageFunctionInsertionPoint(node)).toBe(null)
  })

  it('defers a nested data-id message until its bubble is available', () => {
    const nested = { className: 'focusable-list-item', getAttribute: () => 'false_chat_msg' }
    const node = {
      className: 'virtualized-wrapper',
      getAttribute: () => null,
      querySelector: (sel: string) => sel === '[data-id], [data-message-id]' ? nested : null,
    }
    expect(findMessageFunctionInsertionPoint(node)).toBe(null)
  })

  it('returns msg-container inside a data-id message when available', () => {
    const msgContainer = { className: 'msg-container-div' }
    const node = {
      className: 'focusable-list-item',
      getAttribute: (name: string) => name === 'data-id' ? 'false_chat_msg' : null,
      querySelector: (sel: string) => sel === 'div[data-testid="msg-container"]' ? msgContainer : null,
    }
    expect(findMessageFunctionInsertionPoint(node)).toBe(msgContainer)
  })

  it('does not use the full-width message row when msg-container is missing', () => {
    const node = {
      className: 'focusable-list-item',
      getAttribute: (name: string) => name === 'data-id' ? 'false_chat_msg' : null,
      querySelector: () => null,
    }
    expect(findMessageFunctionInsertionPoint(node)).toBe(null)
  })

  it('does not fall back to a nested data-id row before its bubble is ready', () => {
    const nested = {
      className: 'focusable-list-item',
      getAttribute: (name: string) => name === 'data-id' ? 'false_chat_msg' : null,
      querySelector: () => null,
    }
    const wrapper = {
      className: 'message-in focusable-list-item',
      getAttribute: () => null,
      querySelector: (sel: string) => sel === '[data-id], [data-message-id]' ? nested : null,
    }
    expect(findMessageFunctionInsertionPoint(wrapper)).toBe(null)
  })

  it('prioritizes msg-container inside nested data-id over message wrapper class', () => {
    const msgContainer = { className: 'msg-container-div' }
    const nested = {
      className: 'focusable-list-item',
      getAttribute: (name: string) => name === 'data-id' ? 'false_chat_msg' : null,
      querySelector: (sel: string) => sel === 'div[data-testid="msg-container"]' ? msgContainer : null,
    }
    const wrapper = {
      className: 'message-in focusable-list-item',
      getAttribute: () => null,
      querySelector: (sel: string) => sel === '[data-id], [data-message-id]' ? nested : null,
    }
    expect(findMessageFunctionInsertionPoint(wrapper)).toBe(msgContainer)
  })

  it('does not insert outer data-id wrapper buttons into a nested message container', () => {
    const nestedDataId = {
      className: 'focusable-list-item',
      getAttribute: (name: string) => name === 'data-id' ? 'false_inner_msg' : null,
      querySelector: () => null,
    }
    const nestedMsgContainer = {
      className: 'inner-msg-container',
      closest: (selector: string) => selector === '[data-id], [data-message-id]' ? nestedDataId : null,
    }
    const wrapper = {
      className: 'virtualized-wrapper',
      getAttribute: (name: string) => name === 'data-id' ? 'false_outer_wrapper' : null,
      querySelectorAll: (selector: string) => selector === 'div[data-testid="msg-container"]' ? [nestedMsgContainer] : [],
      querySelector: (selector: string) => {
        if (selector === '[data-id], [data-message-id]') return nestedDataId
        if (selector === 'div[data-testid="msg-container"]') return nestedMsgContainer
        return null
      },
    }
    expect(findMessageFunctionInsertionPoint(wrapper)).toBe(null)
  })

  it('returns null for unrelated element', () => {
    const node = { className: 'search-result', querySelector: () => null }
    expect(findMessageFunctionInsertionPoint(node)).toBe(null)
  })

  it('returns null for null input', () => {
    expect(findMessageFunctionInsertionPoint(null)).toBe(null)
  })
})

describe('getDependentFieldUpdates', () => {
  const fields = [
    { key: 'contract_number', value: 'CN-OLD' },
    { key: 'driver_name', dependsOn: 'contract_number', valuesByDependency: { 'CN-OLD': 'OLD DRIVER', 'CN-CURRENT': 'CURRENT DRIVER' } },
    { key: 'phone', dependsOn: 'contract_number', valuesByDependency: { 'CN-OLD': '80000000', 'CN-CURRENT': '81111111' } },
    { key: 'standalone', value: 'X' },
  ]

  it('returns updates for matching dependency', () => {
    const result = getDependentFieldUpdates('contract_number', 'CN-CURRENT', fields)
    expect(result).toEqual([
      { key: 'driver_name', value: 'CURRENT DRIVER' },
      { key: 'phone', value: '81111111' },
    ])
  })

  it('returns empty strings for unknown dependency value', () => {
    const result = getDependentFieldUpdates('contract_number', 'UNKNOWN', fields)
    expect(result).toEqual([
      { key: 'driver_name', value: '' },
      { key: 'phone', value: '' },
    ])
  })

  it('returns empty for non-dependent field change', () => {
    expect(getDependentFieldUpdates('standalone', 'X', fields)).toEqual([])
  })

  it('handles empty fields', () => {
    expect(getDependentFieldUpdates('x', 'y', [])).toEqual([])
  })

  it('handles null fields', () => {
    expect(getDependentFieldUpdates('x', 'y', null as any)).toEqual([])
  })

  it('uses originalKey over key', () => {
    const fieldsWithOriginal = [
      { key: 'display_name', originalKey: 'name', dependsOn: 'trigger', valuesByDependency: { 'A': 'B' } },
    ]
    const result = getDependentFieldUpdates('trigger', 'A', fieldsWithOriginal)
    expect(result[0].key).toBe('name')
  })
})

describe('shouldPreserveBottomScroll', () => {
  it('returns true when near bottom', () => {
    expect(shouldPreserveBottomScroll({ scrollHeight: 1200, scrollTop: 790, clientHeight: 400 })).toBe(true)
  })

  it('returns false when far from bottom', () => {
    expect(shouldPreserveBottomScroll({ scrollHeight: 1200, scrollTop: 700, clientHeight: 400 })).toBe(false)
  })

  it('returns false for null', () => {
    expect(shouldPreserveBottomScroll(null)).toBe(false)
  })

  it('returns true at exact threshold', () => {
    expect(shouldPreserveBottomScroll({ scrollHeight: 1000, scrollTop: 976, clientHeight: 0 })).toBe(true)
  })

  it('uses custom threshold', () => {
    expect(shouldPreserveBottomScroll({ scrollHeight: 1200, scrollTop: 700, clientHeight: 400 }, 300)).toBe(true)
  })
})

describe('calculateScrollAnchorAdjustment', () => {
  it('calculates positive adjustment', () => {
    expect(calculateScrollAnchorAdjustment(240, 286)).toBe(46)
  })

  it('calculates negative adjustment', () => {
    expect(calculateScrollAnchorAdjustment(240, 220)).toBe(-20)
  })

  it('returns 0 for non-finite inputs', () => {
    expect(calculateScrollAnchorAdjustment(undefined as any, 220)).toBe(0)
    expect(calculateScrollAnchorAdjustment(240, NaN)).toBe(0)
    expect(calculateScrollAnchorAdjustment(Infinity, 100)).toBe(0)
  })

  it('returns 0 for equal values', () => {
    expect(calculateScrollAnchorAdjustment(100, 100)).toBe(0)
  })
})

describe('isLikelySearchFocusedMessage', () => {
  it('returns false for null', () => {
    expect(isLikelySearchFocusedMessage(null)).toBe(false)
  })

  it('returns true for highlight class', () => {
    expect(isLikelySearchFocusedMessage({ className: 'msg highlight', querySelector: () => null, getAttribute: () => null })).toBe(true)
  })

  it('returns true for selected class', () => {
    expect(isLikelySearchFocusedMessage({ className: 'msg selected-item', querySelector: () => null, getAttribute: () => null })).toBe(true)
  })

  it('returns true for focus class', () => {
    expect(isLikelySearchFocusedMessage({ className: 'msg focus-ring', querySelector: () => null, getAttribute: () => null })).toBe(true)
  })

  it('returns true for search class', () => {
    expect(isLikelySearchFocusedMessage({ className: 'msg search-match', querySelector: () => null, getAttribute: () => null })).toBe(true)
  })

  it('returns true for aria-selected', () => {
    expect(isLikelySearchFocusedMessage({ className: '', querySelector: () => null, getAttribute: (n: string) => n === 'aria-selected' ? 'true' : null })).toBe(true)
  })

  it('returns false for normal message', () => {
    expect(isLikelySearchFocusedMessage({ className: 'message-in', querySelector: () => null, getAttribute: () => null })).toBe(false)
  })

  it('returns true for nested aria-selected child', () => {
    expect(isLikelySearchFocusedMessage({
      className: 'wrapper',
      getAttribute: () => null,
      querySelector: (sel: string) => sel.includes('aria-selected') ? {} : null,
    })).toBe(true)
  })
})
