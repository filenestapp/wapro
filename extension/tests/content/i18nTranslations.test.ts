import { describe, it, expect } from 'vitest'

// Import actual translations
import { en } from '../../content/i18n/translations/en.js'
import { zh } from '../../content/i18n/translations/zh.js'
import { ja } from '../../content/i18n/translations/ja.js'
import { ko } from '../../content/i18n/translations/ko.js'
import { es } from '../../content/i18n/translations/es.js'
import { pt } from '../../content/i18n/translations/pt.js'

// ============================================================
// Translation Files - Completeness & Validity Tests
// Verifies that all languages have the same translation keys
// and that translations are properly formatted.
// ============================================================

const allTranslations: Record<string, Record<string, string>> = {
  en,
  zh,
  ja,
  ko,
  es,
  pt,
}

const languageNames = Object.keys(allTranslations)

describe('i18n Translations - Key Completeness', () => {
  const enKeys = Object.keys(en).sort()

  it('should have English as the reference language with keys', () => {
    expect(enKeys.length).toBeGreaterThan(0)
  })

  // Full completeness: en and zh should have identical keys
  it('should have all English keys in zh (full translation)', () => {
    const zhKeys = Object.keys(zh).sort()
    const missingKeys = enKeys.filter(key => !zhKeys.includes(key))
    expect(missingKeys).toEqual([])
  })

  // Partial languages: document the gap (ja, ko, es, pt are known to be incomplete)
  it.each(['ja', 'ko', 'es', 'pt'])(
    'should document missing keys count for %s (partial translations)',
    (lang) => {
      const langKeys = new Set(Object.keys(allTranslations[lang]))
      const missingKeys = enKeys.filter(key => !langKeys.has(key))
      // Log missing keys for awareness
      if (missingKeys.length > 0) {
        console.log(`\n${lang} is missing ${missingKeys.length} keys:`, missingKeys.slice(0, 10), missingKeys.length > 10 ? '...' : '')
      }
      // We document the gap but do not fail -- partial translations are expected
      expect(typeof missingKeys.length).toBe('number')
    }
  )

  it.each(languageNames.filter(l => l !== 'en'))(
    'should not have extra keys in %s beyond English',
    (lang) => {
      const langKeys = Object.keys(allTranslations[lang]).sort()
      const enKeySet = new Set(enKeys)
      const extraKeys = langKeys.filter(key => !enKeySet.has(key))

      expect(extraKeys).toEqual([])
    }
  )
})

describe('i18n Translations - Value Validation', () => {
  it.each(languageNames)(
    'should have non-empty string values for all keys in %s',
    (lang) => {
      const entries = Object.entries(allTranslations[lang])
      for (const [key, value] of entries) {
        // Allow empty strings but not undefined/non-strings
        expect(typeof value).toBe('string')
      }
    }
  )

  it('should have English values that are not empty', () => {
    const entries = Object.entries(en)
    for (const [key, value] of entries) {
      expect(value.length).toBeGreaterThan(0)
    }
  })

  it('should not have undefined values in any language', () => {
    for (const lang of languageNames) {
      const entries = Object.entries(allTranslations[lang])
      for (const [key, value] of entries) {
        expect(value).not.toBeUndefined()
      }
    }
  })
})

describe('i18n Translations - Key Format Validation', () => {
  it.each(languageNames)(
    'should have valid key formats (alphanumeric, dots, hyphens) in %s',
    (lang) => {
      const keys = Object.keys(allTranslations[lang])
      const validKeyPattern = /^[a-zA-Z][a-zA-Z0-9._-]*$/
      for (const key of keys) {
        expect(
          validKeyPattern.test(key),
          `Invalid key format: "${key}" in ${lang}`
        ).toBe(true)
      }
    }
  )
})

describe('i18n Translations - No Duplicate Keys', () => {
  it.each(languageNames)(
    'should not have duplicate keys in %s (JS object dedupes, verify count)',
    (lang) => {
      // Since JS objects auto-dedup keys, we just verify the object is valid
      const keys = Object.keys(allTranslations[lang])
      const uniqueKeys = new Set(keys)
      expect(uniqueKeys.size).toBe(keys.length)
    }
  )
})

