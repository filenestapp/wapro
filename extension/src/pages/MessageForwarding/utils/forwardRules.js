// Plain-language helpers for the Forward messages page.

export const MESSAGE_TYPES = ['chat', 'image', 'video', 'audio', 'document', 'sticker', 'album', 'location', 'vcard', 'event'];

const TYPE_LABEL_KEYS = {
  ptt: 'messageForwardingTypeAudio',
  ptv: 'messageForwardingTypeVideo',
  multi_vcard: 'messageForwardingTypeContact',
  chat: 'messageForwardingTypeText',
  image: 'messageForwardingTypeImage',
  video: 'messageForwardingTypeVideo',
  audio: 'messageForwardingTypeAudio',
  document: 'messageForwardingTypeDocument',
  sticker: 'messageForwardingTypeSticker',
  album: 'messageForwardingTypeAlbum',
  location: 'messageForwardingTypeLocation',
  vcard: 'messageForwardingTypeContact',
  event: 'messageForwardingTypeEvent',
};

export const typeLabelKey = (type) => Object.hasOwn(TYPE_LABEL_KEYS, type) ? TYPE_LABEL_KEYS[type] : 'messageForwardingTypeOther';

export const emptyMatcher = () => ({ senderId: '', containsText: '', regexText: '', messageTypes: [] });

export const newRule = (name) => ({
  id: `forward-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  name,
  enabled: true,
  sourceChatId: '',
  targetChatId: '',
  matchers: [emptyMatcher()],
  caseSensitive: false,
});

export const isGroupChatId = (chatId) => String(chatId || '').includes('@g.us');

/** A rule always has at least one (possibly empty) matcher to edit. */
export const ruleMatchers = (rule) => (rule?.matchers?.length ? rule.matchers : [emptyMatcher()]);

const isEmptyMatcher = (m) =>
  !m?.senderId?.trim() && !m?.containsText?.trim() && !m?.regexText?.trim() && !(m?.messageTypes || []).length;

/**
 * Short description of which messages a rule forwards, e.g.
 * `containing "order" · Image, Video only · +1 more`.
 * Returns '' when the rule forwards every message.
 */
export function describeMatch(rule, t) {
  const matchers = ruleMatchers(rule).filter((m) => !isEmptyMatcher(m));
  if (!matchers.length) return '';
  const [first] = matchers;
  const parts = [];
  if (first.containsText?.trim()) parts.push(t('fwSummaryContains', { text: first.containsText.trim() }));
  if (first.messageTypes?.length) {
    parts.push(t('fwSummaryTypes', { types: first.messageTypes.map((type) => t(typeLabelKey(type))).join(t('arListSeparator')) }));
  }
  if (first.senderId?.trim()) parts.push(t('fwSummarySender'));
  if (first.regexText?.trim()) parts.push(t('fwSummaryPattern'));
  if (matchers.length > 1) parts.push(t('fwSummaryMore', { count: matchers.length - 1 }));
  return parts.join(' · ');
}

/** Why a rule cannot be saved yet, as a translation key; '' when it is fine. */
export function ruleProblem(rule) {
  const from = rule?.sourceChatId?.trim();
  const to = rule?.targetChatId?.trim();
  if (!from || !to) return 'fwNeedChats';
  if (from === to) return 'fwSameChat';
  return '';
}
