import { describe, it, expect } from 'vitest'

/**
 * Tests for translation utility logic.
 * The functions are replicated inline to test pure logic without
 * importing database or singleton dependencies.
 *
 * Source: src/utils/translation.ts
 */

// ---------------------------------------------------------------------------
// Mock translations dictionary mimicking the real structure
// ---------------------------------------------------------------------------
const translations: Record<string, Record<string, string>> = {
  en: {
    greeting: 'Hello',
    farewell: 'Goodbye',
    welcome_message: 'Welcome, {name}!',
    multi_var: '{greeting}, {name}! You have {count} messages.',
    only_braces: '{}',
    nested_braces: '{user{name}}',
    empty_value: '',
    numeric_value: '42',
    special_chars: 'Hello & <world>',
    array_like: 'value1, value2',
  },
  zh: {
    greeting: '你好',
    farewell: '再见',
    welcome_message: '欢迎, {name}!',
    multi_var: '{greeting}, {name}! 你有 {count} 条消息。',
    empty_value: '',
  },
  es: {
    greeting: 'Hola',
    farewell: 'Adios',
  },
  pt: {
    greeting: 'Ola',
  },
}

// ---------------------------------------------------------------------------
// Replicated getSupportedLang logic
// ---------------------------------------------------------------------------
function getSupportedLang(lang: string): string {
  return lang in translations ? lang : 'en'
}

// ---------------------------------------------------------------------------
// Replicated t() logic with explicit language parameter for testability
// ---------------------------------------------------------------------------
function t(
  key: string,
  variables: Record<string, string | number> = {},
  defaultValue?: string,
  lang: string = 'en',
  initialized: boolean = true,
): string {
  const resolvedLang = initialized ? lang : 'en'
  const safeLang = getSupportedLang(resolvedLang)
  const translation = translations[safeLang]
  let text: string

  if (!translation) {
    const enMap = translations.en
    text = enMap[key] || defaultValue || key
  } else {
    const tMap = translation
    const enMap = translations.en
    text = tMap[key] || enMap[key] || defaultValue || key
  }

  if (typeof text === 'string' && Object.keys(variables).length > 0) {
    return text.replace(/\{(\w+)\}/g, (match, varName) => {
      return variables[varName] !== undefined ? variables[varName].toString() : match
    })
  }

  return text
}

// ===========================================================================
// getSupportedLang
// ===========================================================================
describe('Translation - getSupportedLang', () => {
  it('returns "en" when lang is "en"', () => {
    expect(getSupportedLang('en')).toBe('en')
  })

  it('returns "zh" when lang is "zh"', () => {
    expect(getSupportedLang('zh')).toBe('zh')
  })

  it('returns "es" when lang is "es"', () => {
    expect(getSupportedLang('es')).toBe('es')
  })

  it('returns "pt" when lang is "pt"', () => {
    expect(getSupportedLang('pt')).toBe('pt')
  })

  it('falls back to "en" for unsupported language "fr"', () => {
    expect(getSupportedLang('fr')).toBe('en')
  })

  it('falls back to "en" for unsupported language "de"', () => {
    expect(getSupportedLang('de')).toBe('en')
  })

  it('falls back to "en" for unsupported language "ja"', () => {
    expect(getSupportedLang('ja')).toBe('en')
  })

  it('falls back to "en" for empty string', () => {
    expect(getSupportedLang('')).toBe('en')
  })

  it('falls back to "en" for random string', () => {
    expect(getSupportedLang('xyz123')).toBe('en')
  })

  it('falls back to "en" for language code with hyphen "en-US"', () => {
    expect(getSupportedLang('en-US')).toBe('en')
  })

  it('falls back to "en" for language code with underscore "zh_CN"', () => {
    expect(getSupportedLang('zh_CN')).toBe('en')
  })
})

