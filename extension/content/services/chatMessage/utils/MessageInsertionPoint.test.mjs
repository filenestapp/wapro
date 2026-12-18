import assert from 'node:assert/strict';
import { findMessageFunctionInsertionPoint } from './MessageInsertionPoint.mjs';

const selfMessageNode = {
  className: 'message-in focusable-list-item',
  querySelector() {
    return null;
  },
};

const nestedMessageNode = {
  className: 'copyable-area',
  querySelector(selector) {
    return selector === '[class*="message-out"]'
      ? { className: 'message-out' }
      : null;
  },
};

const unrelatedNode = {
  className: 'search-result-container',
  querySelector() {
    return null;
  },
};

const dataIdMessageNode = {
  className: 'focusable-list-item',
  getAttribute(name) {
    return name === 'data-id' ? 'false_chat_msg' : null;
  },
  querySelectorAll() { return []; },
};

const nestedDataIdMessageNode = {
  className: 'virtualized-wrapper',
  getAttribute() {
    return null;
  },
  querySelector(selector) {
    return selector === '[data-id], [data-message-id]'
      ? dataIdMessageNode
      : null;
  },
};

const dataIdMessageWithText = {
  className: 'focusable-list-item',
  getAttribute(name) {
    return name === 'data-id' ? 'false_chat_msg_with_text' : null;
  },
  querySelectorAll() { return []; }
};

const msgContainerDiv = { className: 'msg-container-div' };
const dataIdMessageWithMsgContainer = {
  className: 'focusable-list-item',
  getAttribute(name) {
    return name === 'data-id' ? 'false_chat_msg_with_container' : null;
  },
  querySelectorAll(selector) {
    return selector === '[data-testid="msg-container"]' ? [msgContainerDiv] : [];
  }
};

const messageClassWrapperWithNestedDataId = {
  className: 'message-in focusable-list-item',
  getAttribute() {
    return null;
  },
  querySelector(selector) {
    return selector === '[data-id], [data-message-id]'
      ? dataIdMessageWithText
      : null;
  },
};

const messageClassWrapperWithNestedMsgContainer = {
  className: 'message-in focusable-list-item',
  getAttribute() {
    return null;
  },
  querySelector(selector) {
    return selector === '[data-id], [data-message-id]'
      ? dataIdMessageWithMsgContainer
      : null;
  },
};

const nestedInnerDataId = {
  className: 'focusable-list-item',
  getAttribute(name) {
    return name === 'data-id' ? 'false_inner_msg' : null;
  },
  querySelector() {
    return null;
  },
};
const nestedInnerMsgContainer = {
  className: 'inner-msg-container',
  closest(selector) {
    return selector === '[data-id], [data-message-id]' ? nestedInnerDataId : null;
  },
};
const outerDataIdWrapperWithNestedMessage = {
  className: 'virtualized-wrapper',
  getAttribute(name) {
    return name === 'data-id' ? 'false_outer_wrapper' : null;
  },
  querySelectorAll(selector) {
    return selector === '[data-testid="msg-container"]' ? [nestedInnerMsgContainer] : [];
  },
};

assert.equal(
  findMessageFunctionInsertionPoint(selfMessageNode),
  selfMessageNode,
  'search-jump nodes that are themselves message containers should be insertion points'
);

assert.deepEqual(
  findMessageFunctionInsertionPoint(nestedMessageNode),
  { className: 'message-out' },
  'wrappers should use nested message containers as insertion points'
);

assert.equal(
  findMessageFunctionInsertionPoint(dataIdMessageNode),
  null,
  'a bare message ID must wait for the bubble'
);

assert.equal(
  findMessageFunctionInsertionPoint(nestedDataIdMessageNode),
  null,
  'a wrapper must wait for a nested bubble'
);

assert.equal(
  findMessageFunctionInsertionPoint(dataIdMessageWithText),
  null,
  'a row without a stable bubble must not receive controls'
);

assert.equal(
  findMessageFunctionInsertionPoint(dataIdMessageWithMsgContainer),
  msgContainerDiv,
  'data-id messages should append functions inside div[data-testid="msg-container"] when available'
);

assert.equal(
  findMessageFunctionInsertionPoint(messageClassWrapperWithNestedDataId),
  null,
  'the nested ID must wait for its own bubble'
);

assert.equal(
  findMessageFunctionInsertionPoint(messageClassWrapperWithNestedMsgContainer),
  msgContainerDiv,
  'nested data-id messages should still prefer msg-container as insertion point'
);

assert.equal(
  findMessageFunctionInsertionPoint(outerDataIdWrapperWithNestedMessage),
  null,
  'outer data-id wrappers must not inject into a nested message msg-container'
);

assert.equal(
  findMessageFunctionInsertionPoint(unrelatedNode),
  null,
  'unrelated nodes should not have insertion points'
);

console.log('MessageInsertionPoint tests passed');
