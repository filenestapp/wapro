import assert from 'node:assert/strict';
import {
  createEmptyWorkflowGraph,
  createWorkflowEdgeId,
  createWorkflowNode,
  getExecutableWorkflowNodes,
  validateWorkflowGraph,
  WORKFLOW_NODE_TYPES,
} from './workflowGraph.js';

const graph = createEmptyWorkflowGraph();
const confirmNode = createWorkflowNode(
  WORKFLOW_NODE_TYPES.CONFIRM,
  { x: 320, y: 200 },
  {
    title: 'Confirm accident workflow',
    message: 'Continue with the extracted accident data?',
    confirmText: 'Continue',
    cancelText: 'Stop',
  }
);

graph.nodes = [
  graph.nodes.find(node => node.type === WORKFLOW_NODE_TYPES.START),
  confirmNode,
  graph.nodes.find(node => node.type === WORKFLOW_NODE_TYPES.END),
].filter(Boolean);
graph.edges = [
  {
    id: createWorkflowEdgeId('start', confirmNode.id),
    source: 'start',
    target: confirmNode.id,
  },
  {
    id: createWorkflowEdgeId(confirmNode.id, 'end'),
    source: confirmNode.id,
    target: 'end',
  },
];

const validation = validateWorkflowGraph(graph);
assert.deepEqual(validation.errors, []);
assert.equal(validation.valid, true);

const executableNodes = getExecutableWorkflowNodes(graph);
assert.equal(executableNodes.length, 1);
assert.equal(executableNodes[0].type, WORKFLOW_NODE_TYPES.CONFIRM);

console.log('workflowGraph confirm node tests passed');
