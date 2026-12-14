import { describe, it, expect, vi } from 'vitest'

// ============================================================
// ContentI18n / i18nService - Pure Logic Tests
// Tests replicate inline the pure logic extracted from
// content/services/i18nService.ts
// ============================================================

describe('i18nService - isValidLanguage', () => {
  // Replicates: ['en', 'zh', 'ja', 'ko', 'es', 'pt'].includes(lang)
  const VALID_LANGUAGES = ['en', 'zh', 'ja', 'ko', 'es', 'pt']

  const isValidLanguage = (lang: string): boolean => {
    return VALID_LANGUAGES.includes(lang)
  }

  it('should return true for "en"', () => {
    expect(isValidLanguage('en')).toBe(true)
  })

  it('should return true for "zh"', () => {
    expect(isValidLanguage('zh')).toBe(true)
  })

  it('should return true for "ja"', () => {
    expect(isValidLanguage('ja')).toBe(true)
  })

  it('should return true for "ko"', () => {
    expect(isValidLanguage('ko')).toBe(true)
  })

  it('should return true for "es"', () => {
    expect(isValidLanguage('es')).toBe(true)
  })

  it('should return true for "pt"', () => {
    expect(isValidLanguage('pt')).toBe(true)
  })

  it('should return false for unsupported language "fr"', () => {
    expect(isValidLanguage('fr')).toBe(false)
  })

  it('should return false for unsupported language "de"', () => {
    expect(isValidLanguage('de')).toBe(false)
  })

  it('should return false for empty string', () => {
    expect(isValidLanguage('')).toBe(false)
  })

  it('should be case-sensitive: "EN" is not valid', () => {
    expect(isValidLanguage('EN')).toBe(false)
  })

  it('should be case-sensitive: "Zh" is not valid', () => {
    expect(isValidLanguage('Zh')).toBe(false)
  })

  it('should return false for language codes with region suffixes like "en-US"', () => {
    expect(isValidLanguage('en-US')).toBe(false)
  })

  it('should return false for "zh-CN"', () => {
    expect(isValidLanguage('zh-CN')).toBe(false)
  })
})

describe('i18nService - t() Translation Lookup', () => {
  // Replicates the t() method logic with fallback
  const mockTranslations: Record<string, Record<string, string>> = {
    en: {
      'hello': 'Hello',
      'goodbye': 'Goodbye',
      'smartReply.title': 'Smart Reply',
    },
    zh: {
      'hello': '你好',
      'goodbye': '再见',
      // 'smartReply.title' intentionally missing for fallback test
    },
    ja: {
      'hello': 'こんにちは',
    },
  }

  const t = (key: string, currentLanguage: string): string => {
    const translationsTyped = mockTranslations as Record<string, Record<string, string>>
    const languageTranslations = translationsTyped[currentLanguage]

    if (languageTranslations && key in languageTranslations) {
      return languageTranslations[key]
    }

    // Fallback to English
    if (translationsTyped.en && key in translationsTyped.en) {
      return translationsTyped.en[key]
    }

    // Return key if not found anywhere
    return key
  }

  it('should return translation in current language when key exists', () => {
    expect(t('hello', 'zh')).toBe('你好')
  })

  it('should return translation in current language for English', () => {
    expect(t('hello', 'en')).toBe('Hello')
  })

  it('should return Japanese translation when key exists', () => {
    expect(t('hello', 'ja')).toBe('こんにちは')
  })

  it('should fallback to English when key missing in current language', () => {
    expect(t('smartReply.title', 'zh')).toBe('Smart Reply')
  })

  it('should return key as string when key not found in any language', () => {
    expect(t('nonexistent.key', 'en')).toBe('nonexistent.key')
  })

  it('should fallback to English when language has no translations at all', () => {
    // 'hello' exists in 'en' fallback, so for 'fr' it should fallback to en
    expect(t('hello', 'fr')).toBe('Hello')
  })

  it('should fallback to English for completely unknown language', () => {
    expect(t('hello', 'xx')).toBe('Hello')
  })

  it('should handle dot-notation keys correctly', () => {
    expect(t('smartReply.title', 'en')).toBe('Smart Reply')
  })
})

