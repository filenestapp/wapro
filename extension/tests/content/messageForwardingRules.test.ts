import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getMatchingForwardRules,
  loadMessageForwardRules,
  messageMatchesForwardRule,
  normalizeMessageForwardRules,
  saveMessageForwardRules,
  type MessageForwardRule,
} from '../../src/services/messageForwardingRules';
import { closeUserDatabase, getCurrentDatabase, initializeDatabase } from '../../src/utils/database';

const baseRule: MessageForwardRule = {
  id: 'r1',
  name: 'Accident group forwarding',
  enabled: true,
  sourceChatId: '120363111@g.us',
  targetChatId: '120363222@g.us',
};

const baseMessage = {
  id: 'false_120363111@g.us_ABC',
  serialized: 'false_120363111@g.us_ABC',
  chatId: '120363111@g.us',
  from: '6580844907@c.us',
  author: '6580844907@c.us',
  body: 'ACTIVATION TICKET: SNF5717K',
  fromMe: false,
};

describe('message forwarding rules', () => {
  const testUserId = `message-forwarding-test-${Date.now()}`;

  beforeEach(async () => {
    await initializeDatabase(testUserId, { skipDefaults: true });
    await getCurrentDatabase().messageForwardRules.clear();
  });

  afterEach(async () => {
    const testDb = getCurrentDatabase();
    await testDb.delete();
    await closeUserDatabase(testUserId);
  });

  it('matches enabled source chat rules', () => {
    expect(messageMatchesForwardRule(baseMessage, baseRule)).toBe(true);
  });

  it('does not match own messages or same target/source rules', () => {
    expect(messageMatchesForwardRule({ ...baseMessage, fromMe: true }, baseRule)).toBe(false);
    expect(messageMatchesForwardRule(baseMessage, { ...baseRule, targetChatId: baseRule.sourceChatId })).toBe(false);
  });

  it('matches optional sender and content filters when provided', () => {
    expect(messageMatchesForwardRule(baseMessage, {
      ...baseRule,
      senderId: '6580844907@c.us',
      containsText: 'activation ticket',
    })).toBe(true);

    expect(messageMatchesForwardRule(baseMessage, {
      ...baseRule,
      senderId: '6599999999@c.us',
    })).toBe(false);
  });

  it('supports regex content filters and rejects invalid regex', () => {
    expect(messageMatchesForwardRule(baseMessage, {
      ...baseRule,
      regexText: 'SN[A-Z]\\d+',
    })).toBe(true);

    expect(messageMatchesForwardRule(baseMessage, {
      ...baseRule,
      regexText: '[',
    })).toBe(false);
  });

  it('supports inline case-insensitive regex filters for media captions', () => {
    expect(messageMatchesForwardRule({
      ...baseMessage,
      body: '',
      type: 'image',
      caption: 'T4d8 7814p Ty',
    }, {
      ...baseRule,
      regexText: '(?i)^(?:\\d{3,4}\\s+[a-z]\\d[a-z]\\d|[a-z]\\d[a-z]\\d\\s+\\d{3,4}[a-z]?\\s+[a-z]{2}|\\d{3,4}\\s+[a-z]\\d[a-z]\\([a-z]+\\)\\d|[a-z]\\d[a-z]\\([a-z]+\\)\\d\\s+\\d{3,4}|\\d{3,4}\\s+[a-z]\\([a-z]+\\)\\d[a-z]\\d)$',
    })).toBe(true);
  });

  it('matches media captions when text body is empty', () => {
    expect(messageMatchesForwardRule({
      ...baseMessage,
      body: '',
      caption: 'ACTIVATION TICKET: SNF5717K',
    }, {
      ...baseRule,
      containsText: 'activation ticket',
    })).toBe(true);
  });

  it('matches album item captions for non-text messages', () => {
    expect(messageMatchesForwardRule({
      ...baseMessage,
      body: '',
      caption: '',
      type: 'album',
      album: [
        {
          id: 'false_120363111@g.us_ALBUM_1',
          type: 'image',
          caption: 'ACTIVATION TICKET: SNF5717K',
        },
      ],
    }, {
      ...baseRule,
      containsText: 'activation ticket',
    })).toBe(true);
  });

  it('matches when any matcher in the rule matches', () => {
    expect(messageMatchesForwardRule({
      ...baseMessage,
      body: 'Invoice reminder',
      author: '6599999999@c.us',
    }, {
      ...baseRule,
      matchers: [
        { senderId: '6580844907@c.us', containsText: 'activation ticket' },
        { senderId: '6599999999@c.us', containsText: 'invoice' },
      ],
    })).toBe(true);

    expect(messageMatchesForwardRule({
      ...baseMessage,
      body: 'Invoice reminder',
      author: '6599999999@c.us',
    }, {
      ...baseRule,
      matchers: [
        { senderId: '6580844907@c.us', containsText: 'activation ticket' },
        { senderId: '6599999999@c.us', containsText: 'accident' },
      ],
    })).toBe(false);
  });

  it('matches selected message types', () => {
    expect(messageMatchesForwardRule({
      ...baseMessage,
      body: '',
      caption: 'damage photo',
      type: 'image',
    }, {
      ...baseRule,
      matchers: [
        { messageTypes: ['image', 'video'] },
      ],
    })).toBe(true);

    expect(messageMatchesForwardRule({
      ...baseMessage,
      body: 'hello',
      type: 'chat',
    }, {
      ...baseRule,
      matchers: [
        { messageTypes: ['image', 'video'] },
      ],
    })).toBe(false);
  });

  it('normalizes stored rules and returns matching rules', () => {
    const rules = normalizeMessageForwardRules([
      { ...baseRule, id: 'match' },
      { ...baseRule, id: 'disabled', enabled: false },
      { ...baseRule, id: 'wrong-source', sourceChatId: '111@c.us' },
      { id: 'invalid', targetChatId: '120363222@g.us' },
    ]);

    expect(rules).toHaveLength(3);
    expect(getMatchingForwardRules(baseMessage, rules).map((rule) => rule.id)).toEqual(['match']);
  });

  it('persists rules in the current IndexedDB database', async () => {
    await saveMessageForwardRules([
      { ...baseRule, id: 'stored', name: 'Stored rule' },
    ]);

    const storedRules = await loadMessageForwardRules();

    expect(storedRules).toHaveLength(1);
    expect(storedRules[0]).toMatchObject({
      id: 'stored',
      name: 'Stored rule',
      sourceChatId: baseRule.sourceChatId,
      targetChatId: baseRule.targetChatId,
    });
    expect(storedRules[0].updatedAt).toBeInstanceOf(Date);
  });
});
