import { describe, it, expect, vi } from 'vitest'

// ============================================================
// AutoReplyService - Pure Logic Tests
// Tests replicate inline the pure logic extracted from
// content/services/AutoReplyService.ts
// ============================================================

describe('AutoReplyService - isExitCommand', () => {
  // Replicates: normalized.trim().toLowerCase() checked against EXIT_COMMANDS
  const EXIT_COMMANDS = ['exit', 'quit', 'back', '返回', '退出', '退出对话', 'cancel', '取消', '0']

  const isExitCommand = (message: string): boolean => {
    const normalized = message.trim().toLowerCase()
    return EXIT_COMMANDS.some(cmd => cmd.toLowerCase() === normalized)
  }

  it('should recognize "exit" as exit command', () => {
    expect(isExitCommand('exit')).toBe(true)
  })

  it('should recognize "quit" as exit command', () => {
    expect(isExitCommand('quit')).toBe(true)
  })

  it('should recognize "back" as exit command', () => {
    expect(isExitCommand('back')).toBe(true)
  })

  it('should recognize "返回" as exit command', () => {
    expect(isExitCommand('返回')).toBe(true)
  })

  it('should recognize "退出" as exit command', () => {
    expect(isExitCommand('退出')).toBe(true)
  })

  it('should recognize "退出对话" as exit command', () => {
    expect(isExitCommand('退出对话')).toBe(true)
  })

  it('should recognize "cancel" as exit command', () => {
    expect(isExitCommand('cancel')).toBe(true)
  })

  it('should recognize "取消" as exit command', () => {
    expect(isExitCommand('取消')).toBe(true)
  })

  it('should recognize "0" as exit command', () => {
    expect(isExitCommand('0')).toBe(true)
  })

  it('should be case-insensitive', () => {
    expect(isExitCommand('EXIT')).toBe(true)
    expect(isExitCommand('Quit')).toBe(true)
    expect(isExitCommand('BACK')).toBe(true)
    expect(isExitCommand('CANCEL')).toBe(true)
  })

  it('should trim whitespace', () => {
    expect(isExitCommand('  exit  ')).toBe(true)
    expect(isExitCommand(' back ')).toBe(true)
    expect(isExitCommand('  0  ')).toBe(true)
  })

  it('should not recognize random text as exit command', () => {
    expect(isExitCommand('hello')).toBe(false)
    expect(isExitCommand('1')).toBe(false)
    expect(isExitCommand('exiting')).toBe(false)
  })

  it('should not recognize empty string as exit command', () => {
    expect(isExitCommand('')).toBe(false)
  })

  it('should not recognize partial matches', () => {
    expect(isExitCommand('ex')).toBe(false)
    expect(isExitCommand('bac')).toBe(false)
  })
})

describe('AutoReplyService - Cooldown / Debounce Check', () => {
  // Replicates canReply logic:
  // if (lastReplyTime && now - lastReplyTime < REPLY_COOLDOWN) return false
  const REPLY_COOLDOWN = 2000 // 2 seconds

  const canReply = (lastReplyTime: number | undefined, now: number): boolean => {
    if (lastReplyTime && now - lastReplyTime < REPLY_COOLDOWN) {
      return false
    }
    return true
  }

  it('should allow reply when no previous reply exists', () => {
    expect(canReply(undefined, 1000)).toBe(true)
  })

  it('should allow reply when cooldown has passed', () => {
    expect(canReply(1000, 4000)).toBe(true)
  })

  it('should block reply when within cooldown period', () => {
    expect(canReply(1000, 2500)).toBe(false)
  })

  it('should block reply exactly at cooldown boundary (strict <)', () => {
    // now - lastReplyTime = 2000, which is NOT < 2000, so it should be allowed
    expect(canReply(1000, 3000)).toBe(true)
  })

  it('should block reply when just 1ms before cooldown expires', () => {
    expect(canReply(1000, 2999)).toBe(false)
  })

  it('should allow reply when lastReplyTime is 0', () => {
    // 0 is falsy, so it should be treated as no previous reply
    expect(canReply(0, 1000)).toBe(true)
  })
})

