import type { DbMessageForwardRule } from '../types/whatsapp';

export type MessageForwardRule = DbMessageForwardRule;

export interface MessageForwardMatcher {
  senderId?: string;
  containsText?: string;
  regexText?: string;
  messageTypes?: string[];
}

export interface ForwardableMessage {
  id?: string;
  serialized?: string;
  type?: string;
  chatId?: string;
  from?: string;
  author?: string;
  body?: string;
  caption?: string;
  text?: string;
  content?: string;
  title?: string;
  description?: string;
  filename?: string;
  fileName?: string;
  quotedMsg?: {
    body?: string;
    caption?: string;
    text?: string;
    content?: string;
  };
  album?: Array<{
    body?: string;
    caption?: string;
    text?: string;
    content?: string;
    type?: string;
    url?: string;
  }>;
  fromMe?: boolean;
  isFromMe?: boolean;
  isMedia?: boolean;
  hasMedia?: boolean;
}

const normalize = (value?: string) => String(value || '').trim();

const addTextCandidate = (parts: string[], value: unknown): void => {
  if (typeof value !== 'string') return;
  const normalized = normalize(value);
  if (normalized) parts.push(normalized);
};

const normalizeList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => normalize(String(item || '')).toLowerCase()).filter(Boolean))];
};

const normalizeMatcher = (value: unknown): MessageForwardMatcher => {
  const raw = value as Partial<MessageForwardMatcher>;
  return {
    senderId: normalize(raw.senderId),
    containsText: normalize(raw.containsText),
    regexText: normalize(raw.regexText),
    messageTypes: normalizeList(raw.messageTypes),
  };
};

const hasMatcherConditions = (matcher: MessageForwardMatcher): boolean => {
  return Boolean(
    matcher.senderId ||
    matcher.containsText ||
    matcher.regexText ||
    (Array.isArray(matcher.messageTypes) && matcher.messageTypes.length > 0),
  );
};

const compileForwardingRegex = (rawPattern: string, caseSensitive: boolean): RegExp => {
  let pattern = rawPattern;
  const flags = new Set<string>();

  if (!caseSensitive) {
    flags.add('i');
  }

  // Users often paste PCRE-style inline case-insensitive regexes. JavaScript
  // does not support (?i), so translate the leading modifier to a JS flag.
  if (pattern.startsWith('(?i)')) {
    flags.add('i');
    pattern = pattern.slice(4);
  }

  return new RegExp(pattern, [...flags].join(''));
};

export function getForwardableMessageText(message: ForwardableMessage): string {
  const parts: string[] = [];

  addTextCandidate(parts, message.body);
  addTextCandidate(parts, message.caption);
  addTextCandidate(parts, message.text);
  addTextCandidate(parts, message.content);
  addTextCandidate(parts, message.title);
  addTextCandidate(parts, message.description);
  addTextCandidate(parts, message.filename);
  addTextCandidate(parts, message.fileName);

  if (message.quotedMsg) {
    addTextCandidate(parts, message.quotedMsg.body);
    addTextCandidate(parts, message.quotedMsg.caption);
    addTextCandidate(parts, message.quotedMsg.text);
    addTextCandidate(parts, message.quotedMsg.content);
  }

  if (Array.isArray(message.album)) {
    message.album.forEach((item) => {
      addTextCandidate(parts, item.body);
      addTextCandidate(parts, item.caption);
      addTextCandidate(parts, item.text);
      addTextCandidate(parts, item.content);
      addTextCandidate(parts, item.type);
      addTextCandidate(parts, item.url);
    });
  }

  return parts.join('\n');
}

export function normalizeMessageForwardRules(value: unknown): MessageForwardRule[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const raw = item as Partial<MessageForwardRule>;
      const legacyMatcher = normalizeMatcher({
        senderId: raw.senderId,
        containsText: raw.containsText,
        regexText: raw.regexText,
        messageTypes: (raw as any).messageTypes,
      });
      const matchers = Array.isArray(raw.matchers)
        ? raw.matchers.map(normalizeMatcher).filter(hasMatcherConditions)
        : [];
      const normalizedMatchers = matchers.length > 0
        ? matchers
        : (hasMatcherConditions(legacyMatcher) ? [legacyMatcher] : []);

      return {
        id: normalize(raw.id) || `rule-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        name: normalize(raw.name) || 'Forward rule',
        enabled: raw.enabled !== false,
        sourceChatId: normalize(raw.sourceChatId),
        targetChatId: normalize(raw.targetChatId),
        matchers: normalizedMatchers,
        senderId: legacyMatcher.senderId,
        containsText: legacyMatcher.containsText,
        regexText: legacyMatcher.regexText,
        caseSensitive: Boolean(raw.caseSensitive),
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt,
      };
    })
    .filter((rule) => rule.sourceChatId && rule.targetChatId);
}

export function getForwardableMessageTypes(message: ForwardableMessage): string[] {
  const types = new Set<string>();
  const addType = (type: unknown) => {
    const normalizedType = normalize(String(type || '')).toLowerCase();
    if (normalizedType) types.add(normalizedType);
  };

  addType(message.type);
  if (message.isMedia || message.hasMedia) {
    types.add('media');
  }
  if (Array.isArray(message.album)) {
    message.album.forEach((item) => addType(item.type));
  }

  return [...types];
}

function messageMatchesForwardMatcher(
  message: ForwardableMessage,
  matcher: MessageForwardMatcher,
  caseSensitive: boolean,
): boolean {
  if (matcher.senderId) {
    const senderCandidates = [message.author, message.from].map(normalize).filter(Boolean);
    if (!senderCandidates.includes(matcher.senderId)) return false;
  }

  const expectedTypes = normalizeList(matcher.messageTypes);
  if (expectedTypes.length > 0) {
    const messageTypes = getForwardableMessageTypes(message);
    if (!expectedTypes.some((type) => messageTypes.includes(type))) return false;
  }

  const text = getForwardableMessageText(message);
  const comparableText = caseSensitive ? text : text.toLowerCase();

  if (matcher.containsText) {
    const expected = caseSensitive ? matcher.containsText : matcher.containsText.toLowerCase();
    if (!comparableText.includes(expected)) return false;
  }

  if (matcher.regexText) {
    try {
      const regex = compileForwardingRegex(matcher.regexText, caseSensitive);
      if (!regex.test(text)) return false;
    } catch {
      return false;
    }
  }

  return true;
}

export function messageMatchesForwardRule(message: ForwardableMessage, rule: MessageForwardRule): boolean {
  if (!rule.enabled) return false;
  if (!rule.sourceChatId || !rule.targetChatId) return false;
  if (rule.sourceChatId === rule.targetChatId) return false;
  if (message.fromMe || message.isFromMe) return false;
  if (normalize(message.chatId) !== rule.sourceChatId) return false;

  const normalized = normalizeMessageForwardRules([rule])[0];
  const matchers = normalized?.matchers || [];
  if (matchers.length === 0) return true;

  return matchers.some((matcher) => messageMatchesForwardMatcher(message, matcher, Boolean(rule.caseSensitive)));
}

export function getMatchingForwardRules(message: ForwardableMessage, rules: MessageForwardRule[]): MessageForwardRule[] {
  return rules.filter((rule) => messageMatchesForwardRule(message, rule));
}
