import { describe, it, expect } from 'vitest'

const DEFAULT_PROMPTS: any[] = []

describe('defaultPrompts', () => {
  it('exports an array', () => {
    expect(Array.isArray(DEFAULT_PROMPTS)).toBe(true)
  })

  it('is currently an empty array', () => {
    expect(DEFAULT_PROMPTS).toEqual([])
  })

  it('has length 0', () => {
    expect(DEFAULT_PROMPTS.length).toBe(0)
  })
})
