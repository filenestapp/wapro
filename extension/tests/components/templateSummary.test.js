import { describe, expect, it } from 'vitest';
import { summarizeTemplate } from '../../src/pages/MessageTemplates/components/TemplateRow';

const t = (key, vars = {}) => `${key}:${JSON.stringify(vars)}`;

describe('summarizeTemplate', () => {
  it('uses plain text as is', () => {
    expect(summarizeTemplate({ content: 'Hello {name}' }, t)).toBe('Hello {name}');
  });

  it('counts rotating versions and shows the first', () => {
    expect(summarizeTemplate({ content: JSON.stringify(['Hi', 'Hello']) }, t))
      .toBe('tpSummaryVersions:{"count":2,"text":"Hi"}');
  });

  it('reads a structured media caption instead of printing [object Object]', () => {
    const content = JSON.stringify({
      messageType: 'media',
      mediaFiles: [{ name: 'a.png', caption: { type: 'single', value: ['Price list'] } }],
    });
    expect(summarizeTemplate({ content }, t)).toBe('tpSummaryMediaCaption:{"count":1,"text":"Price list"}');
  });

  it('falls back to the file count when there is no caption', () => {
    const content = JSON.stringify({ messageType: 'media', mediaFiles: [{ name: 'a.png' }, { name: 'b.png' }] });
    expect(summarizeTemplate({ content }, t)).toBe('tpSummaryMedia:{"count":2}');
  });
});
