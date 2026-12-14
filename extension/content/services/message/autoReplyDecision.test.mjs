import assert from 'node:assert/strict';
import {
  canAutoReplyToIncomingMessage,
  isSameChatId,
  resolveAutoReplyDecision,
} from './autoReplyDecision.mjs';

assert.equal(
  canAutoReplyToIncomingMessage({ isGroupMsg: false }, '123@c.us', 'me@c.us'),
  true,
  'personal messages should be eligible'
);

assert.equal(
  canAutoReplyToIncomingMessage({ isGroupMsg: true, mentionedJidList: ['other@c.us'] }, 'g@g.us', 'me@c.us'),
  false,
  'group messages should require current user mention'
);

assert.equal(
  canAutoReplyToIncomingMessage({ isGroupMsg: true, mentionedJidList: ['me@c.us'] }, 'g@g.us', 'me@c.us'),
  true,
  'mentioned group messages should be eligible'
);

assert.deepEqual(
  resolveAutoReplyDecision({
    workflowExecuted: true,
    aiAssistantEnabled: true,
    globalAutoReplyEnabled: true,
    canProcessChat: true,
    fallbackSource: 'timeBased',
    fallbackMessage: 'Office closed',
  }),
  {
    shouldUseAIAssistant: false,
    reason: 'workflow-executed',
    fallback: null,
  },
  'workflow execution should suppress auto replies'
);

assert.deepEqual(
  resolveAutoReplyDecision({
    aiAssistantEnabled: true,
    globalAutoReplyEnabled: false,
    canProcessChat: true,
    fallbackMessage: 'Welcome',
  }),
  {
    shouldUseAIAssistant: true,
    reason: 'contact-ai-assistant',
    fallback: null,
  },
  'contact AI Assistant should have top priority without global fallback'
);

assert.deepEqual(
  resolveAutoReplyDecision({
    aiAssistantEnabled: true,
    globalAutoReplyEnabled: true,
    canProcessChat: true,
    fallbackSource: 'timeBased',
    fallbackMessage: 'After hours',
  }),
  {
    shouldUseAIAssistant: true,
    reason: 'contact-ai-assistant',
    fallback: {
      source: 'timeBased',
      message: 'After hours',
    },
  },
  'contact AI Assistant should use configured time-based fallback when global auto reply is enabled'
);

assert.deepEqual(
  resolveAutoReplyDecision({
    aiAssistantEnabled: false,
    globalAutoReplyEnabled: true,
    canProcessChat: true,
    fallbackSource: 'autoReply',
    fallbackMessage: 'Welcome',
  }),
  {
    shouldUseAIAssistant: true,
    reason: 'global-auto-reply',
    fallback: {
      source: 'autoReply',
      message: 'Welcome',
    },
  },
  'global auto reply should route through AI Assistant with fallback'
);

assert.deepEqual(
  resolveAutoReplyDecision({
    aiAssistantEnabled: false,
    globalAutoReplyEnabled: false,
    canProcessChat: true,
  }),
  {
    shouldUseAIAssistant: false,
    reason: 'disabled',
    fallback: null,
  },
  'no auto reply should happen when both controls are disabled'
);

assert.equal(
  isSameChatId('123%40c.us', '123@c.us'),
  true,
  'encoded chat IDs should match decoded chat IDs'
);

assert.equal(
  isSameChatId('123@c.us', '456@c.us'),
  false,
  'different chat IDs should not match'
);

console.log('autoReplyDecision tests passed');
