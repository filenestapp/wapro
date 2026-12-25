import { describe, it, expect } from 'vitest';

import {
  HIGH_RISK_RECIPIENT_LIMIT, getRecipientSafetyFlags, getRecipientSafetySummary, hasRecipientSafetyRisk, readFlag, shouldBlockBulkSend,
} from '../../src/pages/BulkMessage/utils/recipientSafety';

describe('recipientSafety - readFlag', () => {
  it('reads flag from top-level contact key', () => {
    expect(readFlag({ isManual: true }, 'isManual')).toBe(true);
  });

  it('reads flag from contactInfo when not on contact', () => {
    expect(readFlag({ contactInfo: { isWAContact: false } }, 'isWAContact')).toBe(false);
  });

  it('reads flag from customData as fallback', () => {
    expect(readFlag({ customData: { spam: true } }, 'spam')).toBe(true);
  });

  it('returns undefined for missing key', () => {
    expect(readFlag({}, 'missing')).toBeUndefined();
  });

  it('returns undefined for null contact', () => {
    expect(readFlag(null, 'isManual')).toBeUndefined();
  });

  it('returns undefined for undefined contact', () => {
    expect(readFlag(undefined, 'isManual')).toBeUndefined();
  });

  it('prefers contact top-level over contactInfo', () => {
    const contact = { isManual: true, contactInfo: { isManual: false } };
    expect(readFlag(contact, 'isManual')).toBe(true);
  });

  it('prefers contactInfo over customData', () => {
    const contact = { contactInfo: { spam: 'info' }, customData: { spam: 'custom' } };
    expect(readFlag(contact, 'spam')).toBe('info');
  });
});

describe('recipientSafety - getRecipientSafetyFlags', () => {
  it('returns all false for empty object', () => {
    const flags = getRecipientSafetyFlags({});
    expect(flags.isManual).toBe(false);
    expect(flags.isNonContact).toBe(false);
    expect(flags.hasNoChat).toBe(false);
    expect(flags.isBlocked).toBe(false);
    expect(flags.isSpam).toBe(false);
    expect(flags.isSelf).toBe(false);
    expect(flags.isHardBlocked).toBe(false);
    expect(flags.isHighRisk).toBe(false);
  });

  it('detects manual contact', () => {
    const flags = getRecipientSafetyFlags({ isManual: true });
    expect(flags.isManual).toBe(true);
    expect(flags.isHighRisk).toBe(true);
  });

  it('detects non-contact via isWAContact false', () => {
    const flags = getRecipientSafetyFlags({ isWAContact: false });
    expect(flags.isNonContact).toBe(true);
    expect(flags.isHighRisk).toBe(true);
  });

  it('detects non-contact via isMyContact false', () => {
    const flags = getRecipientSafetyFlags({ isMyContact: false });
    expect(flags.isNonContact).toBe(true);
  });

  it('detects blocked contact', () => {
    const flags = getRecipientSafetyFlags({ isContactBlocked: true });
    expect(flags.isBlocked).toBe(true);
    expect(flags.isHardBlocked).toBe(true);
    expect(flags.isHighRisk).toBe(false);
  });

  it('detects spam contact', () => {
    const flags = getRecipientSafetyFlags({ spam: true });
    expect(flags.isSpam).toBe(true);
    expect(flags.isHardBlocked).toBe(true);
  });

  it('detects self contact', () => {
    const flags = getRecipientSafetyFlags({ isMe: true });
    expect(flags.isSelf).toBe(true);
  });

  it('hasNoChat from hasChat false', () => {
    const flags = getRecipientSafetyFlags({ hasChat: false });
    expect(flags.hasNoChat).toBe(true);
  });

  it('hasNoChat when no preview and isManual', () => {
    const flags = getRecipientSafetyFlags({ isManual: true });
    expect(flags.hasNoChat).toBe(true);
  });

  it('hasNoChat false when preview exists and hasChat not false', () => {
    const flags = getRecipientSafetyFlags({ preview: 'some preview' });
    expect(flags.hasNoChat).toBe(false);
  });

  it('reads flags from contactInfo nested object', () => {
    const flags = getRecipientSafetyFlags({ contactInfo: { isWAContact: false, preview: '' } });
    expect(flags.isNonContact).toBe(true);
  });

  it('reads flags from customData', () => {
    const flags = getRecipientSafetyFlags({ customData: { isManual: true } });
    expect(flags.isManual).toBe(true);
  });

  it('hardBlocked is true when blocked OR spam', () => {
    expect(getRecipientSafetyFlags({ isContactBlocked: true }).isHardBlocked).toBe(true);
    expect(getRecipientSafetyFlags({ spam: true }).isHardBlocked).toBe(true);
    expect(getRecipientSafetyFlags({}).isHardBlocked).toBe(false);
  });

  it('highRisk is false when hardBlocked', () => {
    const flags = getRecipientSafetyFlags({ isContactBlocked: true, isManual: true });
    expect(flags.isHardBlocked).toBe(true);
    expect(flags.isHighRisk).toBe(false);
  });

  it('handles null contact gracefully', () => {
    const flags = getRecipientSafetyFlags(null);
    expect(flags.isManual).toBe(false);
    expect(flags.isHighRisk).toBe(false);
  });
});