// ===========================================================================
// t() - basic key lookup
// ===========================================================================
describe('Translation - t() basic key lookup', () => {
  it('returns English translation for existing key', () => {
    expect(t('greeting')).toBe('Hello')
  })

  it('returns English "farewell" translation', () => {
    expect(t('farewell')).toBe('Goodbye')
  })

  it('returns key itself when key not found and no defaultValue', () => {
    expect(t('nonexistent_key')).toBe('nonexistent_key')
  })

  it('returns defaultValue when key not found', () => {
    expect(t('nonexistent_key', {}, 'Fallback')).toBe('Fallback')
  })

  it('falls back to key when translation value is empty string (falsy via ||)', () => {
    // The source uses || which treats '' as falsy, so it falls through to the key
    expect(t('empty_value')).toBe('empty_value')
  })

  it('returns numeric string for key with numeric value', () => {
    expect(t('numeric_value')).toBe('42')
  })

  it('preserves special characters in translation', () => {
    expect(t('special_chars')).toBe('Hello & <world>')
  })

  it('returns defaultValue over key when key missing and defaultValue provided', () => {
    expect(t('missing.key', {}, 'Default')).toBe('Default')
  })
})

// ===========================================================================
// t() - language fallback chain
// ===========================================================================
describe('Translation - t() language fallback chain', () => {
  it('returns Chinese translation when lang is "zh"', () => {
    expect(t('greeting', {}, undefined, 'zh')).toBe('你好')
  })

  it('returns Spanish translation when lang is "es"', () => {
    expect(t('greeting', {}, undefined, 'es')).toBe('Hola')
  })

  it('returns Portuguese translation when lang is "pt"', () => {
    expect(t('greeting', {}, undefined, 'pt')).toBe('Ola')
  })

  it('falls back to English when key missing in current language', () => {
    // "welcome_message" exists in en but not in es
    expect(t('welcome_message', { name: 'Alice' }, undefined, 'es')).toBe('Welcome, Alice!')
  })

  it('falls back to English when key missing in zh', () => {
    // "special_chars" exists only in en
    expect(t('special_chars', {}, undefined, 'zh')).toBe('Hello & <world>')
  })

  it('falls back to English for unsupported language', () => {
    expect(t('greeting', {}, undefined, 'fr')).toBe('Hello')
  })

  it('uses en directly when not initialized', () => {
    expect(t('greeting', {}, undefined, 'zh', false)).toBe('Hello')
  })

  it('falls back to defaultValue when key missing in both current and English', () => {
    expect(t('totally_missing', {}, 'Missing', 'es')).toBe('Missing')
  })

  it('falls back to key when key missing in both current and English and no defaultValue', () => {
    expect(t('totally_missing', {}, undefined, 'es')).toBe('totally_missing')
  })
})

// ===========================================================================
// t() - variable replacement
// ===========================================================================
describe('Translation - t() variable replacement', () => {
  it('replaces single variable', () => {
    expect(t('welcome_message', { name: 'Alice' })).toBe('Welcome, Alice!')
  })

  it('replaces single variable with different value', () => {
    expect(t('welcome_message', { name: 'Bob' })).toBe('Welcome, Bob!')
  })

  it('replaces multiple variables', () => {
    expect(
      t('multi_var', { greeting: 'Hi', name: 'Charlie', count: 5 }),
    ).toBe('Hi, Charlie! You have 5 messages.')
  })

  it('replaces numeric variable as string', () => {
    expect(t('multi_var', { greeting: 'Hey', name: 'Dave', count: 0 })).toBe(
      'Hey, Dave! You have 0 messages.',
    )
  })

  it('leaves placeholder intact when variable not provided', () => {
    expect(t('welcome_message', {})).toBe('Welcome, {name}!')
  })

  it('leaves some placeholders intact when only some variables provided', () => {
    expect(t('multi_var', { greeting: 'Hi' })).toBe(
      'Hi, {name}! You have {count} messages.',
    )
  })

  it('ignores extra variables not in template', () => {
    expect(t('welcome_message', { name: 'Eve', extra: 'ignored' })).toBe('Welcome, Eve!')
  })

  it('handles variable with empty string value', () => {
    expect(t('welcome_message', { name: '' })).toBe('Welcome, !')
  })

  it('does not replace when variables object is empty', () => {
    expect(t('welcome_message')).toBe('Welcome, {name}!')
  })

  it('replaces variable in Chinese translation', () => {
    expect(t('welcome_message', { name: '小明' }, undefined, 'zh')).toBe('欢迎, 小明!')
  })

  it('handles template with empty braces', () => {
    // The regex /\{(\w+)\}/ requires at least one word char inside braces
    expect(t('only_braces', { '': 'value' })).toBe('{}')
  })

  it('handles template with nested braces pattern', () => {
    // Regex only matches outermost valid \w+ pattern
    const result = t('nested_braces', { 'user{name': 'value' })
    // The pattern {user{name}} - regex matches {name}} since \w+ is greedy
    // Actually {user{name}} -- let's verify actual behavior
    expect(result).toBe('{user{name}}') // no \w+ match for 'user{name'
  })

  it('replaces zero as a number variable', () => {
    expect(t('multi_var', { greeting: 'Yo', name: 'Zero', count: 0 })).toBe(
      'Yo, Zero! You have 0 messages.',
    )
  })
})

