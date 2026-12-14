import assert from 'node:assert/strict';
import { createWorkflowNodeContext } from './workflowExecutionContext.js';

const baseContext = {
  chatId: '6581885730@c.us',
  incomingMessage: { body: 'hello' },
  timestamp: 1777966221194,
};

const previousNode = {
  id: 'webhook_1',
  type: 'webhook',
  data: { label: 'Extract Accident Data' },
};

const currentNode = {
  id: 'confirm_1',
  type: 'confirm',
  data: { label: 'Review Accident Data' },
};

const previousResult = {
  code: 0,
  message: 'ok',
  data: { plate: 'SNF5717K', phone: '87665144' },
};

const chainedContext = createWorkflowNodeContext(
  baseContext,
  currentNode,
  previousResult,
  previousNode
);

assert.equal(chainedContext.chatId, baseContext.chatId);
assert.deepEqual(chainedContext.previousNodeResult, previousResult);
assert.deepEqual(chainedContext.workflowGraph.previousNode, {
  id: 'webhook_1',
  type: 'webhook',
  label: 'Extract Accident Data',
});
assert.deepEqual(chainedContext.workflowGraph.currentNode, {
  id: 'confirm_1',
  type: 'confirm',
  label: 'Review Accident Data',
});

console.log('workflow execution context tests passed');