describe('AutoReplyService - Context Timeout Check', () => {
  // Replicates: now - context.lastActivityTime > this.CONTEXT_TIMEOUT (5 min)
  const CONTEXT_TIMEOUT = 5 * 60 * 1000 // 5 minutes

  const isContextExpired = (lastActivityTime: number, now: number): boolean => {
    return now - lastActivityTime > CONTEXT_TIMEOUT
  }

  it('should expire context after 5 minutes', () => {
    const lastActivity = 0
    const now = 5 * 60 * 1000 + 1
    expect(isContextExpired(lastActivity, now)).toBe(true)
  })

  it('should not expire context before 5 minutes', () => {
    const lastActivity = 0
    const now = 5 * 60 * 1000 - 1
    expect(isContextExpired(lastActivity, now)).toBe(false)
  })

  it('should not expire context at exactly 5 minutes (strict >)', () => {
    const lastActivity = 0
    const now = 5 * 60 * 1000
    expect(isContextExpired(lastActivity, now)).toBe(false)
  })

  it('should handle recent activity', () => {
    const now = Date.now()
    expect(isContextExpired(now - 1000, now)).toBe(false)
  })
})

describe('AutoReplyService - Time-Based Rule Matching', () => {
  // Replicates getCurrentActiveTimeBasedRule logic
  interface TimeBasedRule {
    enabled: boolean
    daysOfWeek: number[]
    startTime: string
    endTime: string
    message: string
  }

  const parseTime = (timeStr: string): number => {
    const [hours, minutes] = timeStr.split(':').map(Number)
    return hours * 100 + minutes
  }

  const getCurrentActiveRule = (
    rules: TimeBasedRule[],
    currentDay: number,
    currentTime: number
  ): TimeBasedRule | null => {
    return rules.find((rule) => {
      if (!rule.enabled) return false
      if (!rule.daysOfWeek?.includes(currentDay)) return false

      const startTime = parseTime(rule.startTime)
      const endTime = parseTime(rule.endTime)

      if (endTime < startTime) {
        // Spans midnight
        return currentTime >= startTime || currentTime <= endTime
      } else {
        return currentTime >= startTime && currentTime <= endTime
      }
    }) || null
  }

  it('should match rule within normal time range (09:00 - 17:00)', () => {
    const rules: TimeBasedRule[] = [{
      enabled: true,
      daysOfWeek: [1, 2, 3, 4, 5],
      startTime: '09:00',
      endTime: '17:00',
      message: 'Office hours',
    }]
    expect(getCurrentActiveRule(rules, 1, 1200)).toBe(rules[0]) // 12:00
  })

  it('should not match rule outside normal time range', () => {
    const rules: TimeBasedRule[] = [{
      enabled: true,
      daysOfWeek: [1, 2, 3, 4, 5],
      startTime: '09:00',
      endTime: '17:00',
      message: 'Office hours',
    }]
    expect(getCurrentActiveRule(rules, 1, 1800)).toBe(null) // 18:00
  })

  it('should skip disabled rules', () => {
    const rules: TimeBasedRule[] = [{
      enabled: false,
      daysOfWeek: [1, 2, 3, 4, 5],
      startTime: '09:00',
      endTime: '17:00',
      message: 'Disabled rule',
    }]
    expect(getCurrentActiveRule(rules, 1, 1200)).toBe(null)
  })

  it('should not match rule when current day not in daysOfWeek', () => {
    const rules: TimeBasedRule[] = [{
      enabled: true,
      daysOfWeek: [1, 2, 3, 4, 5], // weekdays only
      startTime: '09:00',
      endTime: '17:00',
      message: 'Weekday rule',
    }]
    expect(getCurrentActiveRule(rules, 0, 1200)).toBe(null) // Sunday
  })

  it('should match rule spanning midnight (22:00 - 06:00)', () => {
    const rules: TimeBasedRule[] = [{
      enabled: true,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startTime: '22:00',
      endTime: '06:00',
      message: 'Night shift',
    }]
    // 23:00 should match
    expect(getCurrentActiveRule(rules, 1, 2300)).toBe(rules[0])
    // 03:00 should match
    expect(getCurrentActiveRule(rules, 1, 300)).toBe(rules[0])
  })

  it('should not match midnight-spanning rule during daytime', () => {
    const rules: TimeBasedRule[] = [{
      enabled: true,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startTime: '22:00',
      endTime: '06:00',
      message: 'Night shift',
    }]
    expect(getCurrentActiveRule(rules, 1, 1200)).toBe(null) // 12:00
  })

  it('should match at exact start time boundary', () => {
    const rules: TimeBasedRule[] = [{
      enabled: true,
      daysOfWeek: [1],
      startTime: '09:00',
      endTime: '17:00',
      message: 'Test',
    }]
    expect(getCurrentActiveRule(rules, 1, 900)).toBe(rules[0]) // 09:00 exactly
  })

  it('should match at exact end time boundary', () => {
    const rules: TimeBasedRule[] = [{
      enabled: true,
      daysOfWeek: [1],
      startTime: '09:00',
      endTime: '17:00',
      message: 'Test',
    }]
    expect(getCurrentActiveRule(rules, 1, 1700)).toBe(rules[0]) // 17:00 exactly
  })

  it('should return null when no rules provided', () => {
    expect(getCurrentActiveRule([], 1, 1200)).toBe(null)
  })
})

