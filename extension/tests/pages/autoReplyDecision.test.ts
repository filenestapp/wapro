import { describe, it, expect } from 'vitest'

const canAutoReplyToIncomingMessage = (incomingMessage: any, chatId: string, currentUserId: string): boolean => {
  if (!chatId) return false
  if (incomingMessage?.isGroupMsg) {
    const mentionedJidList = incomingMessage?.mentionedJidList || []
    return !!currentUserId && mentionedJidList.includes(currentUserId)
  }
  return true
}

const normalizeChatId = (chatId: string | null | undefined): string => {
  if (!chatId || typeof chatId !== 'string') return ''
  try {
    return decodeURIComponent(chatId).trim()
  } catch {
    return chatId.trim()
  }
}

const isSameChatId = (left: string, right: string): boolean => {
  const l = normalizeChatId(left)
  const r = normalizeChatId(right)
  return !!l && !!r && l === r
}

const resolveAutoReplyDecision = (input: {
  workflowExecuted?: boolean
  aiAssistantEnabled?: boolean
  globalAutoReplyEnabled?: boolean
  canProcessChat?: boolean
  fallbackSource?: string | null
  fallbackMessage?: string
} = {}) => {
  const {
    workflowExecuted = false,
    aiAssistantEnabled = false,
    globalAutoReplyEnabled = false,
    canProcessChat = false,
    fallbackSource = null,
    fallbackMessage = '',
  } = input

  if (workflowExecuted) {
    return { shouldUseAIAssistant: false, reason: 'workflow-executed', fallback: null }
  }
  if (!canProcessChat) {
    return { shouldUseAIAssistant: false, reason: 'chat-not-eligible', fallback: null }
  }
  if (aiAssistantEnabled) {
    return {
      shouldUseAIAssistant: true,
      reason: 'contact-ai-assistant',
      fallback: globalAutoReplyEnabled && fallbackMessage
        ? { source: fallbackSource || 'autoReply', message: fallbackMessage }
        : null,
    }
  }
  if (globalAutoReplyEnabled) {
    return {
      shouldUseAIAssistant: true,
      reason: 'global-auto-reply',
      fallback: fallbackMessage
        ? { source: fallbackSource || 'autoReply', message: fallbackMessage }
        : null,
    }
  }
  return { shouldUseAIAssistant: false, reason: 'disabled', fallback: null }
}

describe('canAutoReplyToIncomingMessage', () => {
  it('allows personal messages', () => {
    expect(canAutoReplyToIncomingMessage({ isGroupMsg: false }, 'chat@c.us', 'me@c.us')).toBe(true)
  })

  it('rejects without chatId', () => {
    expect(canAutoReplyToIncomingMessage({}, '', 'me@c.us')).toBe(false)
  })

  it('rejects group messages without mention', () => {
    expect(canAutoReplyToIncomingMessage(
      { isGroupMsg: true, mentionedJidList: ['other@c.us'] }, 'g@g.us', 'me@c.us'
    )).toBe(false)
  })

  it('allows group messages with current user mention', () => {
    expect(canAutoReplyToIncomingMessage(
      { isGroupMsg: true, mentionedJidList: ['me@c.us'] }, 'g@g.us', 'me@c.us'
    )).toBe(true)
  })

  it('rejects group messages without currentUserId', () => {
    expect(canAutoReplyToIncomingMessage(
      { isGroupMsg: true, mentionedJidList: ['me@c.us'] }, 'g@g.us', ''
    )).toBe(false)
  })

  it('handles undefined message', () => {
    expect(canAutoReplyToIncomingMessage(undefined, 'chat@c.us', 'me@c.us')).toBe(true)
  })
})

