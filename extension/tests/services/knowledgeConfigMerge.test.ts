import { describe, expect, it } from 'vitest'
import {
  mergeKnowledgeConfigByTitle,
  normalizeKnowledgeTitle,
} from '../../src/services/sync/knowledgeConfigMerge'

describe('knowledge public configuration title merge', () => {
  it('normalizes case, Unicode width, and whitespace', () => {
    expect(normalizeKnowledgeTitle('  ＦＡＱ　Hours  ')).toBe('faq hours')
  })

  it('retains the local id when a public entry has the same title', () => {
    const result = mergeKnowledgeConfigByTitle(
      [{ id: 'public-id', title: 'FAQ', answer: 'Central answer' }],
      [{ id: 'local-id', title: ' faq ', answer: 'Local answer' }]
    )

    expect(result.entries).toEqual([{
      id: 'local-id',
      title: 'FAQ',
      answer: 'Central answer',
    }])
    expect(result.duplicateLocalIds).toEqual([])
  })

  it('removes extra local records with the same title', () => {
    const result = mergeKnowledgeConfigByTitle(
      [{ id: 'public-id', title: 'FAQ', answer: 'Central answer' }],
      [
        { id: 'local-id-1', title: 'FAQ' },
        { id: 'local-id-2', title: 'faq' },
      ]
    )

    expect(result.entries[0].id).toBe('local-id-1')
    expect(result.duplicateLocalIds).toEqual(['local-id-2'])
  })

  it('does not create duplicate public entries with the same title', () => {
    const result = mergeKnowledgeConfigByTitle(
      [
        { id: 'first', title: 'FAQ', answer: 'First' },
        { id: 'second', title: ' faq ', answer: 'Second' },
      ],
      []
    )

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0].answer).toBe('First')
    expect(result.skippedDuplicateTitles).toBe(1)
  })

  it('keeps new titles as new entries', () => {
    const result = mergeKnowledgeConfigByTitle(
      [{ id: 'public-id', title: 'New FAQ', answer: 'Answer' }],
      [{ id: 'local-id', title: 'Existing FAQ' }]
    )

    expect(result.entries[0].id).toBe('public-id')
    expect(result.duplicateLocalIds).toEqual([])
  })
})