describe('recipientSafety - getRecipientSafetySummary', () => {
  it('returns zero summary for empty array', () => {
    const summary = getRecipientSafetySummary([]);
    expect(summary.total).toBe(0);
    expect(summary.manualCount).toBe(0);
    expect(summary.hardBlockedCount).toBe(0);
  });

  it('returns zero summary for default no-arg call', () => {
    const summary = getRecipientSafetySummary();
    expect(summary.total).toBe(0);
  });

  it('counts total contacts', () => {
    const summary = getRecipientSafetySummary([{}, {}, {}]);
    expect(summary.total).toBe(3);
  });

  it('counts manual contacts', () => {
    const summary = getRecipientSafetySummary([{ isManual: true }, { isManual: false }, { isManual: true }]);
    expect(summary.manualCount).toBe(2);
  });

  it('counts blocked contacts', () => {
    const summary = getRecipientSafetySummary([{ isContactBlocked: true }, {}]);
    expect(summary.blockedCount).toBe(1);
  });

  it('counts spam contacts', () => {
    const summary = getRecipientSafetySummary([{ spam: true }, { spam: true }, {}]);
    expect(summary.spamCount).toBe(2);
  });

  it('counts self contacts', () => {
    const summary = getRecipientSafetySummary([{ isMe: true }]);
    expect(summary.selfCount).toBe(1);
  });

  it('counts hardBlocked contacts', () => {
    const summary = getRecipientSafetySummary([{ isContactBlocked: true }, { spam: true }]);
    expect(summary.hardBlockedCount).toBe(2);
  });

  it('counts highRisk contacts', () => {
    const summary = getRecipientSafetySummary([{ isManual: true }, {}]);
    expect(summary.highRiskCount).toBe(1);
  });

  it('does not double-count hardBlocked as highRisk', () => {
    const summary = getRecipientSafetySummary([{ isContactBlocked: true, isManual: true }]);
    expect(summary.hardBlockedCount).toBe(1);
    expect(summary.highRiskCount).toBe(0);
  });

  it('accumulates all flag types in a mixed list', () => {
    const summary = getRecipientSafetySummary([
      { isManual: true },
      { isWAContact: false },
      { isContactBlocked: true },
      { spam: true },
      { isMe: true },
    ]);
    expect(summary.total).toBe(5);
    expect(summary.manualCount).toBe(1);
    expect(summary.nonContactCount).toBe(1);
    expect(summary.blockedCount).toBe(1);
    expect(summary.spamCount).toBe(1);
    expect(summary.selfCount).toBe(1);
  });
});

