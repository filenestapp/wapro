import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  normalizeDateValue,
  normalizeKnowledgeTags,
  generateKnowledgeEntryId,
  normalizeKnowledgeEntryForInsert,
  normalizeKnowledgeEntryForUpdate,
  toOptionalDate,
  normalizeMessageForInsert,
  normalizeMessageForUpdate,
  normalizeTodoForInsert,
  normalizeTodoForUpdate,
} from '../../src/utils/database/normalizers'
import type { DbKnowledgeEntry, DbMessage, DbTodo } from '../../src/types/whatsapp'

// ============================================================================
// normalizeDateValue
// ============================================================================

describe('normalizeDateValue', () => {
  it('returns a Date instance as-is', () => {
    const date = new Date('2025-06-15T12:00:00Z')
    const result = normalizeDateValue(date)
    expect(result).toBe(date)
  })

  it('parses an ISO date string into a Date', () => {
    const result = normalizeDateValue('2025-06-15T12:00:00Z')
    expect(result).toBeInstanceOf(Date)
    expect(result.toISOString()).toBe('2025-06-15T12:00:00.000Z')
  })

  it('parses a non-ISO date string into a Date', () => {
    const result = normalizeDateValue('June 15, 2025')
    expect(result).toBeInstanceOf(Date)
    expect(result.getFullYear()).toBe(2025)
    expect(result.getMonth()).toBe(5) // 0-indexed, June = 5
  })

  it('returns current date for an invalid date string', () => {
    const before = Date.now()
    const result = normalizeDateValue('not-a-date')
    const after = Date.now()
    expect(result).toBeInstanceOf(Date)
    expect(result.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.getTime()).toBeLessThanOrEqual(after)
  })

  it('returns current date for undefined', () => {
    const before = Date.now()
    const result = normalizeDateValue(undefined)
    const after = Date.now()
    expect(result).toBeInstanceOf(Date)
    expect(result.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.getTime()).toBeLessThanOrEqual(after)
  })

  it('returns current date for empty string', () => {
    const before = Date.now()
    const result = normalizeDateValue('')
    const after = Date.now()
    expect(result).toBeInstanceOf(Date)
    expect(result.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.getTime()).toBeLessThanOrEqual(after)
  })
})

// ============================================================================
// normalizeKnowledgeTags
// ============================================================================

describe('normalizeKnowledgeTags', () => {
  it('returns empty array for null', () => {
    expect(normalizeKnowledgeTags(null)).toEqual([])
  })

  it('returns empty array for undefined', () => {
    expect(normalizeKnowledgeTags(undefined)).toEqual([])
  })

  it('returns a trimmed string array from a string array', () => {
    expect(normalizeKnowledgeTags(['  tag1  ', ' tag2', 'tag3 '])).toEqual([
      'tag1',
      'tag2',
      'tag3',
    ])
  })

  it('filters out empty strings after trimming', () => {
    expect(normalizeKnowledgeTags(['tag1', '   ', '', 'tag2'])).toEqual(['tag1', 'tag2'])
  })

  it('converts non-string array items via String()', () => {
    expect(normalizeKnowledgeTags([123, true, null, undefined])).toEqual([
      '123',
      'true',
      'null',
      'undefined',
    ])
  })

  it('returns a single-element array for a string input', () => {
    expect(normalizeKnowledgeTags('  my-tag  ')).toEqual(['my-tag'])
  })

  it('returns empty array for a whitespace-only string', () => {
    expect(normalizeKnowledgeTags('   ')).toEqual([])
  })

  it('returns empty array for an empty string', () => {
    expect(normalizeKnowledgeTags('')).toEqual([])
  })

  it('converts a number to a single-element array', () => {
    expect(normalizeKnowledgeTags(42)).toEqual(['42'])
  })

  it('converts a boolean to a single-element array', () => {
    expect(normalizeKnowledgeTags(true)).toEqual(['true'])
  })

  it('returns empty array for an empty array input', () => {
    expect(normalizeKnowledgeTags([])).toEqual([])
  })
})

// ============================================================================
// generateKnowledgeEntryId
// ============================================================================

