import assert from 'node:assert/strict';
import {
  getRecipientSafetyFlags,
  getRecipientSafetySummary,
  shouldBlockBulkSend,
} from './recipientSafety.js';

const manualContact = {
  id: '6511111111@c.us',
  contactInfo: {
    isManual: true,
    isWAContact: false,
    isMyContact: true,
    hasChat: false,
  },
};

const existingContact = {
  id: '6522222222@c.us',
  contactInfo: {
    isManual: false,
    isWAContact: true,
    isMyContact: true,
    hasChat: true,
    preview: { t: 1710000000 },
  },
};

assert.deepEqual(getRecipientSafetyFlags(manualContact), {
  isManual: true,
  isNonContact: true,
  hasNoChat: true,
  isBlocked: false,
  isSpam: false,
  isSelf: false,
  isHighRisk: true,
  isHardBlocked: false,
});

assert.equal(getRecipientSafetyFlags(existingContact).isHighRisk, false);

const summary = getRecipientSafetySummary([
  manualContact,
  existingContact,
  { id: 'me@c.us', contactInfo: { isMe: true } },
  { id: 'spam@c.us', contactInfo: { spam: true } },
  { id: 'blocked@c.us', contactInfo: { isContactBlocked: true } },
]);

assert.equal(summary.total, 5);
assert.equal(summary.highRiskCount, 1);
assert.equal(summary.hardBlockedCount, 2);
assert.equal(summary.selfCount, 1);
assert.equal(summary.manualCount, 1);
assert.equal(summary.nonContactCount, 1);
assert.equal(summary.noChatCount, 1);

assert.equal(shouldBlockBulkSend(summary, { sendTestMessage: false }).reason, 'hard-blocked');
assert.equal(shouldBlockBulkSend({
  ...summary,
  blockedCount: 0,
  spamCount: 0,
  hardBlockedCount: 0,
  selfCount: 1,
}, { sendTestMessage: false }), null);
assert.equal(shouldBlockBulkSend({ ...summary, hardBlockedCount: 0 }, { sendTestMessage: false }), null);
assert.equal(shouldBlockBulkSend({ ...summary, hardBlockedCount: 0, highRiskCount: 21 }, { sendTestMessage: true }).reason, 'too-many-high-risk');
assert.equal(shouldBlockBulkSend({ ...summary, hardBlockedCount: 0, highRiskCount: 2 }, { sendTestMessage: true }), null);

// WhatsApp says of groups that they are not in the address book.
const group = (more = {}) => ({ id: '1@g.us', contactInfo: { isGroup: true, isMyContact: false, hasChat: true, ...more } });
assert.equal(getRecipientSafetyFlags(group()).isHighRisk, false);
assert.equal(shouldBlockBulkSend(getRecipientSafetySummary(Array.from({ length: 21 }, () => group()))), null);
assert.equal(getRecipientSafetyFlags(group({ hasChat: false })).isHighRisk, true);
assert.equal(getRecipientSafetyFlags(group({ spam: true })).isHardBlocked, true);
assert.equal(getRecipientSafetyFlags({ id: '1@c.us', contactInfo: { isMyContact: false, hasChat: true } }).isHighRisk, true);