describe('recipientSafety - hasRecipientSafetyRisk', () => {
  it('returns false for null summary', () => {
    expect(hasRecipientSafetyRisk(null)).toBe(false);
  });

  it('returns false for undefined summary', () => {
    expect(hasRecipientSafetyRisk(undefined)).toBe(false);
  });

  it('returns false when no risk', () => {
    const summary = { total: 5, highRiskCount: 0, hardBlockedCount: 0 };
    expect(hasRecipientSafetyRisk(summary)).toBe(false);
  });

  it('returns true when highRiskCount > 0', () => {
    const summary = { total: 5, highRiskCount: 1, hardBlockedCount: 0 };
    expect(hasRecipientSafetyRisk(summary)).toBe(true);
  });

  it('returns true when hardBlockedCount > 0', () => {
    const summary = { total: 5, highRiskCount: 0, hardBlockedCount: 1 };
    expect(hasRecipientSafetyRisk(summary)).toBe(true);
  });

  it('returns true when both are present', () => {
    const summary = { total: 5, highRiskCount: 3, hardBlockedCount: 2 };
    expect(hasRecipientSafetyRisk(summary)).toBe(true);
  });
});

describe('recipientSafety - shouldBlockBulkSend', () => {
  it('returns null for null summary', () => {
    expect(shouldBlockBulkSend(null)).toBeNull();
  });

  it('returns null for undefined summary', () => {
    expect(shouldBlockBulkSend(undefined)).toBeNull();
  });

  it('returns hard-blocked reason when hardBlockedCount > 0', () => {
    const result = shouldBlockBulkSend({ hardBlockedCount: 1, highRiskCount: 0 });
    expect(result).toEqual({ reason: 'hard-blocked' });
  });

  it('returns null when below high risk limit', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 10 };
    expect(shouldBlockBulkSend(summary)).toBeNull();
  });

  it('returns too-many-high-risk when exceeding default limit (20)', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 21 };
    const result = shouldBlockBulkSend(summary);
    expect(result).toEqual({ reason: 'too-many-high-risk', limit: 20 });
  });

  it('returns null at exactly the default limit', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 20 };
    expect(shouldBlockBulkSend(summary)).toBeNull();
  });

  it('respects custom highRiskLimit', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 6 };
    const result = shouldBlockBulkSend(summary, { highRiskLimit: 5 });
    expect(result).toEqual({ reason: 'too-many-high-risk', limit: 5 });
  });

  it('prioritizes hard-blocked over high-risk', () => {
    const summary = { hardBlockedCount: 1, highRiskCount: 30 };
    const result = shouldBlockBulkSend(summary);
    expect(result).toEqual({ reason: 'hard-blocked' });
  });

  it('returns null for clean summary', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 0 };
    expect(shouldBlockBulkSend(summary)).toBeNull();
  });
});

// WhatsApp says of groups that they are not in the address book.
describe('recipientSafety - groups', () => {
  const group = (more = {}) => ({ id: '1@g.us', contactInfo: { isGroup: true, isMyContact: false, hasChat: true, ...more } });

  it('a group with a chat is no risk, also not many of them', () => {
    expect(getRecipientSafetyFlags(group()).isHighRisk).toBe(false);
    expect(shouldBlockBulkSend(getRecipientSafetySummary(Array.from({ length: 21 }, () => group())))).toBeNull();
  });

  it('a group without a chat, a group marked as spam and a stranger stay a risk', () => {
    expect(getRecipientSafetyFlags(group({ hasChat: false })).isHighRisk).toBe(true);
    expect(getRecipientSafetyFlags(group({ spam: true })).isHardBlocked).toBe(true);
    expect(getRecipientSafetyFlags({ id: '1@c.us', contactInfo: { isMyContact: false, hasChat: true } }).isHighRisk).toBe(true);
  });
});
