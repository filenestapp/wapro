export const WORKFLOW_GRAPH_VERSION = 1;

export const WORKFLOW_NODE_TYPES = {
  START: 'start',
  WEBHOOK: 'webhook',
  MESSAGE: 'message',
  DELAY: 'delay',
  CONFIRM: 'confirm',
  WORKFLOW: 'workflow',
  END: 'end',
};

export const WORKFLOW_NODE_LABELS = {
  [WORKFLOW_NODE_TYPES.START]: 'Start',
  [WORKFLOW_NODE_TYPES.WEBHOOK]: 'Integration action',
  [WORKFLOW_NODE_TYPES.MESSAGE]: 'Send Message',
  [WORKFLOW_NODE_TYPES.DELAY]: 'Delay',
  [WORKFLOW_NODE_TYPES.CONFIRM]: 'Confirm',
  [WORKFLOW_NODE_TYPES.WORKFLOW]: 'Workflow',
  [WORKFLOW_NODE_TYPES.END]: 'End',
};

export const WORKFLOW_NODE_TRANSLATION_KEYS = {
  [WORKFLOW_NODE_TYPES.START]: 'workflowNodeStart',
  [WORKFLOW_NODE_TYPES.WEBHOOK]: 'workflowNodeWebhook',
  [WORKFLOW_NODE_TYPES.MESSAGE]: 'workflowNodeMessage',
  [WORKFLOW_NODE_TYPES.DELAY]: 'workflowNodeDelay',
  [WORKFLOW_NODE_TYPES.CONFIRM]: 'workflowNodeConfirm',
  [WORKFLOW_NODE_TYPES.WORKFLOW]: 'workflowNodeWorkflow',
  [WORKFLOW_NODE_TYPES.END]: 'workflowNodeEnd',
};

export const getWorkflowNodeLabel = (type, t) => {
  const key = Object.hasOwn(WORKFLOW_NODE_TRANSLATION_KEYS, type) ? WORKFLOW_NODE_TRANSLATION_KEYS[type] : undefined;
  return t ? t(key || 'flowUnknownStep') : (WORKFLOW_NODE_LABELS[type] || type);
};

const START_NODE_ID = 'start';
const END_NODE_ID = 'end';

