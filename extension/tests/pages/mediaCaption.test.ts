import { describe, it, expect } from 'vitest';

// ── Inline replication of mediaCaption.js pure logic ──

const flattenCaptionValue = (value: any): string[] => {
  if (Array.isArray(value)) {
    return value.flat(Infinity).filter((item: any) => item !== null && item !== undefined).map(String);
  }
  if (value === null || value === undefined) {
    return [];
  }
  return [String(value)];
};

const getMediaCaptionText = (caption: any): string => {
  if (!caption) {
    return '';
  }
  if (typeof caption === 'string') {
    return caption;
  }
  if (typeof caption !== 'object') {
    return String(caption);
  }
  if (caption.type === 'single') {
    return flattenCaptionValue(caption.value).find((item: string) => item.trim()) || '';
  }
  if (caption.type === 'random') {
    return flattenCaptionValue(caption.value).filter((item: string) => item.trim()).join('\n');
  }
  return flattenCaptionValue(caption.value).filter((item: string) => item.trim()).join('\n');
};

const hasMediaCaptionText = (caption: any): boolean => getMediaCaptionText(caption).trim().length > 0;

// ── Tests ──

describe('mediaCaption - flattenCaptionValue', () => {
  it('returns empty array for null', () => {
    expect(flattenCaptionValue(null)).toEqual([]);
  });

  it('returns empty array for undefined', () => {
    expect(flattenCaptionValue(undefined)).toEqual([]);
  });

  it('wraps a string in an array', () => {
    expect(flattenCaptionValue('hello')).toEqual(['hello']);
  });

  it('wraps a number as string', () => {
    expect(flattenCaptionValue(42)).toEqual(['42']);
  });

  it('wraps a boolean as string', () => {
    expect(flattenCaptionValue(true)).toEqual(['true']);
  });

  it('returns a flat array from a simple array', () => {
    expect(flattenCaptionValue(['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('filters out null and undefined from array', () => {
    expect(flattenCaptionValue(['a', null, 'b', undefined, 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('deeply flattens nested arrays', () => {
    expect(flattenCaptionValue([['a', ['b']], 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('converts all items to strings', () => {
    expect(flattenCaptionValue([1, true, 'x'])).toEqual(['1', 'true', 'x']);
  });

  it('returns empty array for empty array input', () => {
    expect(flattenCaptionValue([])).toEqual([]);
  });

  it('handles array with only null/undefined', () => {
    expect(flattenCaptionValue([null, undefined])).toEqual([]);
  });

  it('handles deeply nested empty arrays', () => {
    expect(flattenCaptionValue([[], [[]], []])).toEqual([]);
  });

  it('flattens deeply nested single value', () => {
    expect(flattenCaptionValue([[[['deep']]]])).toEqual(['deep']);
  });

  it('preserves empty strings in arrays (not filtered)', () => {
    expect(flattenCaptionValue(['', 'a'])).toEqual(['', 'a']);
  });
});

describe('mediaCaption - getMediaCaptionText', () => {
  it('returns empty string for null', () => {
    expect(getMediaCaptionText(null)).toBe('');
  });

  it('returns empty string for undefined', () => {
    expect(getMediaCaptionText(undefined)).toBe('');
  });

  it('returns empty string for empty string input', () => {
    expect(getMediaCaptionText('')).toBe('');
  });

  it('returns empty string for 0', () => {
    expect(getMediaCaptionText(0)).toBe('');
  });

  it('returns the string directly for string input', () => {
    expect(getMediaCaptionText('hello world')).toBe('hello world');
  });

  it('converts number to string for non-object non-string', () => {
    expect(getMediaCaptionText(123)).toBe('123');
  });

  it('converts boolean true to string', () => {
    expect(getMediaCaptionText(true)).toBe('true');
  });

  it('returns first non-empty value for type single', () => {
    const caption = { type: 'single', value: ['  ', 'found', 'second'] };
    expect(getMediaCaptionText(caption)).toBe('found');
  });

  it('returns empty string for type single with all empty values', () => {
    const caption = { type: 'single', value: ['  ', '', '  '] };
    expect(getMediaCaptionText(caption)).toBe('');
  });

  it('returns empty string for type single with empty array', () => {
    const caption = { type: 'single', value: [] };
    expect(getMediaCaptionText(caption)).toBe('');
  });

  it('returns first non-empty from simple value for type single', () => {
    const caption = { type: 'single', value: 'direct value' };
    expect(getMediaCaptionText(caption)).toBe('direct value');
  });

  it('joins non-empty values with newline for type random', () => {
    const caption = { type: 'random', value: ['line1', '', 'line2'] };
    expect(getMediaCaptionText(caption)).toBe('line1\nline2');
  });

  it('filters out whitespace-only values for type random', () => {
    const caption = { type: 'random', value: ['a', '   ', 'b'] };
    expect(getMediaCaptionText(caption)).toBe('a\nb');
  });

  it('returns empty string for type random with all empty values', () => {
    const caption = { type: 'random', value: ['', '  ', '   '] };
    expect(getMediaCaptionText(caption)).toBe('');
  });

  it('joins non-empty values with newline for unknown type (default behavior)', () => {
    const caption = { type: 'other', value: ['x', 'y'] };
    expect(getMediaCaptionText(caption)).toBe('x\ny');
  });

  it('joins non-empty values for object without type', () => {
    const caption = { value: ['alpha', 'beta'] };
    expect(getMediaCaptionText(caption)).toBe('alpha\nbeta');
  });

  it('handles deeply nested value array in random mode', () => {
    const caption = { type: 'random', value: [['a', ['b']], 'c'] };
    expect(getMediaCaptionText(caption)).toBe('a\nb\nc');
  });

  it('handles single mode with nested array', () => {
    const caption = { type: 'single', value: [['text', '', '']] };
    expect(getMediaCaptionText(caption)).toBe('text');
  });

  it('returns single item correctly in random mode', () => {
    const caption = { type: 'random', value: ['only'] };
    expect(getMediaCaptionText(caption)).toBe('only');
  });
});

describe('mediaCaption - hasMediaCaptionText', () => {
  it('returns false for null', () => {
    expect(hasMediaCaptionText(null)).toBe(false);
  });

  it('returns false for undefined', () => {
    expect(hasMediaCaptionText(undefined)).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(hasMediaCaptionText('')).toBe(false);
  });

  it('returns true for non-empty string', () => {
    expect(hasMediaCaptionText('hello')).toBe(true);
  });

  it('returns true for string with spaces around content', () => {
    expect(hasMediaCaptionText(' a ')).toBe(true);
  });

  it('returns false for whitespace-only string', () => {
    expect(hasMediaCaptionText('   ')).toBe(false);
  });

  it('returns false for single type with all empty values', () => {
    expect(hasMediaCaptionText({ type: 'single', value: ['', '  '] })).toBe(false);
  });

  it('returns true for single type with a valid value', () => {
    expect(hasMediaCaptionText({ type: 'single', value: ['found'] })).toBe(true);
  });

  it('returns false for random type with all empty values', () => {
    expect(hasMediaCaptionText({ type: 'random', value: ['', '  '] })).toBe(false);
  });

  it('returns true for random type with valid values', () => {
    expect(hasMediaCaptionText({ type: 'random', value: ['a', 'b'] })).toBe(true);
  });

  it('returns false for number 0', () => {
    expect(hasMediaCaptionText(0)).toBe(false);
  });

  it('returns true for non-zero number', () => {
    expect(hasMediaCaptionText(42)).toBe(true);
  });

  it('returns true for single mode with direct value', () => {
    expect(hasMediaCaptionText({ type: 'single', value: 'text' })).toBe(true);
  });

  it('returns false for single mode with empty direct value', () => {
    expect(hasMediaCaptionText({ type: 'single', value: '' })).toBe(false);
  });
});
