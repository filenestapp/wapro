import { describe, it, expect } from 'vitest';
import { describeMatch, ruleProblem, ruleMatchers, isGroupChatId, newRule } from '../../src/pages/MessageForwarding/utils/forwardRules';

// Echo translator: key plus its variables, so assertions don't depend on copy.
const t = (key, vars) => (vars ? `${key}(${Object.values(vars).join('|')})` : key);

describe('forwardRules', () => {
  it('describes a rule with no conditions as forwarding everything', () => {
    expect(describeMatch(newRule('x'), t)).toBe('');
    expect(describeMatch({ matchers: [] }, t)).toBe('');
  });

  it('summarises the first condition set and counts the others', () => {
    const rule = {
      matchers: [
        { containsText: ' order ', messageTypes: ['image', 'video'], senderId: '1@c.us', regexText: 'SN\\d+' },
        { containsText: 'invoice', messageTypes: [] },
        { containsText: '', messageTypes: [] },
      ],
    };
    expect(describeMatch(rule, t)).toBe(
      'fwSummaryContains(order) · fwSummaryTypes(messageForwardingTypeImagearListSeparatormessageForwardingTypeVideo) · fwSummarySender · fwSummaryPattern · fwSummaryMore(1)',
    );
  });

  it('skips empty condition sets when picking the first one', () => {
    const rule = { matchers: [{ containsText: '' }, { containsText: 'hi' }] };
    expect(describeMatch(rule, t)).toBe('fwSummaryContains(hi)');
  });

  it('requires both chats and that they differ', () => {
    expect(ruleProblem({ sourceChatId: '', targetChatId: 'a@c.us' })).toBe('fwNeedChats');
    expect(ruleProblem({ sourceChatId: 'a@c.us', targetChatId: '  ' })).toBe('fwNeedChats');
    expect(ruleProblem({ sourceChatId: 'a@c.us', targetChatId: 'a@c.us' })).toBe('fwSameChat');
    expect(ruleProblem({ sourceChatId: '1@g.us', targetChatId: 'a@c.us' })).toBe('');
  });

  it('always gives the editor at least one condition set', () => {
    expect(ruleMatchers({})).toHaveLength(1);
    expect(ruleMatchers({ matchers: [{ containsText: 'a' }, { containsText: 'b' }] })).toHaveLength(2);
  });

  it('recognises group chats', () => {
    expect(isGroupChatId('120363@g.us')).toBe(true);
    expect(isGroupChatId('6580000000@c.us')).toBe(false);
    expect(isGroupChatId(undefined)).toBe(false);
  });
});