describe('generateKnowledgeEntryId', () => {
  it('returns a string', () => {
    expect(typeof generateKnowledgeEntryId()).toBe('string')
  })

  it('contains a hyphen separating timestamp from random portion', () => {
    const id = generateKnowledgeEntryId()
    const parts = id.split('-')
    // The format is `${Date.now()}-${random}`, so at minimum 2 parts
    expect(parts.length).toBeGreaterThanOrEqual(2)
  })

  it('starts with a numeric timestamp', () => {
    const id = generateKnowledgeEntryId()
    const beforeHyphen = id.split('-')[0]
    expect(Number.isNaN(Number(beforeHyphen))).toBe(false)
  })

  it('generates unique IDs on successive calls', () => {
    const id1 = generateKnowledgeEntryId()
    const id2 = generateKnowledgeEntryId()
    expect(id1).not.toBe(id2)
  })

  it('the random portion is alphanumeric', () => {
    const id = generateKnowledgeEntryId()
    const randomPart = id.split('-').slice(1).join('-')
    expect(/^[a-z0-9]+$/.test(randomPart)).toBe(true)
  })
})

// ============================================================================
// normalizeKnowledgeEntryForInsert
// ============================================================================

describe('normalizeKnowledgeEntryForInsert', () => {
  const minimalInput = {
    title: 'My Knowledge',
    answer: 'Some answer text',
  }

  it('auto-generates an ID when not provided', () => {
    const result = normalizeKnowledgeEntryForInsert(minimalInput)
    expect(result.id).toBeDefined()
    expect(typeof result.id).toBe('string')
    expect(result.id.length).toBeGreaterThan(0)
  })

  it('uses the provided ID when given', () => {
    const result = normalizeKnowledgeEntryForInsert({ ...minimalInput, id: 'custom-id-123' })
    expect(result.id).toBe('custom-id-123')
  })

  it('trims the title', () => {
    const result = normalizeKnowledgeEntryForInsert({ ...minimalInput, title: '  trimmed title  ' })
    expect(result.title).toBe('trimmed title')
  })

  it('preserves the answer as-is', () => {
    const result = normalizeKnowledgeEntryForInsert({ ...minimalInput, answer: 'raw answer' })
    expect(result.answer).toBe('raw answer')
  })

  it('normalizes tags from various inputs', () => {
    const withArrayTags = normalizeKnowledgeEntryForInsert({
      ...minimalInput,
      tags: [' a ', 'b'],
    })
    expect(withArrayTags.tags).toEqual(['a', 'b'])

    const withStringTags = normalizeKnowledgeEntryForInsert({
      ...minimalInput,
      tags: 'single-tag',
    })
    expect(withStringTags.tags).toEqual(['single-tag'])

    const withNullTags = normalizeKnowledgeEntryForInsert({ ...minimalInput, tags: null })
    expect(withNullTags.tags).toEqual([])
  })

  it('sets version to 1 by default', () => {
    const result = normalizeKnowledgeEntryForInsert(minimalInput)
    expect(result.version).toBe(1)
  })

  it('uses the provided version number', () => {
    const result = normalizeKnowledgeEntryForInsert({ ...minimalInput, version: 5 })
    expect(result.version).toBe(5)
  })

  it('sets version to 1 for a non-number version', () => {
    const result = normalizeKnowledgeEntryForInsert({ ...minimalInput, version: 'two' as unknown as number })
    expect(result.version).toBe(1)
  })

  it('sets createdAt to a Date', () => {
    const result = normalizeKnowledgeEntryForInsert(minimalInput)
    expect(result.createdAt).toBeInstanceOf(Date)
  })

  it('parses createdAt from an ISO string', () => {
    const result = normalizeKnowledgeEntryForInsert({
      ...minimalInput,
      createdAt: '2025-01-01T00:00:00Z',
    })
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.createdAt!.toISOString()).toBe('2025-01-01T00:00:00.000Z')
  })

  it('uses createdAt as updatedAt when updatedAt is not provided', () => {
    const createdAt = new Date('2025-03-01T10:00:00Z')
    const result = normalizeKnowledgeEntryForInsert({ ...minimalInput, createdAt })
    expect(result.updatedAt).toEqual(createdAt)
  })

  it('uses the provided updatedAt when given', () => {
    const updatedAt = new Date('2025-04-01T10:00:00Z')
    const result = normalizeKnowledgeEntryForInsert({
      ...minimalInput,
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt,
    })
    expect(result.updatedAt).toEqual(updatedAt)
  })

  it('passes through answerType and workflowId', () => {
    const result = normalizeKnowledgeEntryForInsert({
      ...minimalInput,
      answerType: 'workflow',
      workflowId: 'wf-123',
    })
    expect(result.answerType).toBe('workflow')
    expect(result.workflowId).toBe('wf-123')
  })

  it('leaves answerType and workflowId undefined when not provided', () => {
    const result = normalizeKnowledgeEntryForInsert(minimalInput)
    expect(result.answerType).toBeUndefined()
    expect(result.workflowId).toBeUndefined()
  })
})