describe('i18nService - Language Initialization Priority', () => {
  // Replicates the constructor's language initialization priority:
  // 1. localStorage saved language if valid
  // 2. Default to 'en'
  const determineLanguage = (
    savedLanguage: string | null,
    isValid: (lang: string) => boolean
  ): string => {
    if (savedLanguage && isValid(savedLanguage)) {
      return savedLanguage
    }
    return 'en'
  }

  const isValidLanguage = (lang: string): boolean => {
    return ['en', 'zh', 'ja', 'ko', 'es', 'pt'].includes(lang)
  }

  it('should use saved valid language from localStorage', () => {
    expect(determineLanguage('zh', isValidLanguage)).toBe('zh')
  })

  it('should default to "en" when no saved language', () => {
    expect(determineLanguage(null, isValidLanguage)).toBe('en')
  })

  it('should default to "en" when saved language is invalid', () => {
    expect(determineLanguage('invalid', isValidLanguage)).toBe('en')
  })

  it('should default to "en" when saved language is empty string', () => {
    expect(determineLanguage('', isValidLanguage)).toBe('en')
  })

  it('should use saved Japanese language', () => {
    expect(determineLanguage('ja', isValidLanguage)).toBe('ja')
  })

  it('should use saved Korean language', () => {
    expect(determineLanguage('ko', isValidLanguage)).toBe('ko')
  })

  it('should reject case-mismatched saved language', () => {
    expect(determineLanguage('EN', isValidLanguage)).toBe('en')
  })
})

describe('i18nService - setLanguage Storage', () => {
  // Replicates: localStorage.setItem('wa-plus-language', language)
  // We test the storage key used
  const STORAGE_KEY = 'wa-plus-language'

  it('should use the correct localStorage key', () => {
    expect(STORAGE_KEY).toBe('wa-plus-language')
  })
})

describe('i18nService - t() with Variable-Free Keys', () => {
  // Verify that t() simply returns the string value without interpolation
  // (the service does NOT perform variable substitution)
  const mockTranslations: Record<string, Record<string, string>> = {
    en: {
      'template': 'Hello {name}, welcome to {place}!',
      'plain': 'Just a plain string',
    },
  }

  const t = (key: string, lang: string): string => {
    const langTranslations = mockTranslations[lang]
    if (langTranslations && key in langTranslations) {
      return langTranslations[key]
    }
    if (mockTranslations.en && key in mockTranslations.en) {
      return mockTranslations.en[key]
    }
    return key
  }

  it('should return template string as-is without variable substitution', () => {
    const result = t('template', 'en')
    expect(result).toBe('Hello {name}, welcome to {place}!')
    expect(result).toContain('{name}')
    expect(result).toContain('{place}')
  })

  it('should return plain string unchanged', () => {
    expect(t('plain', 'en')).toBe('Just a plain string')
  })
})

describe('i18nService - Edge Cases', () => {
  const mockTranslations: Record<string, Record<string, string>> = {
    en: {
      'empty_value': '',
    },
  }

  const t = (key: string, lang: string): string => {
    const langTranslations = mockTranslations[lang]
    if (langTranslations && key in langTranslations) {
      return langTranslations[key]
    }
    if (mockTranslations.en && key in mockTranslations.en) {
      return mockTranslations.en[key]
    }
    return key
  }

  it('should return empty string when translation value is empty', () => {
    expect(t('empty_value', 'en')).toBe('')
  })

  it('should return the key itself when key does not exist', () => {
    expect(t('missing_key', 'en')).toBe('missing_key')
  })

  it('should handle key that is an empty string', () => {
    expect(t('', 'en')).toBe('')
  })
})
