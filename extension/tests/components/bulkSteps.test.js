import { describe, expect, it } from 'vitest';
import { estimateSendSeconds, splitDuration, summarizeMessage } from '../../src/pages/BulkMessage/utils/bulkSteps';

describe('estimateSendSeconds', () => {
  it('needs no wait for zero or one recipient', () => {
    expect(estimateSendSeconds(0, 10)).toBe(0);
    expect(estimateSendSeconds(1, 10)).toBe(0);
  });

  it('adds the average random extra wait to each gap', () => {
    // 10 s base + up to 5 s extra (2.5 s on average), 9 gaps
    expect(estimateSendSeconds(10, 10)).toBe(Math.round(9 * 12.5));
  });

  it('adds a 90 s rest after every 25 messages', () => {
    // 59 gaps at 10 s + 2.5 s, plus rests after messages 25 and 50
    expect(estimateSendSeconds(60, 10)).toBe(Math.round(59 * 12.5 + 2 * 90));
  });

  it('caps the extra wait at 30 s and never goes below the 10 s minimum', () => {
    expect(estimateSendSeconds(2, 3600)).toBe(3600 + 15);
    expect(estimateSendSeconds(2, 3)).toBe(Math.round(10 + 2.5));
  });
});

describe('splitDuration', () => {
  it('rounds up to whole minutes, at least one', () => {
    expect(splitDuration(0)).toEqual({ hours: 0, minutes: 1 });
    expect(splitDuration(61)).toEqual({ hours: 0, minutes: 2 });
    expect(splitDuration(5400)).toEqual({ hours: 1, minutes: 30 });
  });
});

describe('summarizeMessage', () => {
  it('reports an empty text message', () => {
    expect(summarizeMessage({ messageType: 'text', messageContent: '  ', messageMedia: [] }).isEmpty).toBe(true);
  });

  it('counts the written versions in rotating mode and uses the first as text', () => {
    const summary = summarizeMessage({
      messageType: 'text',
      messageContent: '',
      isRandomTextMode: true,
      randomTexts: ['Hi {name}', '', 'Hello {name}'],
      messageMedia: [],
    });
    expect(summary).toMatchObject({ text: 'Hi {name}', versionCount: 2, isEmpty: false });
  });

  it('treats an attachment alone as a message', () => {
    expect(summarizeMessage({ messageType: 'text', messageContent: '', messageMedia: [{ name: 'a.png' }] }))
      .toMatchObject({ mediaCount: 1, isEmpty: false });
  });
});
