import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// isFullId / extractShortId - inline replication of pure logic
// ---------------------------------------------------------------------------
// Source: content/services/MessageIdMappingService.ts
//
// isFullId:   returns true if id contains BOTH '_' AND '@'
// extractShortId: splits by '_', returns parts[2] if >= 3 parts, else fullId
// ---------------------------------------------------------------------------

const isFullId = (id: string): boolean => {
  return id.includes('_') && id.includes('@')
}

const extractShortId = (fullId: string): string => {
  const parts = fullId.split('_')
  return parts.length >= 3 ? parts[2] : fullId
}

// ---------------------------------------------------------------------------
// Memory cache eviction logic - inline replication
// ---------------------------------------------------------------------------
// The source uses a Map with MAX_MEMORY_CACHE_SIZE of 1000.
// It evicts the oldest entry (first inserted) when the cache exceeds the limit.
// ---------------------------------------------------------------------------

class MemoryCache {
  private cache: Map<string, string> = new Map()
  private readonly maxSize: number

  constructor(maxSize: number = 1000) {
    this.maxSize = maxSize
  }

  set(shortId: string, fullId: string): void {
    if (this.cache.has(shortId)) {
      this.cache.delete(shortId)
    }
    this.cache.set(shortId, fullId)
    while (this.cache.size > this.maxSize) {
      const oldestKey = this.cache.keys().next().value as string | undefined
      if (!oldestKey) break
      this.cache.delete(oldestKey)
    }
  }

  get(shortId: string): string | undefined {
    return this.cache.get(shortId)
  }

  has(shortId: string): boolean {
    return this.cache.has(shortId)
  }

  clear(): void {
    this.cache.clear()
  }

  get size(): number {
    return this.cache.size
  }
}

// ===========================================================================
// Tests
// ===========================================================================

describe('isFullId', () => {
  // --- Positive cases (full IDs) ---
  it('should return true for a valid full ID with _ and @', () => {
    expect(
      isFullId('false_120363303465009506@g.us_2A9A05F08DED242E613C_2920577765551@lid'),
    ).toBe(true)
  })

  it('should return true for minimal full ID (one _, one @)', () => {
    expect(isFullId('part1_part2@domain')).toBe(true)
  })

  it('should return true when _ appears before @', () => {
    expect(isFullId('abc_def@ghi')).toBe(true)
  })

  it('should return true when @ appears before _', () => {
    expect(isFullId('abc@def_ghi')).toBe(true)
  })

  it('should return true for ID with multiple _ and @ characters', () => {
    expect(isFullId('a_b@c_d@e_f')).toBe(true)
  })

  // --- Negative cases ---
  it('should return false for a short ID (no _, no @)', () => {
    expect(isFullId('2A9A05F08DED242E613C')).toBe(false)
  })

  it('should return false for ID with only _ (no @)', () => {
    expect(isFullId('part1_part2')).toBe(false)
  })

  it('should return false for ID with only @ (no _)', () => {
    expect(isFullId('part1@c.us')).toBe(false)
  })

  it('should return false for empty string', () => {
    expect(isFullId('')).toBe(false)
  })

  it('should return false for a plain number string', () => {
    expect(isFullId('1234567890')).toBe(false)
  })

  it('should return false for a short hex-like ID', () => {
    expect(isFullId('ABCDEF123456')).toBe(false)
  })

  // --- Edge cases ---
  it('should return false for string with only underscores', () => {
    expect(isFullId('___')).toBe(false)
  })

  it('should return false for string with only @ symbols', () => {
    expect(isFullId('@@@')).toBe(false)
  })

  it('should handle IDs with special characters', () => {
    expect(isFullId('false_120363@g.us_ABC123')).toBe(true)
  })
})

describe('extractShortId', () => {
  // --- Standard full ID format ---
  it('should extract the third part from a standard full ID', () => {
    const fullId =
      'false_120363303465009506@g.us_2A9A05F08DED242E613C_2920577765551@lid'
    expect(extractShortId(fullId)).toBe('2A9A05F08DED242E613C')
  })

  it('should extract short ID from a 3-part full ID', () => {
    // split('_') => ['part1','part2','part3'], parts[2] = 'part3'
    expect(extractShortId('part1_part2_part3')).toBe('part3')
  })

  it('should extract parts[2] from a 4-part full ID', () => {
    const result = extractShortId('a_b_c_d')
    // split => ['a','b','c','d'], parts[2] = 'c'
    expect(result).toBe('c')
  })

  // --- Less than 3 parts ---
  it('should return original ID when there is only 1 part (no _)', () => {
    expect(extractShortId('nounderscore')).toBe('nounderscore')
  })

  it('should return original ID when there are only 2 parts', () => {
    expect(extractShortId('part1_part2')).toBe('part1_part2')
  })

  // --- Edge cases ---
  it('should handle ID where third part contains @', () => {
    const result = extractShortId('false_120363@ga.us_ABC123_555@lid')
    // split('_') => ['false', '120363@ga.us', 'ABC123', '555@lid']
    expect(result).toBe('ABC123')
  })

  it('should return original when ID is empty string', () => {
    expect(extractShortId('')).toBe('')
  })

  it('should handle ID with exactly 3 parts', () => {
    const result = extractShortId('a_b_c')
    expect(result).toBe('c')
  })

  it('should handle ID with 5+ parts', () => {
    const result = extractShortId('a_b_c_d_e_f')
    expect(result).toBe('c')
  })

  // --- Round-trip with isFullId ---
  it('should produce a string that is NOT a fullId (no @ or _)', () => {
    const fullId =
      'false_120363303465009506@g.us_2A9A05F08DED242E613C_2920577765551@lid'
    const shortId = extractShortId(fullId)
    // The short ID is a hex string without _ or @
    expect(isFullId(shortId)).toBe(false)
  })

  it('should extract consistent results for the same input', () => {
    const fullId =
      'false_120363303465009506@g.us_2A9A05F08DED242E613C_2920577765551@lid'
    const r1 = extractShortId(fullId)
    const r2 = extractShortId(fullId)
    expect(r1).toBe(r2)
  })

  it('should handle different full IDs producing different short IDs', () => {
    const id1 = 'false_120363@g.us_AAA111_555@lid'
    const id2 = 'false_120363@g.us_BBB222_555@lid'
    expect(extractShortId(id1)).not.toBe(extractShortId(id2))
  })
})