// ============================================================================
// normalizeKnowledgeEntryForUpdate
// ============================================================================

describe('normalizeKnowledgeEntryForUpdate', () => {
  const existing: DbKnowledgeEntry = {
    id: 'existing-id',
    title: 'Existing Title',
    answer: 'Existing answer',
    tags: ['old-tag'],
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-02T00:00:00Z'),
    version: 2,
    answerType: 'text',
    workflowId: 'wf-old',
  }

  it('preserves all existing fields when updates are empty', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, {})
    expect(result.id).toBe('existing-id')
    expect(result.title).toBe('Existing Title')
    expect(result.answer).toBe('Existing answer')
    expect(result.tags).toEqual(['old-tag'])
    expect(result.version).toBe(2)
    expect(result.answerType).toBe('text')
    expect(result.workflowId).toBe('wf-old')
  })

  it('applies defined string updates', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, {
      title: 'New Title',
      answer: 'New answer',
    })
    expect(result.title).toBe('New Title')
    expect(result.answer).toBe('New answer')
  })

  it('preserves existing values for undefined fields', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, { title: 'Updated Title' })
    expect(result.answer).toBe('Existing answer')
    expect(result.tags).toEqual(['old-tag'])
    expect(result.version).toBe(2)
  })

  it('always updates updatedAt', () => {
    const before = Date.now()
    const result = normalizeKnowledgeEntryForUpdate(existing, {})
    const after = Date.now()
    expect(result.updatedAt).toBeInstanceOf(Date)
    expect(result.updatedAt!.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.updatedAt!.getTime()).toBeLessThanOrEqual(after)
  })

  it('re-normalizes tags when tags are provided in updates', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, { tags: [' new ', '  '] })
    expect(result.tags).toEqual(['new'])
  })

  it('normalizes existing tags when tags update is undefined', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, {})
    expect(result.tags).toEqual(['old-tag'])
  })

  it('updates version when provided', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, { version: 10 })
    expect(result.version).toBe(10)
  })

  it('updates answerType when provided', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, { answerType: 'workflow' })
    expect(result.answerType).toBe('workflow')
  })

  it('preserves workflowId when update is undefined', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, {
      workflowId: undefined,
    })
    expect(result.workflowId).toBe('wf-old')
  })

  it('updates createdAt when provided as a string', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, {
      createdAt: '2025-06-01T00:00:00Z',
    })
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.createdAt!.toISOString()).toBe('2025-06-01T00:00:00.000Z')
  })

  it('preserves existing createdAt when not updated', () => {
    const result = normalizeKnowledgeEntryForUpdate(existing, {})
    expect(result.createdAt).toEqual(existing.createdAt)
  })

  it('handles existing createdAt as a non-Date value by re-normalizing', () => {
    const existingWithStrDate: DbKnowledgeEntry = {
      ...existing,
      createdAt: '2025-03-15T00:00:00Z' as unknown as Date,
    }
    const result = normalizeKnowledgeEntryForUpdate(existingWithStrDate, {})
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.createdAt!.toISOString()).toBe('2025-03-15T00:00:00.000Z')
  })
})

// ============================================================================
// toOptionalDate
// ============================================================================