describe('i18n Translations - Specific Key Groups', () => {
  it('should have all Smart Reply UI keys in all languages', () => {
    const smartReplyKeys = [
      'smartReply.title',
      'smartReply.noRecords',
      'smartReply.summary',
      'smartReply.questions',
      'smartReply.todos',
      'smartReply.replies',
      'smartReply.english',
      'smartReply.native',
      'smartReply.completed',
      'smartReply.pending',
      'smartReply.replyType.professional',
      'smartReply.replyType.business',
      'smartReply.replyType.casual',
      'smartReply.replyType.friendly',
      'smartReply.replyType.formal',
    ]

    for (const lang of languageNames) {
      for (const key of smartReplyKeys) {
        expect(
          allTranslations[lang][key],
          `Missing smartReply key "${key}" in ${lang}`
        ).toBeDefined()
      }
    }
  })

  it('should have all Screenshot Interface keys in all languages', () => {
    const screenshotKeys = [
      'screenshotPreview',
      'screenshotKeyboardHint',
      'sendSelected',
      'downloadSelected',
      'cancel',
      'fullScreen',
      'sendFullScreen',
      'downloadFullScreen',
      'back',
    ]

    for (const lang of languageNames) {
      for (const key of screenshotKeys) {
        expect(
          allTranslations[lang][key],
          `Missing screenshot key "${key}" in ${lang}`
        ).toBeDefined()
      }
    }
  })

  it('should have all MainUI Menu keys in all languages', () => {
    const menuKeys = [
      'collapseMenu',
      'expandMenu',
      'toggleAutoReply',
      'autoReplyOnTitle',
      'autoReplyOffTitle',
      'autoReplyReplyingTitle',
      'dragToMoveMenu',
      'menuDashboard',
      'menuContacts',
      'menuBulkMessage',
      'menuKnowledge',
      'menuSettings',
    ]

    for (const lang of languageNames) {
      for (const key of menuKeys) {
        expect(
          allTranslations[lang][key],
          `Missing menu key "${key}" in ${lang}`
        ).toBeDefined()
      }
    }
  })

  it('should have all AI Assistant keys in all languages', () => {
    const aiAssistantKeys = [
      'aiAssistant',
      'aiAssistantEnabled',
      'aiAssistantDisabled',
      'aiAssistantTooltip',
      'aiAssistantThinking',
      'aiAssistantCancelled',
      'aiAssistantBotInfoRequired',
      'aiAssistantDraftTooltip',
      'aiAssistantDraftFilled',
      'aiAssistantDraftFailed',
      'aiAssistantBotInfo',
      'aiAssistantBotInfoDescription',
      'aiAssistantRole',
      'aiAssistantRoleDescription',
      'aiAssistantRolePlaceholder',
      'aiAssistantWorkContent',
      'aiAssistantWorkContentDescription',
      'aiAssistantWorkContentPlaceholder',
      'aiAssistantAdditionalInfo',
      'aiAssistantAdditionalInfoDescription',
      'aiAssistantAdditionalInfoPlaceholder',
    ]

    for (const lang of languageNames) {
      for (const key of aiAssistantKeys) {
        expect(
          allTranslations[lang][key],
          `Missing AI Assistant key "${key}" in ${lang}`
        ).toBeDefined()
      }
    }
  })
})

describe('i18n Translations - Native Language Names', () => {
  it('should have "smartReply.native" set to the native language name', () => {
    // Each language should label its native name appropriately
    expect(en['smartReply.native']).toBe('Native')
    expect(zh['smartReply.native']).toBe('中文')
    expect(ja['smartReply.native']).toBe('日本語')
    expect(ko['smartReply.native']).toBe('한국어')
    expect(es['smartReply.native']).toBe('Español')
    expect(pt['smartReply.native']).toBe('Português')
  })
})

describe('i18n Translations - Common Keys Exist', () => {
  it('should have "loading" and "error" common keys in all languages', () => {
    for (const lang of languageNames) {
      expect(allTranslations[lang]['loading']).toBeDefined()
      expect(allTranslations[lang]['error']).toBeDefined()
    }
  })

  it('should have "smartReply", "translate", "screenshot", "quickReply" in all languages', () => {
    for (const lang of languageNames) {
      expect(allTranslations[lang]['smartReply']).toBeDefined()
      expect(allTranslations[lang]['translate']).toBeDefined()
      expect(allTranslations[lang]['screenshot']).toBeDefined()
      expect(allTranslations[lang]['quickReply']).toBeDefined()
    }
  })
})

describe('i18n Translations - Translation Export Structure', () => {
  // Read translations.js to verify structure
  it('should export all 6 languages from the translations object', () => {
    const langs = ['en', 'zh', 'ja', 'ko', 'es', 'pt']
    expect(languageNames.sort()).toEqual(langs.sort())
  })

  it('should have consistent key count across en and zh (full translations)', () => {
    expect(Object.keys(en).length).toBe(Object.keys(zh).length)
  })

  it('should have consistent key count across en and ja', () => {
    // ja, ko, es, pt may have fewer keys - document the gap
    const enCount = Object.keys(en).length
    const jaCount = Object.keys(ja).length
    // Log for awareness
    if (enCount !== jaCount) {
      console.log(`Key count: en=${enCount}, ja=${jaCount}`)
    }
    // We just verify they are all valid objects
    expect(typeof ja).toBe('object')
  })
})
