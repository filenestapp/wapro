/// <reference lib="es2022.intl" />

// Older browsers do not have it.
const words = Intl.Segmenter && new Intl.Segmenter(undefined, { granularity: 'word' });
const isLetter = (text: string) => /^[\p{L}\p{N}]/u.test(text);

/**
 * Whether `text` is `start` with more typed after it. "no" and "not interested" are two notes. Chinese and Japanese have
 * no spaces, so the browser says where a word ends.
 */
export function continues(text: string, start: string): boolean {
  if (!start || !text.startsWith(start)) return false;
  if (text === start) return true;
  if (!words) return !isLetter(text.slice(start.length));
  return words.segment(text).containing(start.length)!.index === start.length;
}

/** Whether all lines are in the text, one after the other. Spaces around a line make no difference. */
export function hasLines(text: string, lines: string): boolean {
  const plain = (value: string) => `\n${value.trim().split('\n').map(line => line.trim()).join('\n')}\n`;
  return plain(text).includes(plain(lines));
}
