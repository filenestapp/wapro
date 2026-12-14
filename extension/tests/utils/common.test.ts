import { describe, it, expect } from 'vitest'
import {
  getReadableServerName,
  getFilteredContact,
  convertContactIdToKey,
  convertArrayToMapFormat,
  calculateChecksumFromArrayBuffer,
} from '../../src/utils/common'

describe('getReadableServerName', () => {
  it('maps c.us to Personal', () => {
    expect(getReadableServerName('c.us')).toBe('Personal')
  })

  it('maps g.us to Groups', () => {
    expect(getReadableServerName('g.us')).toBe('Groups')
  })

  it('maps lid to Personal', () => {
    expect(getReadableServerName('lid')).toBe('Personal')
  })

  it('maps s.whatsapp.net to Status', () => {
    expect(getReadableServerName('s.whatsapp.net')).toBe('Status')
  })

  it('returns original for unknown server', () => {
    expect(getReadableServerName('unknown')).toBe('unknown')
  })
})

describe('getFilteredContact', () => {
  const contacts = [
    { id: 'alice@c.us', contactInfo: { name: 'Alice' }, customData: {} },
    { id: 'bob@g.us', contactInfo: { name: 'Bob' }, customData: {} },
    { id: 'charlie@c.us', contactInfo: { name: 'Charlie', email: 'charlie@test.com' }, customData: { email: 'charlie@test.com' } },
  ] as any[]

  it('returns all contacts for empty search', () => {
    expect(getFilteredContact(contacts, '')).toHaveLength(3)
  })

  it('filters by name', () => {
    expect(getFilteredContact(contacts, 'alice')).toHaveLength(1)
    expect(getFilteredContact(contacts, 'alice')[0].contactInfo.name).toBe('Alice')
  })

  it('filters case-insensitively', () => {
    expect(getFilteredContact(contacts, 'ALICE')).toHaveLength(1)
  })

  it('filters by id', () => {
    expect(getFilteredContact(contacts, 'bob@g.us')).toHaveLength(1)
  })

  it('filters by email in customData', () => {
    expect(getFilteredContact(contacts, 'charlie@test.com')).toHaveLength(1)
  })

  it('returns empty for no match', () => {
    expect(getFilteredContact(contacts, 'nonexistent')).toHaveLength(0)
  })
})

describe('convertContactIdToKey', () => {
  it('replaces dots with _$_', () => {
    expect(convertContactIdToKey('user@c.us')).toBe('user@c_$_us')
  })

  it('handles no dots', () => {
    expect(convertContactIdToKey('simple')).toBe('simple')
  })
})

describe('convertArrayToMapFormat', () => {
  it('returns non-array as-is', () => {
    expect(convertArrayToMapFormat({ foo: 'bar' }, 0, 0)).toEqual({ foo: 'bar' })
  })

  it('converts array to map keyed by contactId', () => {
    const results = [
      { contactId: 'alice@c.us', status: 'sent', error: null, sentAt: 1000 },
      { contactId: 'bob@g.us', status: 'failed', error: 'timeout', sentAt: 2000 },
    ]
    const map = convertArrayToMapFormat(results, 1, 0)
    expect(Object.keys(map)).toContain('alice@c_$_us')
    expect(Object.keys(map)).toContain('bob@g_$_us')
    expect(map['alice@c_$_us']).toHaveLength(1)
    expect(map['alice@c_$_us'][0].status).toBe('sent')
  })

  it('creates entries for both message and media counts', () => {
    const results = [
      { contactId: 'a@c.us', status: 'sent', error: null, sentAt: 1000 },
    ]
    const map = convertArrayToMapFormat(results, 1, 2)
    expect(map['a@c_$_us']).toHaveLength(3) // 1 msg + 2 media
  })

  it('skips results without contactId', () => {
    const results = [
      { status: 'sent', error: null },
      { contactId: 'a@c.us', status: 'sent', error: null, sentAt: 1000 },
    ]
    const map = convertArrayToMapFormat(results, 1, 0)
    expect(Object.keys(map)).toHaveLength(1)
    expect(Object.keys(map)).toContain('a@c_$_us')
  })
})

describe('calculateChecksumFromArrayBuffer', () => {
  it('returns hex string for buffer', async () => {
    const buffer = new TextEncoder().encode('hello').buffer
    const checksum = await calculateChecksumFromArrayBuffer(buffer)
    expect(checksum).toMatch(/^[0-9a-f]+$/)
    expect(checksum.length).toBeGreaterThan(0)
  })

  it('returns consistent checksum for same input', async () => {
    const buffer = new TextEncoder().encode('test data').buffer
    const a = await calculateChecksumFromArrayBuffer(buffer)
    const b = await calculateChecksumFromArrayBuffer(buffer)
    expect(a).toBe(b)
  })

  it('returns different checksum for different input', async () => {
    const a = await calculateChecksumFromArrayBuffer(new TextEncoder().encode('hello').buffer)
    const b = await calculateChecksumFromArrayBuffer(new TextEncoder().encode('world').buffer)
    expect(a).not.toBe(b)
  })
})
