export const HIGH_RISK_RECIPIENT_LIMIT = 20;

export const readFlag = (contact, key) => {
  const info = contact?.contactInfo || {};
  return contact?.[key] ?? info?.[key] ?? contact?.customData?.[key];
};

export const getRecipientSafetyFlags = (contact) => {
  const info = contact?.contactInfo || {};
  const isManual = Boolean(readFlag(contact, 'isManual'));
  // A group is never in the address book. The user is a member, so it is no stranger.
  const isGroup = Boolean(readFlag(contact, 'isGroup')) || String(contact?.id || '').endsWith('@g.us');
  const isNonContact = !isGroup && (readFlag(contact, 'isWAContact') === false || readFlag(contact, 'isMyContact') === false);
  const hasPreview = Boolean(info.preview || contact?.preview);
  const hasNoChat = readFlag(contact, 'hasChat') === false || (!hasPreview && (isManual || isNonContact));
  const isBlocked = Boolean(readFlag(contact, 'isContactBlocked'));
  const isSpam = Boolean(readFlag(contact, 'spam'));
  const isSelf = Boolean(readFlag(contact, 'isMe'));
  const isHardBlocked = isBlocked || isSpam;
  const isHighRisk = !isHardBlocked && (isManual || isNonContact || hasNoChat);

  return {
    isManual,
    isNonContact,
    hasNoChat,
    isBlocked,
    isSpam,
    isSelf,
    isHighRisk,
    isHardBlocked,
  };
};

export const getRecipientSafetySummary = (contacts = []) => {
  return contacts.reduce((summary, contact) => {
    const flags = getRecipientSafetyFlags(contact);
    summary.total += 1;
    if (flags.isManual) summary.manualCount += 1;
    if (flags.isNonContact) summary.nonContactCount += 1;
    if (flags.hasNoChat) summary.noChatCount += 1;
    if (flags.isBlocked) summary.blockedCount += 1;
    if (flags.isSpam) summary.spamCount += 1;
    if (flags.isSelf) summary.selfCount += 1;
    if (flags.isHighRisk) summary.highRiskCount += 1;
    if (flags.isHardBlocked) summary.hardBlockedCount += 1;
    return summary;
  }, {
    total: 0,
    manualCount: 0,
    nonContactCount: 0,
    noChatCount: 0,
    blockedCount: 0,
    spamCount: 0,
    selfCount: 0,
    highRiskCount: 0,
    hardBlockedCount: 0,
  });
};

export const hasRecipientSafetyRisk = (summary) => {
  return Boolean(summary && (summary.highRiskCount > 0 || summary.hardBlockedCount > 0));
};

export const shouldBlockBulkSend = (summary, options = {}) => {
  const highRiskLimit = options.highRiskLimit ?? HIGH_RISK_RECIPIENT_LIMIT;

  if (!summary) return null;
  if (summary.hardBlockedCount > 0) {
    return { reason: 'hard-blocked' };
  }
  if (summary.highRiskCount > highRiskLimit) {
    return { reason: 'too-many-high-risk', limit: highRiskLimit };
  }

  return null;
};