describe('toOptionalDate', () => {
  it('returns undefined for null', () => {
    expect(toOptionalDate(null)).toBeUndefined()
  })

  it('returns undefined for undefined', () => {
    expect(toOptionalDate(undefined)).toBeUndefined()
  })

  it('returns undefined for an invalid date string', () => {
    expect(toOptionalDate('not-a-date')).toBeUndefined()
  })

  it('returns undefined for an empty string', () => {
    expect(toOptionalDate('')).toBeUndefined()
  })

  it('returns a Date instance as-is', () => {
    const date = new Date('2025-06-15T12:00:00Z')
    expect(toOptionalDate(date)).toBe(date)
  })

  it('parses an ISO date string into a Date', () => {
    const result = toOptionalDate('2025-06-15T12:00:00Z')
    expect(result).toBeInstanceOf(Date)
    expect(result!.toISOString()).toBe('2025-06-15T12:00:00.000Z')
  })

  it('parses a human-readable date string', () => {
    const result = toOptionalDate('January 1, 2025')
    expect(result).toBeInstanceOf(Date)
    expect(result!.getFullYear()).toBe(2025)
    expect(result!.getMonth()).toBe(0)
  })

  it('never returns null', () => {
    // Explicitly confirm the return type is Date | undefined, not Date | null | undefined
    const resultNull = toOptionalDate(null)
    const resultInvalid = toOptionalDate('invalid')
    expect(resultNull).not.toBeNull()
    expect(resultInvalid).not.toBeNull()
    expect(resultNull).toBeUndefined()
    expect(resultInvalid).toBeUndefined()
  })
})

// ============================================================================
// normalizeMessageForInsert
// ============================================================================

describe('normalizeMessageForInsert', () => {
  const validInput = {
    template: 'hello_template',
    content: 'Hello, world!',
  }

  it('throws when template is missing', () => {
    expect(() =>
      normalizeMessageForInsert({ content: 'some content' } as any)
    ).toThrow('Message template is required')
  })

  it('throws when template is empty string', () => {
    expect(() =>
      normalizeMessageForInsert({ template: '', content: 'some content' })
    ).toThrow('Message template is required')
  })

  it('throws when content is missing', () => {
    expect(() =>
      normalizeMessageForInsert({ template: 'tmpl' } as any)
    ).toThrow('Message content is required')
  })

  it('throws when content is empty string', () => {
    expect(() =>
      normalizeMessageForInsert({ template: 'tmpl', content: '' })
    ).toThrow('Message content is required')
  })

  it('returns a DbMessage with correct required fields', () => {
    const result = normalizeMessageForInsert(validInput)
    expect(result.template).toBe('hello_template')
    expect(result.content).toBe('Hello, world!')
  })

  it('sets isActive to true by default', () => {
    const result = normalizeMessageForInsert(validInput)
    expect(result.isActive).toBe(true)
  })

  it('sets isActive to true when explicitly set to true', () => {
    const result = normalizeMessageForInsert({ ...validInput, isActive: true })
    expect(result.isActive).toBe(true)
  })

  it('sets isActive to false when explicitly set to false', () => {
    const result = normalizeMessageForInsert({ ...validInput, isActive: false })
    expect(result.isActive).toBe(false)
  })

  it('sets version to 0 by default', () => {
    const result = normalizeMessageForInsert(validInput)
    expect(result.version).toBe(0)
  })

  it('uses the provided version number', () => {
    const result = normalizeMessageForInsert({ ...validInput, version: 3 })
    expect(result.version).toBe(3)
  })

  it('sets version to 0 for a non-number version', () => {
    const result = normalizeMessageForInsert({
      ...validInput,
      version: 'one' as unknown as number,
    })
    expect(result.version).toBe(0)
  })

  it('uses the provided id', () => {
    const result = normalizeMessageForInsert({ ...validInput, id: 'msg-001' })
    expect(result.id).toBe('msg-001')
  })

  it('leaves id undefined when not provided', () => {
    const result = normalizeMessageForInsert(validInput)
    expect(result.id).toBeUndefined()
  })

  it('sets subject to undefined when not provided', () => {
    const result = normalizeMessageForInsert(validInput)
    expect(result.subject).toBeUndefined()
  })

  it('sets subject to undefined when provided as null', () => {
    const result = normalizeMessageForInsert({ ...validInput, subject: null })
    expect(result.subject).toBeUndefined()
  })

  it('sets subject to the provided string', () => {
    const result = normalizeMessageForInsert({ ...validInput, subject: 'My Subject' })
    expect(result.subject).toBe('My Subject')
  })

  it('passes through workflowId', () => {
    const result = normalizeMessageForInsert({ ...validInput, workflowId: 'wf-1' })
    expect(result.workflowId).toBe('wf-1')
  })

  it('sets createdAt and updatedAt to Date instances', () => {
    const result = normalizeMessageForInsert(validInput)
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.updatedAt).toBeInstanceOf(Date)
  })

  it('parses createdAt from a string', () => {
    const result = normalizeMessageForInsert({
      ...validInput,
      createdAt: '2025-01-15T00:00:00Z',
    })
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.createdAt!.toISOString()).toBe('2025-01-15T00:00:00.000Z')
  })

  it('uses createdAt as fallback for updatedAt', () => {
    const createdAt = new Date('2025-02-01T00:00:00Z')
    const result = normalizeMessageForInsert({ ...validInput, createdAt })
    expect(result.updatedAt).toEqual(createdAt)
  })
})

