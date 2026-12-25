import { expect, it, vi } from 'vitest'
import { continues, hasLines } from '../../src/utils/sameNote'

it.each([
  ['likes blue and red', 'likes blue', true],
  ['likes blue, red', 'likes blue', true],
  ['likes blue', 'likes blue', true],
  ['one\ntwo', 'one', true],
  ['not interested', 'no', false],
  ['12 boxes', '1', false],
  ['likes red', 'likes blue', false],
  ['anything', '', false],
  ['客户喜欢蓝色和红色', '客户喜欢蓝色', true],
  ['客户喜欢蓝色，下周再联系', '客户喜欢蓝色', true],
  ['不要', '不', false],
  ['明天联系', '明', false],
])('%s continues %s: %s', (text, start, expected) => {
  expect(continues(text, start)).toBe(expected)
})

it('compares whole lines, without the spaces around them', () => {
  expect(hasLines('one\n  two\nthree', 'two')).toBe(true)
  expect(hasLines('one\ntwo\nthree', ' one \ntwo')).toBe(true)
  expect(hasLines('one\ntwo\nthree', 'one\nthree')).toBe(false)
  expect(hasLines('not interested', 'no')).toBe(false)
})

it('works in a browser that does not know words', async () => {
  vi.resetModules()
  vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined })
  const { continues: plain } = await import('../../src/utils/sameNote')
  vi.unstubAllGlobals()
  expect(plain('likes blue, red', 'likes blue')).toBe(true)
  expect(plain('not interested', 'no')).toBe(false)
  expect(plain('不要', '不')).toBe(false)
})
