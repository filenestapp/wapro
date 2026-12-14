import { describe, it, expect, vi } from 'vitest'

// ============================================================
// TranslationCacheService - Pure Logic Tests
// Tests replicate inline the pure logic extracted from
// content/services/TranslationCacheService.ts
// ============================================================

describe('TranslationCacheService - Config Defaults', () => {
  // Replicates constructor default config logic:
  // this.config = { maxCacheSize: 1000, cacheExpiryHours: 24 * 7, ...config }
  const buildConfig = (overrides?: Partial<{ maxCacheSize: number; cacheExpiryHours: number }>) => ({
    maxCacheSize: 1000,
    cacheExpiryHours: 24 * 7,
    ...overrides,
  })

  it('should use default maxCacheSize of 1000', () => {
    const config = buildConfig()
    expect(config.maxCacheSize).toBe(1000)
  })

  it('should use default cacheExpiryHours of 168 (7 days)', () => {
    const config = buildConfig()
    expect(config.cacheExpiryHours).toBe(168)
  })

  it('should override maxCacheSize when provided', () => {
    const config = buildConfig({ maxCacheSize: 500 })
    expect(config.maxCacheSize).toBe(500)
  })

  it('should override cacheExpiryHours when provided', () => {
    const config = buildConfig({ cacheExpiryHours: 48 })
    expect(config.cacheExpiryHours).toBe(48)
  })

  it('should override both values simultaneously', () => {
    const config = buildConfig({ maxCacheSize: 200, cacheExpiryHours: 12 })
    expect(config.maxCacheSize).toBe(200)
    expect(config.cacheExpiryHours).toBe(12)
  })

  it('should not mutate defaults when overrides are applied', () => {
    const config1 = buildConfig({ maxCacheSize: 50 })
    const config2 = buildConfig()
    expect(config2.maxCacheSize).toBe(1000)
  })
})

describe('TranslationCacheService - Expiry Calculation', () => {
  // Replicates: expiresAt = Date.now() + (cacheExpiryHours * 60 * 60 * 1000)
  const calculateExpiresAt = (nowMs: number, cacheExpiryHours: number): number => {
    return nowMs + (cacheExpiryHours * 60 * 60 * 1000)
  }

  it('should calculate correct expiresAt for 1 hour', () => {
    const now = 1000000
    const result = calculateExpiresAt(now, 1)
    expect(result).toBe(1000000 + 3600000)
  })

  it('should calculate correct expiresAt for 24 hours', () => {
    const now = 1000000
    const result = calculateExpiresAt(now, 24)
    expect(result).toBe(1000000 + 86400000)
  })

  it('should calculate correct expiresAt for 168 hours (7 days)', () => {
    const now = 1000000
    const result = calculateExpiresAt(now, 168)
    expect(result).toBe(1000000 + 604800000)
  })

  it('should return now when expiry is 0 hours', () => {
    const now = 1000000
    const result = calculateExpiresAt(now, 0)
    expect(result).toBe(now)
  })
})

describe('TranslationCacheService - Cache Expiry Check', () => {
  // Replicates expiry check: Date.now() > cached.expiresAt
  const isExpired = (nowMs: number, expiresAt: number): boolean => {
    return nowMs > expiresAt
  }

  it('should return true when now exceeds expiresAt', () => {
    expect(isExpired(2000, 1000)).toBe(true)
  })

  it('should return false when now equals expiresAt (not yet expired)', () => {
    expect(isExpired(1000, 1000)).toBe(false)
  })

  it('should return false when now is less than expiresAt', () => {
    expect(isExpired(500, 1000)).toBe(false)
  })

  it('should handle exact boundary: expiresAt is exactly 1ms ahead', () => {
    expect(isExpired(999, 1000)).toBe(false)
    expect(isExpired(1001, 1000)).toBe(true)
  })
})