// ============================================================================
// normalizeMessageForUpdate
// ============================================================================

describe('normalizeMessageForUpdate', () => {
  const existing: DbMessage = {
    id: 'msg-existing',
    template: 'existing_template',
    subject: 'Existing Subject',
    content: 'Existing content',
    isActive: true,
    workflowId: 'wf-old',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-02T00:00:00Z'),
    version: 3,
  }

  it('preserves all existing fields when updates are empty', () => {
    const result = normalizeMessageForUpdate(existing, {})
    expect(result.template).toBe('existing_template')
    expect(result.content).toBe('Existing content')
    expect(result.isActive).toBe(true)
    expect(result.workflowId).toBe('wf-old')
    expect(result.version).toBe(3)
  })

  it('applies template update', () => {
    const result = normalizeMessageForUpdate(existing, { template: 'new_template' })
    expect(result.template).toBe('new_template')
  })

  it('applies content update', () => {
    const result = normalizeMessageForUpdate(existing, { content: 'New content' })
    expect(result.content).toBe('New content')
  })

  it('handles subject: null by converting to undefined', () => {
    const result = normalizeMessageForUpdate(existing, { subject: null })
    expect(result.subject).toBeUndefined()
  })

  it('handles subject: undefined by preserving existing', () => {
    const result = normalizeMessageForUpdate(existing, { subject: undefined })
    expect(result.subject).toBe('Existing Subject')
  })

  it('updates subject to a new string value', () => {
    const result = normalizeMessageForUpdate(existing, { subject: 'New Subject' })
    expect(result.subject).toBe('New Subject')
  })

  it('toggles isActive to false', () => {
    const result = normalizeMessageForUpdate(existing, { isActive: false })
    expect(result.isActive).toBe(false)
  })

  it('toggles isActive to true', () => {
    const inactiveExisting = { ...existing, isActive: false }
    const result = normalizeMessageForUpdate(inactiveExisting, { isActive: true })
    expect(result.isActive).toBe(true)
  })

  it('preserves existing isActive when update is undefined', () => {
    const result = normalizeMessageForUpdate(existing, { isActive: undefined })
    expect(result.isActive).toBe(true)
  })

  it('updates workflowId', () => {
    const result = normalizeMessageForUpdate(existing, { workflowId: 'wf-new' })
    expect(result.workflowId).toBe('wf-new')
  })

  it('preserves workflowId when update is undefined', () => {
    const result = normalizeMessageForUpdate(existing, { workflowId: undefined })
    expect(result.workflowId).toBe('wf-old')
  })

  it('always updates updatedAt', () => {
    const before = Date.now()
    const result = normalizeMessageForUpdate(existing, {})
    const after = Date.now()
    expect(result.updatedAt!.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.updatedAt!.getTime()).toBeLessThanOrEqual(after)
  })

  it('updates version when provided', () => {
    const result = normalizeMessageForUpdate(existing, { version: 7 })
    expect(result.version).toBe(7)
  })

  it('preserves existing version when update is undefined', () => {
    const result = normalizeMessageForUpdate(existing, { version: undefined })
    expect(result.version).toBe(3)
  })

  it('preserves existing createdAt when not updated', () => {
    const result = normalizeMessageForUpdate(existing, {})
    expect(result.createdAt).toEqual(existing.createdAt)
  })

  it('handles existing createdAt as a string by re-normalizing', () => {
    const existingWithStr: DbMessage = {
      ...existing,
      createdAt: '2025-04-01T00:00:00Z' as unknown as Date,
    }
    const result = normalizeMessageForUpdate(existingWithStr, {})
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.createdAt!.toISOString()).toBe('2025-04-01T00:00:00.000Z')
  })
})

// ============================================================================
// normalizeTodoForInsert
// ============================================================================