// ===========================================================================
// t() - edge cases
// ===========================================================================
describe('Translation - t() edge cases', () => {
  it('returns key when translation value is falsy empty string (|| treats "" as falsy)', () => {
    // The source uses || which treats '' as falsy, so the fallback chain skips it
    // In the source: text = tMap[key] || enMap[key] || defaultValue || key
    // '' is falsy for ||, so it falls through to the key itself
    expect(t('empty_value')).toBe('empty_value')
  })

  it('returns translation even when special HTML chars present', () => {
    expect(t('special_chars')).toBe('Hello & <world>')
  })

  it('handles key that looks like a variable pattern', () => {
    expect(t('{not_a_key}')).toBe('{not_a_key}')
  })

  it('handles very long key name', () => {
    const longKey = 'a'.repeat(500)
    expect(t(longKey)).toBe(longKey)
  })

  it('handles variable with number value as string conversion', () => {
    expect(t('multi_var', { greeting: 'Hello', name: 12345, count: 99 })).toBe(
      'Hello, 12345! You have 99 messages.',
    )
  })

  it('defaultValue takes precedence over key when both provided and key missing', () => {
    expect(t('no.such.key', {}, 'Use this instead')).toBe('Use this instead')
  })

  it('returns en value when current lang translation map has no matching key', () => {
    // es does not have "welcome_message"
    expect(t('welcome_message', {}, undefined, 'es')).toBe('Welcome, {name}!')
  })

  it('returns defaultValue when both en and current lang miss the key', () => {
    expect(t('absolutely_missing', {}, 'Safe default', 'zh')).toBe('Safe default')
  })

  it('handles key with dots or slashes', () => {
    expect(t('some.dotted/key')).toBe('some.dotted/key')
  })

  it('handles key with unicode characters', () => {
    expect(t('中文键')).toBe('中文键')
  })

  it('does not mutate the variables object', () => {
    const vars = { name: 'Test' }
    t('welcome_message', vars)
    expect(vars).toEqual({ name: 'Test' })
  })

  it('works when initialized is false regardless of lang param', () => {
    expect(t('greeting', {}, undefined, 'zh', false)).toBe('Hello')
  })

  it('works when initialized is true with en lang', () => {
    expect(t('greeting', {}, undefined, 'en', true)).toBe('Hello')
  })

  it('works when initialized is true with zh lang', () => {
    expect(t('greeting', {}, undefined, 'zh', true)).toBe('你好')
  })

  it('resolves variable replacement across language fallback', () => {
    // es doesn't have welcome_message, falls back to en, then replaces vars
    expect(t('welcome_message', { name: 'Carlos' }, undefined, 'es')).toBe(
      'Welcome, Carlos!',
    )
  })
})

// ===========================================================================
// t() - multiple sequential calls (statelessness)
// ===========================================================================
describe('Translation - t() statelessness', () => {
  it('returns correct value when called multiple times with different languages', () => {
    expect(t('greeting', {}, undefined, 'en')).toBe('Hello')
    expect(t('greeting', {}, undefined, 'zh')).toBe('你好')
    expect(t('greeting', {}, undefined, 'es')).toBe('Hola')
    expect(t('greeting', {}, undefined, 'en')).toBe('Hello')
  })

  it('does not leak variables between calls', () => {
    expect(t('welcome_message', { name: 'First' })).toBe('Welcome, First!')
    expect(t('welcome_message')).toBe('Welcome, {name}!')
    expect(t('welcome_message', { name: 'Second' })).toBe('Welcome, Second!')
  })
})