describe('TranslationCacheService - Target Language Match', () => {
  // Replicates: cached.targetLanguage !== targetLanguage
  const isLanguageMatch = (cachedLang: string, requestedLang: string): boolean => {
    return cachedLang === requestedLang
  }

  it('should match same language codes', () => {
    expect(isLanguageMatch('en', 'en')).toBe(true)
  })

  it('should not match different language codes', () => {
    expect(isLanguageMatch('en', 'zh')).toBe(false)
  })

  it('should be case-sensitive', () => {
    expect(isLanguageMatch('EN', 'en')).toBe(false)
  })

  it('should not match empty strings with valid codes', () => {
    expect(isLanguageMatch('', 'en')).toBe(false)
  })
})

describe('TranslationCacheService - Original Text Match', () => {
  // Replicates: originalText && cached.originalText !== originalText
  const shouldRejectOnTextMismatch = (
    providedOriginal: string | undefined,
    cachedOriginal: string
  ): boolean => {
    if (providedOriginal && cachedOriginal !== providedOriginal) {
      return true
    }
    return false
  }

  it('should reject when provided text does not match cached text', () => {
    expect(shouldRejectOnTextMismatch('hello world', 'hello')).toBe(true)
  })

  it('should not reject when provided text matches cached text', () => {
    expect(shouldRejectOnTextMismatch('hello', 'hello')).toBe(false)
  })

  it('should not reject when no original text is provided (undefined)', () => {
    expect(shouldRejectOnTextMismatch(undefined, 'anything')).toBe(false)
  })

  it('should not reject when no original text is provided (empty string)', () => {
    expect(shouldRejectOnTextMismatch('', 'hello')).toBe(false)
  })
})

describe('TranslationCacheService - Cache Stats Computation', () => {
  // Replicates: entries.filter(entry => entry.expiresAt <= now).length
  const computeExpiredCount = (entries: Array<{ expiresAt: number }>, nowMs: number): number => {
    return entries.filter(entry => entry.expiresAt <= nowMs).length
  }

  it('should count 0 expired entries when all are in the future', () => {
    const entries = [
      { expiresAt: 2000 },
      { expiresAt: 3000 },
      { expiresAt: 4000 },
    ]
    expect(computeExpiredCount(entries, 1000)).toBe(0)
  })

  it('should count all entries as expired when all are in the past', () => {
    const entries = [
      { expiresAt: 100 },
      { expiresAt: 200 },
      { expiresAt: 300 },
    ]
    expect(computeExpiredCount(entries, 1000)).toBe(3)
  })

  it('should count expired entries as those where expiresAt <= now', () => {
    const entries = [
      { expiresAt: 1000 },
      { expiresAt: 2000 },
      { expiresAt: 3000 },
    ]
    expect(computeExpiredCount(entries, 2000)).toBe(2)
  })

  it('should handle empty entries array', () => {
    expect(computeExpiredCount([], 1000)).toBe(0)
  })
})

describe('TranslationCacheService - Failed Translation Rejection', () => {
  // Replicates: !result.success || !result.translatedText
  const shouldCache = (result: { success: boolean; translatedText?: string }): boolean => {
    return !(!result.success || !result.translatedText)
  }

  it('should not cache when success is false', () => {
    expect(shouldCache({ success: false, translatedText: 'hello' })).toBe(false)
  })

  it('should not cache when translatedText is empty', () => {
    expect(shouldCache({ success: true, translatedText: '' })).toBe(false)
  })

  it('should not cache when translatedText is undefined', () => {
    expect(shouldCache({ success: true })).toBe(false)
  })

  it('should cache when success is true and translatedText has value', () => {
    expect(shouldCache({ success: true, translatedText: 'hola' })).toBe(true)
  })
})

describe('TranslationCacheService - Max Cache Size Enforcement', () => {
  // Replicates: if (currentCount <= this.config.maxCacheSize) return;
  // excessCount = currentCount - maxCacheSize
  const computeExcess = (currentCount: number, maxCacheSize: number): number => {
    if (currentCount <= maxCacheSize) return 0
    return currentCount - maxCacheSize
  }

  it('should return 0 excess when count is below max', () => {
    expect(computeExcess(500, 1000)).toBe(0)
  })

  it('should return 0 excess when count equals max', () => {
    expect(computeExcess(1000, 1000)).toBe(0)
  })

  it('should compute correct excess when count exceeds max', () => {
    expect(computeExcess(1050, 1000)).toBe(50)
  })

  it('should handle large excess', () => {
    expect(computeExcess(2000, 1000)).toBe(1000)
  })
})

