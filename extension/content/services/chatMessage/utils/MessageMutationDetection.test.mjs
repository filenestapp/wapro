import assert from 'node:assert/strict';
import { isMessageLikeElement } from './MessageMutationDetection.mjs';

const dataIdNode = {
  getAttribute(name) {
    return name === 'data-id' ? 'false_chat_msg' : null;
  },
  className: '',
  querySelector() {
    return null;
  },
};

const nestedDataIdNode = {
  getAttribute() {
    return null;
  },
  className: '',
  querySelector(selector) {
    return selector.includes('[data-id]') ? {} : null;
  },
};

const messageClassNode = {
  getAttribute() {
    return null;
  },
  className: 'message-in focusable-list-item',
  querySelector() {
    return null;
  },
};

const unrelatedNode = {
  getAttribute() {
    return null;
  },
  className: 'search-result-container',
  querySelector() {
    return null;
  },
};

const injectedButtonsNode = {
  classList: {
    contains(name) {
      return name === 'wa-plus-message-functions';
    },
  },
  closest() {
    return null;
  },
  getAttribute(name) {
    return name === 'data-message-id' ? 'msg-1' : null;
  },
  className: 'wa-plus-message-functions',
  querySelector(selector) {
    return selector.includes('[data-id]') ? {} : null;
  },
};

assert.equal(
  isMessageLikeElement(dataIdNode),
  true,
  'search-jump message nodes with data-id should trigger injection'
);

assert.equal(
  isMessageLikeElement(nestedDataIdNode),
  true,
  'virtualized wrappers containing data-id messages should trigger injection'
);

assert.equal(
  isMessageLikeElement(messageClassNode),
  true,
  'normal message class nodes should trigger injection'
);

assert.equal(
  isMessageLikeElement(unrelatedNode),
  false,
  'unrelated DOM nodes should not trigger injection'
);

assert.equal(
  isMessageLikeElement(injectedButtonsNode),
  false,
  'WA Plus injected function buttons must not retrigger message mutation processing'
);

console.log('MessageMutationDetection tests passed');
