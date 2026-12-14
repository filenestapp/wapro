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
  querySelector() {
    return null;
  },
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
  querySelector() {
    return null;
  }
};

const msgContainerDiv = { className: 'msg-container-div' };
const dataIdMessageWithMsgContainer = {
  className: 'focusable-list-item',
  getAttribute(name) {
    return name === 'data-id' ? 'false_chat_msg_with_container' : null;
  },
  querySelector(selector) {
    return selector === 'div[data-testid="msg-container"]'
      ? msgContainerDiv
      : null;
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
  querySelector(selector) {
    if (selector === '[data-id], [data-message-id]') {
      return nestedInnerDataId;
    }
    if (selector === 'div[data-testid="msg-container"]') {
      return nestedInnerMsgContainer;
    }
    return null;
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
  dataIdMessageNode,
  'message nodes with data-id but without message-in/out classes should be insertion points'
);

assert.equal(
  findMessageFunctionInsertionPoint(nestedDataIdMessageNode),
  dataIdMessageNode,
  'wrappers should use nested data-id message nodes when message-in/out classes are absent'
);

assert.equal(
  findMessageFunctionInsertionPoint(dataIdMessageWithText),
  dataIdMessageWithText,
  'data-id messages should append functions as the final child of the message node'
);

assert.equal(
  findMessageFunctionInsertionPoint(dataIdMessageWithMsgContainer),
  msgContainerDiv,
  'data-id messages should append functions inside div[data-testid="msg-container"] when available'
);

assert.equal(
  findMessageFunctionInsertionPoint(messageClassWrapperWithNestedDataId),
  dataIdMessageWithText,
  'data-id matching should take priority over message-in/out wrapper classes'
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
