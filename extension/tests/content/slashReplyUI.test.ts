import { describe, expect, it } from 'vitest'
import { parseSlashQuery, rankQuickReplies } from '../../content/services/ui/SlashReplyUI'

describe('"/" quick replies', () => {
  it('only reacts when the whole message box is a slash command', () => {
    expect(parseSlashQuery('/')).toBe('')
    expect(parseSlashQuery('/pa')).toBe('pa')
    expect(parseSlashQuery('/pa\n')).toBe('pa')
    expect(parseSlashQuery('hello /pa')).toBeNull()
    expect(parseSlashQuery('/pa more')).toBeNull()
    expect(parseSlashQuery('/pa ')).toBeNull()
    expect(parseSlashQuery('https://example.com')).toBeNull()
    expect(parseSlashQuery('')).toBeNull()
  })

  it('puts title prefix matches first and skips non-text entries', () => {
    const entries = [
      { title: 'Shipping', answer: 'We pack the same day' },
      { title: 'Payment', answer: 'Bank transfer' },
      { title: 'Paid already', answer: 'Thanks!' },
      { title: 'Packing flow', answer: 'x', type: 'workflow' },
    ]
    expect(rankQuickReplies(entries, 'pa').map((e) => e.title)).toEqual([
      'Payment',
      'Paid already',
      'Shipping',
    ])
    expect(rankQuickReplies(entries, '').map((e) => e.title)).toEqual([
      'Shipping',
      'Payment',
      'Paid already',
    ])
    expect(rankQuickReplies(entries, 'zzz')).toEqual([])
  })
})