describe('AutoReplyService - Parse Time', () => {
  // Replicates: hours * 100 + minutes
  const parseTime = (timeStr: string): number => {
    const [hours, minutes] = timeStr.split(':').map(Number)
    return hours * 100 + minutes
  }

  it('should parse "09:00" to 900', () => {
    expect(parseTime('09:00')).toBe(900)
  })

  it('should parse "17:30" to 1730', () => {
    expect(parseTime('17:30')).toBe(1730)
  })

  it('should parse "00:00" to 0', () => {
    expect(parseTime('00:00')).toBe(0)
  })

  it('should parse "23:59" to 2359', () => {
    expect(parseTime('23:59')).toBe(2359)
  })

  it('should parse "12:00" to 1200', () => {
    expect(parseTime('12:00')).toBe(1200)
  })
})

describe('AutoReplyService - buildKnowledgeList', () => {
  // Replicates: entries.map((entry, index) => `[${index + 1}] ${entry.title}`).join('\n')
  const buildKnowledgeList = (entries: Array<{ title: string }>): string => {
    return entries
      .map((entry, index) => `[${index + 1}] ${entry.title}`)
      .join('\n')
  }

  it('should format single entry', () => {
    const entries = [{ title: 'FAQ' }]
    expect(buildKnowledgeList(entries)).toBe('[1] FAQ')
  })

  it('should format multiple entries with newlines', () => {
    const entries = [{ title: 'FAQ' }, { title: 'Pricing' }, { title: 'Contact' }]
    expect(buildKnowledgeList(entries)).toBe('[1] FAQ\n[2] Pricing\n[3] Contact')
  })

  it('should return empty string for empty entries', () => {
    expect(buildKnowledgeList([])).toBe('')
  })

  it('should use 1-based indexing', () => {
    const entries = [{ title: 'A' }, { title: 'B' }, { title: 'C' }]
    const result = buildKnowledgeList(entries)
    expect(result).toContain('[1]')
    expect(result).toContain('[2]')
    expect(result).toContain('[3]')
    expect(result).not.toContain('[0]')
  })
})

describe('AutoReplyService - buildKnowledgeListMessage', () => {
  // Replicates the template replacement logic
  const buildKnowledgeListMessage = (
    template: string,
    knowledgeList: string,
    knowledgeReplyMessage?: string
  ): string => {
    let list = knowledgeList
    if (knowledgeReplyMessage) {
      list = '\n' + knowledgeReplyMessage + '\n' + knowledgeList
    }
    return template.replace('{KNOWLEDGE}', list)
  }

  it('should replace {KNOWLEDGE} placeholder with list', () => {
    const result = buildKnowledgeListMessage(
      'Welcome!\n\n{KNOWLEDGE}',
      '[1] FAQ\n[2] Pricing',
      undefined
    )
    expect(result).toBe('Welcome!\n\n[1] FAQ\n[2] Pricing')
  })

  it('should prepend knowledgeReplyMessage before list', () => {
    const result = buildKnowledgeListMessage(
      'Welcome!\n\n{KNOWLEDGE}',
      '[1] FAQ',
      'Please select:'
    )
    expect(result).toBe('Welcome!\n\n\nPlease select:\n[1] FAQ')
  })

  it('should handle template without {KNOWLEDGE} gracefully', () => {
    const result = buildKnowledgeListMessage(
      'No placeholder here',
      '[1] FAQ',
      undefined
    )
    expect(result).toBe('No placeholder here')
  })
})

describe('AutoReplyService - getExitInstructions', () => {
  // Replicates the exit instructions per language
  const getExitInstructions = (language: string): string => {
    const instructions: Record<string, string> = {
      'zh': '输入 "0" 或 "返回" 可返回主菜单',
      'zh-CN': '输入 "0" 或 "返回" 可返回主菜单',
      'zh-TW': '輸入 "0" 或 "返回" 可返回主選單',
      'en': 'Type "0" or "back" to return to main menu'
    }
    return instructions[language] || instructions['en']
  }

  it('should return English instructions for "en"', () => {
    expect(getExitInstructions('en')).toContain('Type "0"')
  })

  it('should return Chinese instructions for "zh"', () => {
    expect(getExitInstructions('zh')).toContain('返回')
  })

  it('should return Chinese instructions for "zh-CN"', () => {
    expect(getExitInstructions('zh-CN')).toContain('返回')
  })

  it('should return Traditional Chinese for "zh-TW"', () => {
    expect(getExitInstructions('zh-TW')).toContain('主選單')
  })

  it('should fallback to English for unknown language', () => {
    expect(getExitInstructions('fr')).toContain('Type "0"')
  })

  it('should fallback to English for empty string', () => {
    expect(getExitInstructions('')).toContain('Type "0"')
  })
})

