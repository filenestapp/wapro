import assert from 'node:assert/strict';
import { shouldInjectMessageFunctions } from './MessageFunctionInjectionState.mjs';

const elementWithButtons = {
  querySelectorAll(selector) {
    return selector === '.wa-plus-message-functions' ? [{ closest: () => this }] : [];
  },
};

const elementWithoutButtons = {
  querySelectorAll() {
    return [];
  },
};

assert.equal(
  shouldInjectMessageFunctions('msg-1', new Set(), elementWithoutButtons),
  true,
  'new visible messages should be injected'
);

assert.equal(
  shouldInjectMessageFunctions('msg-1', new Set(['msg-1']), elementWithButtons),
  false,
  'processed messages with existing buttons should be skipped'
);

assert.equal(
  shouldInjectMessageFunctions('msg-1', new Set(), elementWithButtons),
  false,
  'messages that already have buttons should be skipped even when the bounded cache was evicted'
);

assert.equal(
  shouldInjectMessageFunctions('msg-1', new Set(['msg-1']), elementWithoutButtons),
  true,
  'processed messages whose DOM lost buttons should be reinjected'
);

console.log('MessageFunctionInjectionState tests passed');