describe('normalizeTodoForInsert', () => {
  const validInput = {
    title: 'Call client',
  }

  it('throws when title is missing', () => {
    expect(() => normalizeTodoForInsert({} as any)).toThrow('Todo title is required')
  })

  it('throws when title is empty string', () => {
    expect(() => normalizeTodoForInsert({ title: '' })).toThrow('Todo title is required')
  })

  it('returns a DbTodo with the correct title', () => {
    const result = normalizeTodoForInsert(validInput)
    expect(result.title).toBe('Call client')
  })

  it('sets completed to false by default', () => {
    const result = normalizeTodoForInsert(validInput)
    expect(result.completed).toBe(false)
  })

  it('sets completed to false for a non-boolean value', () => {
    const result = normalizeTodoForInsert({ ...validInput, completed: 'yes' as unknown as boolean })
    expect(result.completed).toBe(false)
  })

  it('sets completed to true when explicitly true', () => {
    const result = normalizeTodoForInsert({ ...validInput, completed: true })
    expect(result.completed).toBe(true)
  })

  it('sets contactIds to empty array by default', () => {
    const result = normalizeTodoForInsert(validInput)
    expect(result.contactIds).toEqual([])
  })

  it('sets contactIds to empty array for a non-array value', () => {
    const result = normalizeTodoForInsert({ ...validInput, contactIds: 'bad' as any })
    expect(result.contactIds).toEqual([])
  })

  it('uses the provided contactIds array', () => {
    const result = normalizeTodoForInsert({ ...validInput, contactIds: ['c1', 'c2'] })
    expect(result.contactIds).toEqual(['c1', 'c2'])
  })

  it('sets dueDate to undefined when not provided', () => {
    const result = normalizeTodoForInsert(validInput)
    expect(result.dueDate).toBeUndefined()
  })

  it('sets dueDate to undefined for null', () => {
    const result = normalizeTodoForInsert({ ...validInput, dueDate: null })
    expect(result.dueDate).toBeUndefined()
  })

  it('sets dueDate to a Date from an ISO string', () => {
    const result = normalizeTodoForInsert({ ...validInput, dueDate: '2025-12-31T00:00:00Z' })
    expect(result.dueDate).toBeInstanceOf(Date)
    expect(result.dueDate!.toISOString()).toBe('2025-12-31T00:00:00.000Z')
  })

  it('sets dueDate to a Date from a Date instance', () => {
    const date = new Date('2025-12-31')
    const result = normalizeTodoForInsert({ ...validInput, dueDate: date })
    expect(result.dueDate).toBe(date)
  })

  it('sets version to 0 by default', () => {
    const result = normalizeTodoForInsert(validInput)
    expect(result.version).toBe(0)
  })

  it('uses the provided version', () => {
    const result = normalizeTodoForInsert({ ...validInput, version: 4 })
    expect(result.version).toBe(4)
  })

  it('sets createdAt and updatedAt to Date instances', () => {
    const result = normalizeTodoForInsert(validInput)
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.updatedAt).toBeInstanceOf(Date)
  })

  it('uses createdAt as fallback for updatedAt', () => {
    const createdAt = new Date('2025-05-01T00:00:00Z')
    const result = normalizeTodoForInsert({ ...validInput, createdAt })
    expect(result.updatedAt).toEqual(createdAt)
  })

  it('passes through autoExecute', () => {
    const result = normalizeTodoForInsert({ ...validInput, autoExecute: true })
    expect(result.autoExecute).toBe(true)
  })

  it('passes through executionConfig', () => {
    const config = { type: 'message' as const, templateId: 'tmpl-1' }
    const result = normalizeTodoForInsert({ ...validInput, executionConfig: config })
    expect(result.executionConfig).toEqual(config)
  })

  it('passes through executed', () => {
    const result = normalizeTodoForInsert({ ...validInput, executed: true })
    expect(result.executed).toBe(true)
  })

  it('converts executedAt via toOptionalDate', () => {
    const result = normalizeTodoForInsert({ ...validInput, executedAt: '2025-06-01T00:00:00Z' })
    expect(result.executedAt).toBeInstanceOf(Date)
    expect(result.executedAt!.toISOString()).toBe('2025-06-01T00:00:00.000Z')
  })

  it('sets executedAt to undefined for null', () => {
    const result = normalizeTodoForInsert({ ...validInput, executedAt: null })
    expect(result.executedAt).toBeUndefined()
  })

  it('passes through executionError', () => {
    const result = normalizeTodoForInsert({ ...validInput, executionError: 'timeout' })
    expect(result.executionError).toBe('timeout')
  })

  it('passes through messageId', () => {
    const result = normalizeTodoForInsert({ ...validInput, messageId: 'msg-001' })
    expect(result.messageId).toBe('msg-001')
  })

  it('leaves auto-execution fields undefined when not provided', () => {
    const result = normalizeTodoForInsert(validInput)
    expect(result.autoExecute).toBeUndefined()
    expect(result.executionConfig).toBeUndefined()
    expect(result.executed).toBeUndefined()
    expect(result.executedAt).toBeUndefined()
    expect(result.executionError).toBeUndefined()
    expect(result.messageId).toBeUndefined()
  })
})