describe('normalizeChatId', () => {
  it('decodes URI-encoded chat IDs', () => {
    expect(normalizeChatId('123%40c.us')).toBe('123@c.us')
  })

  it('returns empty for null', () => {
    expect(normalizeChatId(null)).toBe('')
  })

  it('returns empty for undefined', () => {
    expect(normalizeChatId(undefined)).toBe('')
  })

  it('returns empty for empty string', () => {
    expect(normalizeChatId('')).toBe('')
  })

  it('trims whitespace', () => {
    expect(normalizeChatId('  chat@c.us  ')).toBe('chat@c.us')
  })

  it('returns trimmed original on decode error', () => {
    expect(normalizeChatId('%E0%A4%A' )).toBe('%E0%A4%A')
  })
})

describe('isSameChatId', () => {
  it('matches encoded vs decoded IDs', () => {
    expect(isSameChatId('123%40c.us', '123@c.us')).toBe(true)
  })

  it('rejects different IDs', () => {
    expect(isSameChatId('123@c.us', '456@c.us')).toBe(false)
  })

  it('rejects empty IDs', () => {
    expect(isSameChatId('', 'chat@c.us')).toBe(false)
    expect(isSameChatId('chat@c.us', '')).toBe(false)
  })
})

describe('resolveAutoReplyDecision', () => {
  it('workflow execution suppresses auto replies', () => {
    const result = resolveAutoReplyDecision({
      workflowExecuted: true,
      aiAssistantEnabled: true,
      globalAutoReplyEnabled: true,
      canProcessChat: true,
    })
    expect(result).toEqual({ shouldUseAIAssistant: false, reason: 'workflow-executed', fallback: null })
  })

  it('chat-not-eligible blocks when canProcessChat is false', () => {
    const result = resolveAutoReplyDecision({ canProcessChat: false })
    expect(result).toEqual({ shouldUseAIAssistant: false, reason: 'chat-not-eligible', fallback: null })
  })

  it('contact AI Assistant without global fallback', () => {
    const result = resolveAutoReplyDecision({
      aiAssistantEnabled: true,
      canProcessChat: true,
    })
    expect(result).toEqual({
      shouldUseAIAssistant: true,
      reason: 'contact-ai-assistant',
      fallback: null,
    })
  })

  it('contact AI Assistant with time-based fallback', () => {
    const result = resolveAutoReplyDecision({
      aiAssistantEnabled: true,
      globalAutoReplyEnabled: true,
      canProcessChat: true,
      fallbackSource: 'timeBased',
      fallbackMessage: 'After hours',
    })
    expect(result).toEqual({
      shouldUseAIAssistant: true,
      reason: 'contact-ai-assistant',
      fallback: { source: 'timeBased', message: 'After hours' },
    })
  })

  it('global auto reply routes through AI Assistant', () => {
    const result = resolveAutoReplyDecision({
      globalAutoReplyEnabled: true,
      canProcessChat: true,
      fallbackSource: 'autoReply',
      fallbackMessage: 'Welcome',
    })
    expect(result).toEqual({
      shouldUseAIAssistant: true,
      reason: 'global-auto-reply',
      fallback: { source: 'autoReply', message: 'Welcome' },
    })
  })

  it('both disabled returns disabled', () => {
    const result = resolveAutoReplyDecision({
      canProcessChat: true,
    })
    expect(result).toEqual({ shouldUseAIAssistant: false, reason: 'disabled', fallback: null })
  })

  it('default empty input returns chat-not-eligible (canProcessChat defaults false)', () => {
    const result = resolveAutoReplyDecision()
    expect(result).toEqual({ shouldUseAIAssistant: false, reason: 'chat-not-eligible', fallback: null })
  })

  it('global auto reply without fallbackMessage has no fallback', () => {
    const result = resolveAutoReplyDecision({
      globalAutoReplyEnabled: true,
      canProcessChat: true,
    })
    expect(result).toEqual({
      shouldUseAIAssistant: true,
      reason: 'global-auto-reply',
      fallback: null,
    })
  })

  it('defaults fallback source to autoReply', () => {
    const result = resolveAutoReplyDecision({
      aiAssistantEnabled: true,
      globalAutoReplyEnabled: true,
      canProcessChat: true,
      fallbackMessage: 'Hi',
    })
    expect(result.fallback?.source).toBe('autoReply')
  })
})