export const createWorkflowNodeId = (type = 'node') => {
  const suffix = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().slice(0, 8)
    : `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return `${type}_${suffix}`;
};

export const createWorkflowEdgeId = (source, target) => `edge_${source}_${target}_${Date.now()}`;

export const createWorkflowNode = (type, position = { x: 260, y: 180 }, data = {}) => ({
  id: type === WORKFLOW_NODE_TYPES.START
    ? START_NODE_ID
    : type === WORKFLOW_NODE_TYPES.END
      ? END_NODE_ID
      : createWorkflowNodeId(type),
  type,
  position,
  data,
});

export const createEmptyWorkflowGraph = () => ({
  version: WORKFLOW_GRAPH_VERSION,
  nodes: [
    createWorkflowNode(WORKFLOW_NODE_TYPES.START, { x: 40, y: 180 }),
    createWorkflowNode(WORKFLOW_NODE_TYPES.END, { x: 520, y: 180 }),
  ],
  edges: [
    {
      id: createWorkflowEdgeId(START_NODE_ID, END_NODE_ID),
      source: START_NODE_ID,
      target: END_NODE_ID,
    },
  ],
});

export const getWorkflowGraph = (actionConfig) => {
  if (actionConfig?.workflowGraph?.nodes && actionConfig?.workflowGraph?.edges) {
    return normalizeWorkflowGraph(actionConfig.workflowGraph);
  }
  return null;
};

export const normalizeWorkflowGraph = (graph) => ({
  version: graph?.version || WORKFLOW_GRAPH_VERSION,
  nodes: Array.isArray(graph?.nodes)
    ? graph.nodes.map(node => ({
      id: String(node.id),
      type: node.type,
      position: {
        x: Number(node.position?.x ?? 0),
        y: Number(node.position?.y ?? 0),
      },
      data: node.data && typeof node.data === 'object' ? node.data : {},
    }))
    : [],
  edges: Array.isArray(graph?.edges)
    ? graph.edges.map(edge => ({
      id: String(edge.id),
      source: String(edge.source),
      target: String(edge.target),
    }))
    : [],
});

export const convertActionToWorkflowGraph = (actionConfig = {}) => {
  const existingGraph = getWorkflowGraph(actionConfig);
  if (existingGraph) {
    return existingGraph;
  }

  const graph = createEmptyWorkflowGraph();
  const hasMessageAction = Boolean(actionConfig.customMessage || actionConfig.messageTemplateId);
  const hasIntegrationAction = Boolean(actionConfig.actionId);

  const linkedWorkflowNode = actionConfig.nextWorkflowId
    ? createWorkflowNode(
      WORKFLOW_NODE_TYPES.WORKFLOW,
      { x: hasMessageAction || hasIntegrationAction ? 480 : 280, y: 180 },
      {
        workflowId: actionConfig.nextWorkflowId,
        workflowName: actionConfig.nextWorkflowName || '',
      }
    )
    : null;

  if (!hasMessageAction && !hasIntegrationAction && !linkedWorkflowNode) {
    return graph;
  }

  const actionNode = (hasMessageAction || hasIntegrationAction)
    ? createWorkflowNode(
      hasMessageAction ? WORKFLOW_NODE_TYPES.MESSAGE : WORKFLOW_NODE_TYPES.WEBHOOK,
      { x: linkedWorkflowNode ? 260 : 280, y: 180 },
      hasMessageAction
        ? {
          messageTemplateId: actionConfig.messageTemplateId || '',
          customMessage: actionConfig.customMessage || '',
          contactFilters: actionConfig.contactFilters || null,
        }
        : {
          actionId: actionConfig.actionId || '',
          contextCount: actionConfig.contextCount || 0,
        }
    )
    : null;

  const startNode = graph.nodes.find(node => node.id === START_NODE_ID);
  const baseEndNode = graph.nodes.find(node => node.id === END_NODE_ID);
  const middleNodes = [actionNode, linkedWorkflowNode].filter(Boolean);
  const endNode = baseEndNode
    ? {
      ...baseEndNode,
      position: {
        x: middleNodes.length > 1 ? 700 : 520,
        y: 180,
      },
    }
    : null;
  const pathNodes = [startNode, ...middleNodes, endNode].filter(Boolean);

  graph.nodes = pathNodes;
  graph.edges = pathNodes.slice(0, -1).map((node, index) => ({
    id: createWorkflowEdgeId(node.id, pathNodes[index + 1].id),
    source: node.id,
    target: pathNodes[index + 1].id,
  }));

  return graph;
};

/** The nodes in the order in which the designer lists and numbers them. */
export const getOrderedWorkflowNodes = (graph) => {
  try {
    return getLinearWorkflowPath(graph);
  } catch {
    return graph.nodes;
  }
};

/** With `t`, the errors are written for the person who edits the flow and name a node by its number and label. */
export const validateWorkflowGraph = (graph, t) => {
  const normalized = normalizeWorkflowGraph(graph);
  const errors = [];
  // The numbers of the steps with an error, as the editor shows them.
  const steps = new Set();
  const ordered = getOrderedWorkflowNodes(normalized);
  const numbered = [...new Set([...ordered, ...normalized.nodes].map(node => node.id))];
  const nodeName = (node) => `${numbered.indexOf(node.id) + 1}. ${node.data?.label || getWorkflowNodeLabel(node.type, t)}`;
  const fail = (text, key, node) => {
    const known = typeof node === 'string' ? normalized.nodes.find(({ id }) => id === node) : node;
    if (known) steps.add(numbered.indexOf(known.id) + 1);
    errors.push(t ? t(key, { node: known ? nodeName(known) : String(node) }) : text);
  };
  const nodeIds = new Set();

  normalized.nodes.forEach(node => {
    if (nodeIds.has(node.id)) {
      fail(`Duplicate node id: ${node.id}`, 'graphDuplicateNode', node);
    }
    nodeIds.add(node.id);
  });

  const startNodes = normalized.nodes.filter(node => node.type === WORKFLOW_NODE_TYPES.START);
  const endNodes = normalized.nodes.filter(node => node.type === WORKFLOW_NODE_TYPES.END);
  if (startNodes.length !== 1) fail('Workflow must have exactly one Start node', 'graphOneStart');
  if (endNodes.length !== 1) fail('Workflow must have exactly one End node', 'graphOneEnd');

  normalized.edges.forEach(edge => {
    if (!nodeIds.has(edge.source)) fail(`Edge source missing: ${edge.source}`, 'graphEdgeSource', edge.source);
    if (!nodeIds.has(edge.target)) fail(`Edge target missing: ${edge.target}`, 'graphEdgeTarget', edge.target);
  });

  const outgoing = normalized.edges.reduce((acc, edge) => {
    acc[edge.source] = acc[edge.source] || [];
    acc[edge.source].push(edge.target);
    return acc;
  }, {});

  Object.entries(outgoing).forEach(([source, targets]) => {
    if (targets.length > 1) {
      fail(`Node ${source} has multiple outgoing edges. Branching is not supported yet.`, 'graphBranch', source);
    }
  });

  let path = [];
  try {
    path = getLinearWorkflowPath(normalized);
  } catch (err) {
    fail(err.message, 'graphBroken');
  }

  const executableNodes = path.filter(node => (
    node.type !== WORKFLOW_NODE_TYPES.START && node.type !== WORKFLOW_NODE_TYPES.END
  ));
  if (errors.length === 0 && executableNodes.length === 0) {
    fail('Workflow must contain at least one executable node', 'graphNoStep');
  }

  const pathIds = new Set(path.map(node => node.id));
  normalized.nodes.forEach(node => {
    if (node.type !== WORKFLOW_NODE_TYPES.START && node.type !== WORKFLOW_NODE_TYPES.END && !pathIds.has(node.id)) {
      fail(`Node ${node.id} is not connected to the execution path`, 'graphNotConnected', node);
    }
  });

  normalized.nodes.forEach(node => {
    const data = node.data || {};
    switch (node.type) {
      case WORKFLOW_NODE_TYPES.WEBHOOK:
        if (!String(data.actionId || '').trim()) {
          fail(`Integration node ${node.id} requires an action`, 'graphNeedsAction', node);
        }
        break;
      case WORKFLOW_NODE_TYPES.MESSAGE:
        if (!String(data.messageTemplateId || '').trim() && !String(data.customMessage || '').trim()) {
          fail(`Message node ${node.id} requires a template or custom message`, 'graphNeedsMessage', node);
        }
        break;
      case WORKFLOW_NODE_TYPES.DELAY: {
        const duration = Number(data.duration);
        if (!Number.isFinite(duration) || duration <= 0) {
          fail(`Delay node ${node.id} requires a positive duration`, 'graphNeedsDuration', node);
        }
        break;
      }
      case WORKFLOW_NODE_TYPES.CONFIRM:
        if (!String(data.title || data.message || data.label || '').trim()) {
          fail(`Confirm node ${node.id} requires a title or message`, 'graphNeedsTitle', node);
        }
        break;
      case WORKFLOW_NODE_TYPES.WORKFLOW:
        if (!String(data.workflowId || '').trim()) {
          fail(`Workflow node ${node.id} requires a linked workflow`, 'graphNeedsFlow', node);
        }
        break;
      default:
        if (node.type !== WORKFLOW_NODE_TYPES.START && node.type !== WORKFLOW_NODE_TYPES.END) {
          fail(`Unsupported workflow node type: ${node.type}`, 'graphUnsupported', node);
        }
    }
  });

  return {
    valid: errors.length === 0,
    errors,
    steps: [...steps].sort((a, b) => a - b),
  };
};

export const getLinearWorkflowPath = (graph) => {
  const normalized = normalizeWorkflowGraph(graph);
  const startNode = normalized.nodes.find(node => node.type === WORKFLOW_NODE_TYPES.START);
  const endNode = normalized.nodes.find(node => node.type === WORKFLOW_NODE_TYPES.END);
  if (!startNode) throw new Error('Start node is missing');
  if (!endNode) throw new Error('End node is missing');

  const nodeMap = new Map(normalized.nodes.map(node => [node.id, node]));
  const outgoing = new Map();
  normalized.edges.forEach(edge => {
    const targets = outgoing.get(edge.source) || [];
    targets.push(edge.target);
    outgoing.set(edge.source, targets);
  });

  const path = [];
  const visited = new Set();
  let current = startNode;

  while (current) {
    if (visited.has(current.id)) {
      throw new Error(`Workflow graph contains a cycle at ${current.id}`);
    }
    visited.add(current.id);
    path.push(current);

    if (current.id === endNode.id) {
      break;
    }

    const nextIds = outgoing.get(current.id) || [];
    if (nextIds.length === 0) {
      throw new Error(`Node ${current.id} does not connect to End`);
    }
    if (nextIds.length > 1) {
      throw new Error(`Node ${current.id} has multiple outgoing edges`);
    }

    current = nodeMap.get(nextIds[0]);
    if (!current) {
      throw new Error(`Next node ${nextIds[0]} is missing`);
    }
  }

  if (path[path.length - 1]?.id !== endNode.id) {
    throw new Error('Workflow path does not reach End');
  }

  return path;
};

export const getExecutableWorkflowNodes = (graph) => (
  getLinearWorkflowPath(graph).filter(node => (
    node.type !== WORKFLOW_NODE_TYPES.START && node.type !== WORKFLOW_NODE_TYPES.END
  ))
);

export const getTerminalLinkedWorkflowId = (graph) => {
  const path = getLinearWorkflowPath(graph);
  const endIndex = path.findIndex(node => node.type === WORKFLOW_NODE_TYPES.END);
  const previousNode = endIndex > 0 ? path[endIndex - 1] : null;
  return previousNode?.type === WORKFLOW_NODE_TYPES.WORKFLOW
    ? (previousNode.data?.workflowId || '')
    : '';
};

export const insertNodeBeforeEnd = (graph, node) => {
  const normalized = normalizeWorkflowGraph(graph);
  const endIncoming = normalized.edges.find(edge => edge.target === END_NODE_ID);
  const source = endIncoming?.source || START_NODE_ID;

  return {
    ...normalized,
    nodes: [...normalized.nodes, node],
    edges: [
      ...normalized.edges.filter(edge => edge.id !== endIncoming?.id),
      { id: createWorkflowEdgeId(source, node.id), source, target: node.id },
      { id: createWorkflowEdgeId(node.id, END_NODE_ID), source: node.id, target: END_NODE_ID },
    ],
  };
};