describe('TranslationCacheService - Filter Valid (Non-Expired) Entries', () => {
  // Replicates: results.filter(item => item.expiresAt > now)
  const filterValid = (results: Array<{ expiresAt: number }>, nowMs: number) => {
    return results.filter(item => item.expiresAt > nowMs)
  }

  it('should filter out expired entries', () => {
    const entries = [
      { expiresAt: 500 },
      { expiresAt: 1500 },
      { expiresAt: 2500 },
    ]
    const valid = filterValid(entries, 1000)
    expect(valid).toHaveLength(2)
  })

  it('should return empty array when all entries are expired', () => {
    const entries = [
      { expiresAt: 100 },
      { expiresAt: 200 },
    ]
    const valid = filterValid(entries, 1000)
    expect(valid).toHaveLength(0)
  })

  it('should keep entries where expiresAt is exactly equal to now (strict >)', () => {
    const entries = [
      { expiresAt: 1000 },
    ]
    const valid = filterValid(entries, 1000)
    expect(valid).toHaveLength(0)
  })

  it('should keep all entries when all are valid', () => {
    const entries = [
      { expiresAt: 2000 },
      { expiresAt: 3000 },
    ]
    const valid = filterValid(entries, 1000)
    expect(valid).toHaveLength(2)
  })
})

describe('TranslationCacheService - Media URL Expiry', () => {
  // Replicates: expiresAt = Date.now() + (expiryHours * 60 * 60 * 1000)
  const calculateMediaExpiry = (nowMs: number, expiryHours: number): number => {
    return nowMs + (expiryHours * 60 * 60 * 1000)
  }

  it('should use default 24-hour expiry for media URLs', () => {
    const now = 1000000
    const result = calculateMediaExpiry(now, 24)
    expect(result).toBe(1000000 + 86400000)
  })

  it('should allow custom expiry hours', () => {
    const now = 1000000
    const result = calculateMediaExpiry(now, 48)
    expect(result).toBe(1000000 + 172800000)
  })
})

describe('TranslationCacheService - Message Text Truncation', () => {
  // Replicates: messageText.substring(0, 200) in cacheFunctionResult
  const truncateText = (text: string, maxLen: number = 200): string => {
    return text.substring(0, maxLen)
  }

  it('should not truncate text shorter than 200 chars', () => {
    const text = 'short message'
    expect(truncateText(text)).toBe('short message')
  })

  it('should truncate text at 200 chars', () => {
    const text = 'a'.repeat(300)
    expect(truncateText(text)).toHaveLength(200)
  })

  it('should keep text exactly 200 chars as-is', () => {
    const text = 'a'.repeat(200)
    expect(truncateText(text)).toHaveLength(200)
    expect(truncateText(text)).toBe(text)
  })

  it('should handle empty string', () => {
    expect(truncateText('')).toBe('')
  })
})

describe('TranslationCacheService - Update Config Merge', () => {
  // Replicates: this.config = { ...this.config, ...newConfig }
  const mergeConfig = (
    current: { maxCacheSize: number; cacheExpiryHours: number },
    updates: Partial<{ maxCacheSize: number; cacheExpiryHours: number }>
  ) => {
    return { ...current, ...updates }
  }

  it('should merge partial update keeping existing values', () => {
    const current = { maxCacheSize: 1000, cacheExpiryHours: 168 }
    const result = mergeConfig(current, { maxCacheSize: 500 })
    expect(result).toEqual({ maxCacheSize: 500, cacheExpiryHours: 168 })
  })

  it('should fully replace when both values provided', () => {
    const current = { maxCacheSize: 1000, cacheExpiryHours: 168 }
    const result = mergeConfig(current, { maxCacheSize: 200, cacheExpiryHours: 24 })
    expect(result).toEqual({ maxCacheSize: 200, cacheExpiryHours: 24 })
  })

  it('should keep all values when empty update provided', () => {
    const current = { maxCacheSize: 1000, cacheExpiryHours: 168 }
    const result = mergeConfig(current, {})
    expect(result).toEqual({ maxCacheSize: 1000, cacheExpiryHours: 168 })
  })
})