// ============================================================================
// normalizeTodoForUpdate
// ============================================================================

describe('normalizeTodoForUpdate', () => {
  const existing: DbTodo = {
    id: 'todo-1',
    title: 'Existing Todo',
    completed: false,
    contactIds: ['c1', 'c2'],
    dueDate: new Date('2025-12-01T00:00:00Z'),
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-02T00:00:00Z'),
    version: 1,
    autoExecute: true,
    executionConfig: { type: 'message', templateId: 'tmpl-old' },
    executed: false,
    executedAt: undefined,
    executionError: undefined,
    messageId: 'msg-old',
  }

  it('preserves all existing fields when updates are empty', () => {
    const result = normalizeTodoForUpdate(existing, {})
    expect(result.title).toBe('Existing Todo')
    expect(result.completed).toBe(false)
    expect(result.contactIds).toEqual(['c1', 'c2'])
    expect(result.dueDate).toEqual(existing.dueDate)
    expect(result.version).toBe(1)
    expect(result.autoExecute).toBe(true)
    expect(result.executionConfig).toEqual({ type: 'message', templateId: 'tmpl-old' })
    expect(result.executed).toBe(false)
    expect(result.executedAt).toBeUndefined()
    expect(result.executionError).toBeUndefined()
    expect(result.messageId).toBe('msg-old')
  })

  it('updates title', () => {
    const result = normalizeTodoForUpdate(existing, { title: 'Updated Todo' })
    expect(result.title).toBe('Updated Todo')
  })

  it('updates completed to true', () => {
    const result = normalizeTodoForUpdate(existing, { completed: true })
    expect(result.completed).toBe(true)
  })

  it('preserves completed when update is undefined', () => {
    const result = normalizeTodoForUpdate(existing, { completed: undefined })
    expect(result.completed).toBe(false)
  })

  it('updates contactIds', () => {
    const result = normalizeTodoForUpdate(existing, { contactIds: ['c3', 'c4', 'c5'] })
    expect(result.contactIds).toEqual(['c3', 'c4', 'c5'])
  })

  it('preserves contactIds when update is undefined', () => {
    const result = normalizeTodoForUpdate(existing, { contactIds: undefined })
    expect(result.contactIds).toEqual(['c1', 'c2'])
  })

  it('falls back to empty array if existing contactIds is undefined', () => {
    const existingNoContacts = { ...existing, contactIds: undefined as any }
    const result = normalizeTodoForUpdate(existingNoContacts, { contactIds: undefined })
    expect(result.contactIds).toEqual([])
  })

  it('updates dueDate via toOptionalDate from a string', () => {
    const result = normalizeTodoForUpdate(existing, { dueDate: '2025-12-25T00:00:00Z' })
    expect(result.dueDate).toBeInstanceOf(Date)
    expect(result.dueDate!.toISOString()).toBe('2025-12-25T00:00:00.000Z')
  })

  it('clears dueDate to undefined when updated to null', () => {
    const result = normalizeTodoForUpdate(existing, { dueDate: null })
    expect(result.dueDate).toBeUndefined()
  })

  it('preserves existing dueDate when update is undefined', () => {
    const result = normalizeTodoForUpdate(existing, { dueDate: undefined })
    expect(result.dueDate).toEqual(existing.dueDate)
  })

  it('always updates updatedAt', () => {
    const before = Date.now()
    const result = normalizeTodoForUpdate(existing, {})
    const after = Date.now()
    expect(result.updatedAt!.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.updatedAt!.getTime()).toBeLessThanOrEqual(after)
  })

  it('preserves existing createdAt when not updated', () => {
    const result = normalizeTodoForUpdate(existing, {})
    expect(result.createdAt).toEqual(existing.createdAt)
  })

  it('handles existing createdAt as a string by re-normalizing', () => {
    const existingStr: DbTodo = {
      ...existing,
      createdAt: '2025-03-01T00:00:00Z' as unknown as Date,
    }
    const result = normalizeTodoForUpdate(existingStr, {})
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.createdAt!.toISOString()).toBe('2025-03-01T00:00:00.000Z')
  })

  it('updates autoExecute', () => {
    const result = normalizeTodoForUpdate(existing, { autoExecute: false })
    expect(result.autoExecute).toBe(false)
  })

  it('preserves autoExecute when update is undefined', () => {
    const result = normalizeTodoForUpdate(existing, { autoExecute: undefined })
    expect(result.autoExecute).toBe(true)
  })

  it('updates executionConfig', () => {
    const newConfig = { type: 'workflow' as const, workflowId: 'wf-new' }
    const result = normalizeTodoForUpdate(existing, { executionConfig: newConfig })
    expect(result.executionConfig).toEqual(newConfig)
  })

  it('preserves executionConfig when update is undefined', () => {
    const result = normalizeTodoForUpdate(existing, { executionConfig: undefined })
    expect(result.executionConfig).toEqual({ type: 'message', templateId: 'tmpl-old' })
  })

  it('updates executed', () => {
    const result = normalizeTodoForUpdate(existing, { executed: true })
    expect(result.executed).toBe(true)
  })

  it('preserves executed when update is undefined', () => {
    const result = normalizeTodoForUpdate(existing, { executed: undefined })
    expect(result.executed).toBe(false)
  })

  it('updates executedAt via toOptionalDate', () => {
    const result = normalizeTodoForUpdate(existing, { executedAt: '2025-06-15T00:00:00Z' })
    expect(result.executedAt).toBeInstanceOf(Date)
    expect(result.executedAt!.toISOString()).toBe('2025-06-15T00:00:00.000Z')
  })

  it('clears executedAt when updated to null', () => {
    const result = normalizeTodoForUpdate(existing, { executedAt: null })
    expect(result.executedAt).toBeUndefined()
  })

  it('preserves executedAt when update is undefined', () => {
    const existingWithExecAt = { ...existing, executedAt: new Date('2025-06-01T00:00:00Z') }
    const result = normalizeTodoForUpdate(existingWithExecAt, { executedAt: undefined })
    expect(result.executedAt).toEqual(existingWithExecAt.executedAt)
  })

  it('updates executionError', () => {
    const result = normalizeTodoForUpdate(existing, { executionError: 'network failure' })
    expect(result.executionError).toBe('network failure')
  })

  it('preserves executionError when update is undefined', () => {
    const result = normalizeTodoForUpdate(existing, { executionError: undefined })
    expect(result.executionError).toBeUndefined()
  })

  it('updates messageId', () => {
    const result = normalizeTodoForUpdate(existing, { messageId: 'msg-new' })
    expect(result.messageId).toBe('msg-new')
  })

  it('preserves messageId when update is undefined', () => {
    const result = normalizeTodoForUpdate(existing, { messageId: undefined })
    expect(result.messageId).toBe('msg-old')
  })

  it('handles a comprehensive update applying multiple fields at once', () => {
    const result = normalizeTodoForUpdate(existing, {
      title: 'Fully Updated',
      completed: true,
      contactIds: ['c99'],
      dueDate: null,
      autoExecute: false,
      executionConfig: { type: 'workflow', workflowId: 'wf-2' },
      executed: true,
      executedAt: '2025-07-01T00:00:00Z',
      executionError: 'none',
      messageId: 'msg-final',
    })
    expect(result.title).toBe('Fully Updated')
    expect(result.completed).toBe(true)
    expect(result.contactIds).toEqual(['c99'])
    expect(result.dueDate).toBeUndefined()
    expect(result.autoExecute).toBe(false)
    expect(result.executionConfig).toEqual({ type: 'workflow', workflowId: 'wf-2' })
    expect(result.executed).toBe(true)
    expect(result.executedAt).toBeInstanceOf(Date)
    expect(result.executionError).toBe('none')
    expect(result.messageId).toBe('msg-final')
  })
})
