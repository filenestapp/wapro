import { describe, expect, it } from 'vitest';
import {
  callRuleSentence,
  describeDays,
  describeInterval,
  forwardRuleSentence,
  timeRuleSentence,
} from '../../src/pages/AutoReply/utils/ruleSentences';

const t = (key, vars) => (vars ? `${key}${JSON.stringify(vars)}` : key);

describe('describeDays', () => {
  it('names common day sets', () => {
    expect(describeDays([0, 1, 2, 3, 4, 5, 6], t)).toBe('arEveryDay');
    expect(describeDays([5, 4, 3, 2, 1], t)).toBe('arWeekdays');
    expect(describeDays([6, 0], t)).toBe('arWeekend');
    expect(describeDays([], t)).toBe('arNoDays');
  });

  it('lists other days Monday first', () => {
    expect(describeDays([0, 3, 1], t)).toBe('arDay1arListSeparatorarDay3arListSeparatorarDay0');
  });
});

describe('sentences', () => {
  it('describes a time rule with a shortened message', () => {
    const rule = { daysOfWeek: [1, 2, 3, 4, 5], startTime: '18:00', endTime: '09:00', message: 'x'.repeat(60) };
    const { when, then } = timeRuleSentence(rule, t);
    expect(when).toBe('arWhenTime{"days":"arWeekdays","start":"18:00","end":"09:00"}');
    expect(then).toContain('…');
  });

  it('says AI answers calls unless a custom message is set', () => {
    expect(callRuleSentence('missed', { source: 'knowledge' }, t)).toEqual({ when: 'arWhenMissedCall', then: 'arThenAiReply' });
    expect(callRuleSentence('rejected', { source: 'custom', customMessage: ' ' }, t).then).toBe('arThenReplyEmpty');
    expect(callRuleSentence('rejected', { source: 'custom', customMessage: 'Busy' }, t).then)
      .toBe('arThenReply{"text":"arQuoted{\\"text\\":\\"Busy\\"}"}');
  });

  it('mentions the keyword of a forwarding rule', () => {
    const nameOf = (id) => ({ a: 'Orders', b: 'Warehouse' }[id] || id);
    const rule = { sourceChatId: 'a', targetChatId: 'b', matchers: [{ containsText: '' }, { containsText: 'urgent' }] };
    const { when, then } = forwardRuleSentence(rule, nameOf, t);
    expect(when).toContain('arWhenForwardKeyword');
    expect(when).toContain('Orders');
    expect(then).toBe('arThenForward{"chat":"Warehouse"}');
    expect(forwardRuleSentence({ ...rule, matchers: [] }, nameOf, t).when).toBe('arWhenForward{"chat":"Orders"}');
  });

  it('joins interval parts', () => {
    expect(describeInterval({ intervalDays: 1, intervalHours: 2 }, t)).toBe('arDays{"count":1} arHours{"count":2}');
  });
});