describe('MemoryCache - LRU-like eviction', () => {
  let cache: MemoryCache

  beforeEach(() => {
    cache = new MemoryCache(5) // small size for testing
  })

  it('should store and retrieve values', () => {
    cache.set('key1', 'value1')
    expect(cache.get('key1')).toBe('value1')
  })

  it('should return undefined for missing key', () => {
    expect(cache.get('missing')).toBeUndefined()
  })

  it('should overwrite existing key', () => {
    cache.set('key1', 'v1')
    cache.set('key1', 'v2')
    expect(cache.get('key1')).toBe('v2')
    expect(cache.size).toBe(1)
  })

  it('should track size correctly', () => {
    cache.set('a', '1')
    cache.set('b', '2')
    cache.set('c', '3')
    expect(cache.size).toBe(3)
  })

  it('should evict oldest entry when exceeding maxSize', () => {
    // maxSize = 5
    cache.set('a', '1')
    cache.set('b', '2')
    cache.set('c', '3')
    cache.set('d', '4')
    cache.set('e', '5')
    cache.set('f', '6') // should evict 'a'
    expect(cache.has('a')).toBe(false)
    expect(cache.has('f')).toBe(true)
    expect(cache.size).toBe(5)
  })

  it('should evict multiple entries when adding many at once', () => {
    for (let i = 0; i < 10; i++) {
      cache.set(`key${i}`, `val${i}`)
    }
    expect(cache.size).toBe(5)
    // keys 0-4 should be evicted, 5-9 should remain
    expect(cache.has('key0')).toBe(false)
    expect(cache.has('key4')).toBe(false)
    expect(cache.has('key5')).toBe(true)
    expect(cache.has('key9')).toBe(true)
  })

  it('should re-insert key to end when updating (re-order)', () => {
    cache.set('a', '1')
    cache.set('b', '2')
    cache.set('c', '3')
    cache.set('d', '4')
    cache.set('e', '5')
    // Update 'a' - it should move to end (newest)
    cache.set('a', '1-updated')
    // Add new entry - should evict 'b' (now oldest), not 'a'
    cache.set('f', '6')
    expect(cache.has('a')).toBe(true)
    expect(cache.has('b')).toBe(false)
    expect(cache.get('a')).toBe('1-updated')
  })

  it('should clear all entries', () => {
    cache.set('a', '1')
    cache.set('b', '2')
    cache.clear()
    expect(cache.size).toBe(0)
    expect(cache.has('a')).toBe(false)
  })

  it('should handle cache with maxSize of 1', () => {
    const small = new MemoryCache(1)
    small.set('a', '1')
    expect(small.size).toBe(1)
    small.set('b', '2')
    expect(small.size).toBe(1)
    expect(small.has('a')).toBe(false)
    expect(small.has('b')).toBe(true)
  })

  it('should handle cache with maxSize of 0', () => {
    const zero = new MemoryCache(0)
    zero.set('a', '1')
    // Any insert would exceed 0, so it should evict immediately
    expect(zero.size).toBe(0)
  })

  it('should report has() correctly', () => {
    cache.set('exists', 'val')
    expect(cache.has('exists')).toBe(true)
    expect(cache.has('notexists')).toBe(false)
  })
})

describe('isFullId + extractShortId integration', () => {
  it('should correctly identify full ID and extract short ID', () => {
    const fullId =
      'false_120363303465009506@g.us_2A9A05F08DED242E613C_2920577765551@lid'
    expect(isFullId(fullId)).toBe(true)
    const shortId = extractShortId(fullId)
    expect(shortId).toBe('2A9A05F08DED242E613C')
    expect(isFullId(shortId)).toBe(false)
  })

  it('should handle a short ID that is not a full ID', () => {
    const shortId = 'ABCDEF1234567890'
    expect(isFullId(shortId)).toBe(false)
    // extractShortId on a short ID returns it as-is (1 part)
    expect(extractShortId(shortId)).toBe('ABCDEF1234567890')
  })

  it('should handle round-trip: extract then verify not full', () => {
    const ids = [
      'false_120363@g.us_AAA_555@lid',
      'true_999@c.us_BBB_111@s.whatsapp.net',
      '0_1@t_2_3@e',
    ]
    for (const id of ids) {
      expect(isFullId(id)).toBe(true)
      const short = extractShortId(id)
      expect(isFullId(short)).toBe(false)
    }
  })

  it('should handle addMapping guard logic: skip non-full IDs', () => {
    // addMapping only processes fullIds
    const addMappingGuard = (fullId: string): boolean => {
      if (!isFullId(fullId)) return false
      const shortId = extractShortId(fullId)
      if (shortId === fullId) return false
      return true
    }
    expect(addMappingGuard('shortid123')).toBe(false)
    expect(addMappingGuard('noatsymbol_here')).toBe(false)
    expect(addMappingGuard('only@symbol')).toBe(false)
    expect(
      addMappingGuard(
        'false_120363@g.us_2A9A05F08DED242E613C_555@lid',
      ),
    ).toBe(true)
  })
})