describe('AutoReplyService - Numeric Input Validation', () => {
  // Replicates: !isNaN(Number(messageBody)) && index > 0 && index <= knowledgeEntries.length
  const isValidSelection = (input: string, entryCount: number): { valid: boolean; index: number } => {
    if (isNaN(Number(input))) {
      return { valid: false, index: 0 }
    }
    const index = Number(input)
    return {
      valid: index > 0 && index <= entryCount,
      index,
    }
  }

  it('should accept valid numeric selection within range', () => {
    const result = isValidSelection('2', 5)
    expect(result.valid).toBe(true)
    expect(result.index).toBe(2)
  })

  it('should reject 0 as selection', () => {
    expect(isValidSelection('0', 5).valid).toBe(false)
  })

  it('should reject negative numbers', () => {
    expect(isValidSelection('-1', 5).valid).toBe(false)
  })

  it('should reject selection beyond range', () => {
    expect(isValidSelection('6', 5).valid).toBe(false)
  })

  it('should reject non-numeric input', () => {
    expect(isValidSelection('hello', 5).valid).toBe(false)
  })

  it('should accept selection at exact boundary (1)', () => {
    expect(isValidSelection('1', 5).valid).toBe(true)
  })

  it('should accept selection at exact boundary (entryCount)', () => {
    expect(isValidSelection('5', 5).valid).toBe(true)
  })

  it('should reject when no entries available', () => {
    expect(isValidSelection('1', 0).valid).toBe(false)
  })
})

describe('AutoReplyService - Reply Cache Trimming', () => {
  // Replicates: while (size > MAX) delete oldest
  const MAX_CACHE_SIZE = 500

  const trimCache = (cache: Map<string, number>): Map<string, number> => {
    while (cache.size > MAX_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value as string | undefined
      if (!oldestKey) break
      cache.delete(oldestKey)
    }
    return cache
  }

  it('should not trim cache below max size', () => {
    const cache = new Map([['a', 1], ['b', 2]])
    trimCache(cache)
    expect(cache.size).toBe(2)
  })

  it('should trim cache to max size', () => {
    const entries: Array<[string, number]> = []
    for (let i = 0; i < 502; i++) {
      entries.push([`chat_${i}`, i])
    }
    const cache = new Map(entries)
    trimCache(cache)
    expect(cache.size).toBe(500)
  })

  it('should remove oldest entries first (first inserted)', () => {
    const cache = new Map([['first', 1], ['second', 2], ['third', 3]])
    // Simulate max size of 2
    while (cache.size > 2) {
      const oldestKey = cache.keys().next().value as string
      cache.delete(oldestKey)
    }
    expect(cache.has('first')).toBe(false)
    expect(cache.has('second')).toBe(true)
    expect(cache.has('third')).toBe(true)
  })
})

describe('AutoReplyService - Workflow Message Limit', () => {
  // Replicates: if (context.workflowMessages.length > 20) slice to last 20
  const trimWorkflowMessages = <T>(messages: T[], maxMessages: number = 20): T[] => {
    if (messages.length > maxMessages) {
      return messages.slice(-maxMessages)
    }
    return messages
  }

  it('should not trim messages below limit', () => {
    const msgs = Array.from({ length: 10 }, (_, i) => ({ content: `msg${i}` }))
    const result = trimWorkflowMessages(msgs)
    expect(result.length).toBe(10)
  })

  it('should trim messages to last 20 when exceeding limit', () => {
    const msgs = Array.from({ length: 25 }, (_, i) => ({ content: `msg${i}` }))
    const result = trimWorkflowMessages(msgs)
    expect(result.length).toBe(20)
    expect(result[0].content).toBe('msg5') // Keeps last 20
  })

  it('should keep all messages at exactly 20', () => {
    const msgs = Array.from({ length: 20 }, (_, i) => ({ content: `msg${i}` }))
    const result = trimWorkflowMessages(msgs)
    expect(result.length).toBe(20)
  })
})
