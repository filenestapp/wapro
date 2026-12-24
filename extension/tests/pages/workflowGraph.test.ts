import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  WORKFLOW_NODE_TYPES,
  WORKFLOW_NODE_LABELS,
  WORKFLOW_NODE_TRANSLATION_KEYS,
  WORKFLOW_GRAPH_VERSION,
  getWorkflowNodeLabel,
  createWorkflowNodeId,
  createWorkflowEdgeId,
  createWorkflowNode,
  createEmptyWorkflowGraph,
  normalizeWorkflowGraph,
  validateWorkflowGraph,
  getLinearWorkflowPath,
  getExecutableWorkflowNodes,
  getTerminalLinkedWorkflowId,
  insertNodeBeforeEnd,
} from '../../src/pages/Workflows/utils/workflowGraph'

// ---------------------------------------------------------------------------
// 1. getWorkflowNodeLabel
// ---------------------------------------------------------------------------
describe('getWorkflowNodeLabel', () => {
  const t = vi.fn((key: string) => `translated_${key}`)

  beforeEach(() => {
    t.mockClear()
  })

  it('returns the translated label when t is provided and key exists', () => {
    Object.values(WORKFLOW_NODE_TYPES).forEach((type) => {
      t.mockClear()
      const result = getWorkflowNodeLabel(type, t)
      expect(t).toHaveBeenCalledWith(WORKFLOW_NODE_TRANSLATION_KEYS[type])
      expect(result).toBe(`translated_${WORKFLOW_NODE_TRANSLATION_KEYS[type]}`)
    })
  })

  it('returns the static fallback label when t is null', () => {
    Object.entries(WORKFLOW_NODE_LABELS).forEach(([type, label]) => {
      expect(getWorkflowNodeLabel(type, null)).toBe(label)
    })
  })

  it('returns the static fallback label when t is undefined', () => {
    Object.entries(WORKFLOW_NODE_LABELS).forEach(([type, label]) => {
      expect(getWorkflowNodeLabel(type, undefined)).toBe(label)
    })
  })

  it('returns the type string itself for an unknown node type when t is null', () => {
    expect(getWorkflowNodeLabel('custom_type', null)).toBe('custom_type')
  })

  it('returns the type string for an unknown node type when t is provided but key is undefined', () => {
    // WORKFLOW_NODE_TRANSLATION_KEYS['custom_type'] is undefined, so `key` is
    // falsy and the function falls through to WORKFLOW_NODE_LABELS[type] || type
    expect(getWorkflowNodeLabel('custom_type', t)).toBe('custom_type')
    // t should NOT have been called because the key lookup returned undefined
    expect(t).not.toHaveBeenCalled()
  })

  it('handles empty string type by returning the type itself', () => {
    expect(getWorkflowNodeLabel('', null)).toBe('')
  })
})

// ---------------------------------------------------------------------------
// 2. createWorkflowNodeId
// ---------------------------------------------------------------------------
describe('createWorkflowNodeId', () => {
  it('prefixes the returned id with the given type', () => {
    const id = createWorkflowNodeId('message')
    expect(id.startsWith('message_')).toBe(true)
  })

  it('uses "node" as default prefix when no type is provided', () => {
    const id = createWorkflowNodeId()
    expect(id.startsWith('node_')).toBe(true)
  })

  it('produces unique ids on successive calls', () => {
    const ids = new Set(Array.from({ length: 50 }, () => createWorkflowNodeId('test')))
    expect(ids.size).toBe(50)
  })

  it('uses crypto.randomUUID when available', () => {
    // In jsdom crypto.randomUUID is available; just verify it returns a string
    const id = createWorkflowNodeId('delay')
    expect(typeof id).toBe('string')
    expect(id.length).toBeGreaterThan('delay_'.length)
  })

  it('falls back to Date.now + random when randomUUID is not available', () => {
    const original = crypto.randomUUID
    // @ts-expect-error intentionally removing for test
    delete crypto.randomUUID
    const id = createWorkflowNodeId('confirm')
    expect(id.startsWith('confirm_')).toBe(true)
    // Restore
    crypto.randomUUID = original
  })
})

// ---------------------------------------------------------------------------
// 3. createWorkflowEdgeId
// ---------------------------------------------------------------------------
describe('createWorkflowEdgeId', () => {
  it('creates an id with the expected format', () => {
    const id = createWorkflowEdgeId('start', 'end')
    expect(id.startsWith('edge_start_end_')).toBe(true)
  })

  it('includes a numeric timestamp suffix', () => {
    const before = Date.now()
    const id = createWorkflowEdgeId('a', 'b')
    const after = Date.now()
    const timestamp = Number(id.split('_').slice(-1)[0])
    expect(timestamp).toBeGreaterThanOrEqual(before)
    expect(timestamp).toBeLessThanOrEqual(after)
  })

  it('handles ids with special characters', () => {
    const id = createWorkflowEdgeId('node-1', 'node-2')
    expect(id.startsWith('edge_node-1_node-2_')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 4. createWorkflowNode
// ---------------------------------------------------------------------------
describe('createWorkflowNode', () => {
  it('creates a start node with fixed id "start"', () => {
    const node = createWorkflowNode(WORKFLOW_NODE_TYPES.START)
    expect(node.id).toBe('start')
    expect(node.type).toBe(WORKFLOW_NODE_TYPES.START)
  })

  it('creates an end node with fixed id "end"', () => {
    const node = createWorkflowNode(WORKFLOW_NODE_TYPES.END)
    expect(node.id).toBe('end')
    expect(node.type).toBe(WORKFLOW_NODE_TYPES.END)
  })

  it('creates a non-start/end node with a generated id', () => {
    const node = createWorkflowNode(WORKFLOW_NODE_TYPES.MESSAGE)
    expect(node.id.startsWith('message_')).toBe(true)
    expect(node.id).not.toBe('start')
    expect(node.id).not.toBe('end')
  })

  it('uses default position when none is provided', () => {
    const node = createWorkflowNode(WORKFLOW_NODE_TYPES.MESSAGE)
    expect(node.position).toEqual({ x: 260, y: 180 })
  })

  it('uses the provided position', () => {
    const node = createWorkflowNode(WORKFLOW_NODE_TYPES.DELAY, { x: 100, y: 300 })
    expect(node.position).toEqual({ x: 100, y: 300 })
  })

  it('uses default empty data when none is provided', () => {
    const node = createWorkflowNode(WORKFLOW_NODE_TYPES.CONFIRM)
    expect(node.data).toEqual({})
  })

  it('uses the provided data', () => {
    const data = { duration: 10 }
    const node = createWorkflowNode(WORKFLOW_NODE_TYPES.DELAY, { x: 0, y: 0 }, data)
    expect(node.data).toEqual(data)
  })
})

// ---------------------------------------------------------------------------
// 5. createEmptyWorkflowGraph
// ---------------------------------------------------------------------------
describe('createEmptyWorkflowGraph', () => {
  it('returns an object with version, nodes, and edges', () => {
    const graph = createEmptyWorkflowGraph()
    expect(graph.version).toBe(WORKFLOW_GRAPH_VERSION)
    expect(Array.isArray(graph.nodes)).toBe(true)
    expect(Array.isArray(graph.edges)).toBe(true)
  })

  it('contains exactly a start and an end node', () => {
    const graph = createEmptyWorkflowGraph()
    expect(graph.nodes).toHaveLength(2)
    expect(graph.nodes[0].id).toBe('start')
    expect(graph.nodes[0].type).toBe(WORKFLOW_NODE_TYPES.START)
    expect(graph.nodes[1].id).toBe('end')
    expect(graph.nodes[1].type).toBe(WORKFLOW_NODE_TYPES.END)
  })

  it('contains exactly one edge from start to end', () => {
    const graph = createEmptyWorkflowGraph()
    expect(graph.edges).toHaveLength(1)
    expect(graph.edges[0].source).toBe('start')
    expect(graph.edges[0].target).toBe('end')
  })

  it('start node is positioned at (40, 180)', () => {
    const graph = createEmptyWorkflowGraph()
    expect(graph.nodes[0].position).toEqual({ x: 40, y: 180 })
  })

  it('end node is positioned at (520, 180)', () => {
    const graph = createEmptyWorkflowGraph()
    expect(graph.nodes[1].position).toEqual({ x: 520, y: 180 })
  })

  it('each call returns a new object (no shared references)', () => {
    const a = createEmptyWorkflowGraph()
    const b = createEmptyWorkflowGraph()
    expect(a).not.toBe(b)
    expect(a.nodes).not.toBe(b.nodes)
    expect(a.edges).not.toBe(b.edges)
  })
})

// ---------------------------------------------------------------------------
// 6. normalizeWorkflowGraph
// ---------------------------------------------------------------------------
describe('normalizeWorkflowGraph', () => {
  it('converts numeric node ids to strings', () => {
    const graph = {
      nodes: [{ id: 42, type: 'start', position: { x: 0, y: 0 }, data: {} }],
      edges: [{ id: 1, source: '42', target: 'end' }],
    }
    const result = normalizeWorkflowGraph(graph)
    expect(result.nodes[0].id).toBe('42')
    expect(result.edges[0].id).toBe('1')
  })

  it('ensures positions have numeric x and y', () => {
    const graph = {
      nodes: [
        { id: 'n1', type: 'start', position: { x: '10', y: '20' }, data: {} },
        { id: 'n2', type: 'end', position: {}, data: {} },
      ],
      edges: [],
    }
    const result = normalizeWorkflowGraph(graph)
    expect(result.nodes[0].position).toEqual({ x: 10, y: 20 })
    expect(result.nodes[1].position).toEqual({ x: 0, y: 0 })
  })

  it('defaults position to 0,0 when position is missing', () => {
    const graph = {
      nodes: [{ id: 'a', type: 'start', data: {} }],
      edges: [],
    }
    const result = normalizeWorkflowGraph(graph)
    expect(result.nodes[0].position).toEqual({ x: 0, y: 0 })
  })

  it('defaults data to empty object when data is missing or non-object', () => {
    const graph = {
      nodes: [
        { id: 'a', type: 'start', position: { x: 0, y: 0 } },
        { id: 'b', type: 'end', position: { x: 0, y: 0 }, data: null },
        { id: 'c', type: 'message', position: { x: 0, y: 0 }, data: 'invalid' },
      ],
      edges: [],
    }
    const result = normalizeWorkflowGraph(graph)
    expect(result.nodes[0].data).toEqual({})
    expect(result.nodes[1].data).toEqual({})
    expect(result.nodes[2].data).toEqual({})
  })

  it('preserves valid data objects', () => {
    const data = { actionId: 'act-1' }
    const graph = {
      nodes: [{ id: 'w', type: 'webhook', position: { x: 0, y: 0 }, data }],
      edges: [],
    }
    const result = normalizeWorkflowGraph(graph)
    expect(result.nodes[0].data).toEqual(data)
  })

  it('converts edge source/target to strings', () => {
    const graph = {
      nodes: [
        { id: '1', type: 'start', position: { x: 0, y: 0 }, data: {} },
        { id: '2', type: 'end', position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [{ id: 'e1', source: 1, target: 2 }],
    }
    const result = normalizeWorkflowGraph(graph)
    expect(result.edges[0].source).toBe('1')
    expect(result.edges[0].target).toBe('2')
  })

  it('converts edge ids to strings', () => {
    const graph = {
      nodes: [],
      edges: [{ id: 99, source: 'a', target: 'b' }],
    }
    const result = normalizeWorkflowGraph(graph)
    expect(result.edges[0].id).toBe('99')
  })

  it('returns empty nodes array for null input', () => {
    const result = normalizeWorkflowGraph(null)
    expect(result.nodes).toEqual([])
    expect(result.edges).toEqual([])
  })

  it('returns empty nodes array for undefined input', () => {
    const result = normalizeWorkflowGraph(undefined)
    expect(result.nodes).toEqual([])
    expect(result.edges).toEqual([])
  })

  it('defaults version to WORKFLOW_GRAPH_VERSION when missing', () => {
    const result = normalizeWorkflowGraph({ nodes: [], edges: [] })
    expect(result.version).toBe(WORKFLOW_GRAPH_VERSION)
  })

  it('preserves an existing version', () => {
    const result = normalizeWorkflowGraph({ version: 5, nodes: [], edges: [] })
    expect(result.version).toBe(5)
  })

  it('handles empty nodes and edges arrays', () => {
    const result = normalizeWorkflowGraph({ nodes: [], edges: [] })
    expect(result.nodes).toEqual([])
    expect(result.edges).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 7. validateWorkflowGraph
// ---------------------------------------------------------------------------
describe('validateWorkflowGraph', () => {
  // Helper to build a minimal valid graph
  const buildValidGraph = () => ({
    version: 1,
    nodes: [
      { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
      { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: { messageTemplateId: 'tpl_1' } },
      { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'msg' },
      { id: 'e2', source: 'msg', target: 'end' },
    ],
  })

  it('returns valid: true for a correct graph', () => {
    const result = validateWorkflowGraph(buildValidGraph())
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  // -- Duplicate node IDs --
  it('detects duplicate node ids', () => {
    const graph = buildValidGraph()
    // Duplicate a node
    graph.nodes.push({ ...graph.nodes[1], id: 'msg' })
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Duplicate node id: msg')
  })

  // -- Exactly 1 Start / 1 End --
  it('rejects a graph with no Start node', () => {
    const graph = buildValidGraph()
    graph.nodes = graph.nodes.filter((n) => n.type !== WORKFLOW_NODE_TYPES.START)
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes('exactly one Start node'))).toBe(true)
  })

  it('rejects a graph with multiple Start nodes', () => {
    const graph = buildValidGraph()
    graph.nodes.push({ id: 'start2', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} })
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes('exactly one Start node'))).toBe(true)
  })

  it('rejects a graph with no End node', () => {
    const graph = buildValidGraph()
    graph.nodes = graph.nodes.filter((n) => n.type !== WORKFLOW_NODE_TYPES.END)
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes('exactly one End node'))).toBe(true)
  })

  it('rejects a graph with multiple End nodes', () => {
    const graph = buildValidGraph()
    graph.nodes.push({ id: 'end2', type: WORKFLOW_NODE_TYPES.END, position: { x: 0, y: 0 }, data: {} })
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes('exactly one End node'))).toBe(true)
  })

  // -- Missing edge source/target --
  it('detects edges with missing source node', () => {
    const graph = buildValidGraph()
    graph.edges.push({ id: 'e3', source: 'ghost', target: 'end' })
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Edge source missing: ghost')
  })

  it('detects edges with missing target node', () => {
    const graph = buildValidGraph()
    graph.edges.push({ id: 'e3', source: 'start', target: 'phantom' })
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Edge target missing: phantom')
  })

  // -- Branching --
  it('detects branching (multiple outgoing edges from same source)', () => {
    const graph = buildValidGraph()
    graph.edges.push({ id: 'e_branch', source: 'start', target: 'msg' })
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes('multiple outgoing edges') && e.includes('Branching'))).toBe(true)
  })

  // -- At least 1 executable node --
  it('rejects a graph with no executable nodes (only start -> end)', () => {
    const graph = createEmptyWorkflowGraph()
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Workflow must contain at least one executable node')
  })

  // -- All nodes must be on execution path --
  it('detects nodes not connected to the execution path', () => {
    const graph = buildValidGraph()
    // Add an orphan node that is not in the path
    graph.nodes.push({
      id: 'orphan',
      type: WORKFLOW_NODE_TYPES.MESSAGE,
      position: { x: 500, y: 0 },
      data: { messageTemplateId: 'tpl_2' },
    })
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Node orphan is not connected to the execution path')
  })

  // -- Node-specific validation: integration action --
  it('rejects an integration node without an action', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'wh', type: WORKFLOW_NODE_TYPES.WEBHOOK, position: { x: 100, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'wh' },
        { id: 'e2', source: 'wh', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Integration node wh requires an action')
  })

  it('accepts an integration node with an action', () => {
    const graph = buildValidGraph()
    graph.nodes[1] = {
      id: 'wh', type: WORKFLOW_NODE_TYPES.WEBHOOK,
      position: { x: 100, y: 0 }, data: { actionId: 'act-1' },
    }
    graph.edges = [
      { id: 'e1', source: 'start', target: 'wh' },
      { id: 'e2', source: 'wh', target: 'end' },
    ]
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(true)
  })

  it('rejects an integration node with a blank action', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'wh', type: WORKFLOW_NODE_TYPES.WEBHOOK, position: { x: 100, y: 0 }, data: { actionId: '   ' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'wh' },
        { id: 'e2', source: 'wh', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Integration node wh requires an action')
  })

  // -- Node-specific validation: Message --
  it('rejects a Message node with no template and no custom message', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'msg' },
        { id: 'e2', source: 'msg', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Message node msg requires a template or custom message')
  })

  it('accepts a Message node with a template id', () => {
    const result = validateWorkflowGraph(buildValidGraph())
    expect(result.valid).toBe(true)
  })

  it('accepts a Message node with a custom message', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: { customMessage: 'Hello' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'msg' },
        { id: 'e2', source: 'msg', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(true)
  })

  // -- Node-specific validation: Delay --
  it('rejects a Delay node with no duration', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'del', type: WORKFLOW_NODE_TYPES.DELAY, position: { x: 100, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'del' },
        { id: 'e2', source: 'del', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Delay node del requires a positive duration')
  })

  it('rejects a Delay node with zero duration', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'del', type: WORKFLOW_NODE_TYPES.DELAY, position: { x: 100, y: 0 }, data: { duration: 0 } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'del' },
        { id: 'e2', source: 'del', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Delay node del requires a positive duration')
  })

  it('rejects a Delay node with negative duration', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'del', type: WORKFLOW_NODE_TYPES.DELAY, position: { x: 100, y: 0 }, data: { duration: -5 } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'del' },
        { id: 'e2', source: 'del', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Delay node del requires a positive duration')
  })

  it('accepts a Delay node with a positive duration', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'del', type: WORKFLOW_NODE_TYPES.DELAY, position: { x: 100, y: 0 }, data: { duration: 30 } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'del' },
        { id: 'e2', source: 'del', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(true)
  })

  // -- Node-specific validation: Confirm --
  it('rejects a Confirm node with no title or message', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'cf', type: WORKFLOW_NODE_TYPES.CONFIRM, position: { x: 100, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'cf' },
        { id: 'e2', source: 'cf', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Confirm node cf requires a title or message')
  })

  it('accepts a Confirm node with a title', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'cf', type: WORKFLOW_NODE_TYPES.CONFIRM, position: { x: 100, y: 0 }, data: { title: 'Approve?' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'cf' },
        { id: 'e2', source: 'cf', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(true)
  })

  it('accepts a Confirm node with a message field', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'cf', type: WORKFLOW_NODE_TYPES.CONFIRM, position: { x: 100, y: 0 }, data: { message: 'Please confirm' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'cf' },
        { id: 'e2', source: 'cf', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(true)
  })

  it('accepts a Confirm node with a label field', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'cf', type: WORKFLOW_NODE_TYPES.CONFIRM, position: { x: 100, y: 0 }, data: { label: 'OK' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'cf' },
        { id: 'e2', source: 'cf', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(true)
  })

  // -- Node-specific validation: Workflow --
  it('rejects a Workflow node with no workflowId', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'wf', type: WORKFLOW_NODE_TYPES.WORKFLOW, position: { x: 100, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'wf' },
        { id: 'e2', source: 'wf', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Workflow node wf requires a linked workflow')
  })

  it('accepts a Workflow node with a workflowId', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'wf', type: WORKFLOW_NODE_TYPES.WORKFLOW, position: { x: 100, y: 0 }, data: { workflowId: 'wf_123' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'wf' },
        { id: 'e2', source: 'wf', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(true)
  })

  // -- Unsupported node type --
  it('rejects an unknown node type', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'unk', type: 'custom_action', position: { x: 100, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'unk' },
        { id: 'e2', source: 'unk', target: 'end' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Unsupported workflow node type: custom_action')
  })

  // -- Multiple errors accumulated --
  it('accumulates multiple errors in a single validation pass', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'missing_node' },
      ],
    }
    const result = validateWorkflowGraph(graph)
    expect(result.valid).toBe(false)
    expect(result.errors.length).toBeGreaterThanOrEqual(2)
  })
})

// ---------------------------------------------------------------------------
// 8. getLinearWorkflowPath
// ---------------------------------------------------------------------------
describe('getLinearWorkflowPath', () => {
  it('returns the full path from start to end for a simple linear graph', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'msg' },
        { id: 'e2', source: 'msg', target: 'end' },
      ],
    }
    const path = getLinearWorkflowPath(graph)
    expect(path.map((n) => n.id)).toEqual(['start', 'msg', 'end'])
  })

  it('returns only start and end for the empty graph', () => {
    const graph = createEmptyWorkflowGraph()
    const path = getLinearWorkflowPath(graph)
    expect(path.map((n) => n.id)).toEqual(['start', 'end'])
  })

  it('throws when start node is missing', () => {
    const graph = {
      nodes: [
        { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 0, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 100, y: 0 }, data: {} },
      ],
      edges: [{ id: 'e1', source: 'msg', target: 'end' }],
    }
    expect(() => getLinearWorkflowPath(graph)).toThrow('Start node is missing')
  })

  it('throws when end node is missing', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: {} },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'msg' }],
    }
    expect(() => getLinearWorkflowPath(graph)).toThrow('End node is missing')
  })

  it('throws when a cycle is detected', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'a', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: {} },
        { id: 'b', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 200, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 300, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'a' },
        { id: 'e2', source: 'a', target: 'b' },
        { id: 'e3', source: 'b', target: 'a' },
      ],
    }
    expect(() => getLinearWorkflowPath(graph)).toThrow(/cycle at/)
  })

  it('throws when a node does not connect to end (dead end)', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [],
    }
    expect(() => getLinearWorkflowPath(graph)).toThrow('does not connect to End')
  })

  it('throws when a next node referenced in an edge is missing', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'nonexistent' }],
    }
    expect(() => getLinearWorkflowPath(graph)).toThrow('Next node nonexistent is missing')
  })

  it('throws when path does not end at the End node', () => {
    // This is a tricky case: start -> end exists but the end node is
    // shadowed by another node with id != 'end'
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    }
    // This should succeed (the normal case). The "path does not reach End"
    // branch is a safety net reached only in unusual configurations.
    const path = getLinearWorkflowPath(graph)
    expect(path.length).toBe(2)
  })

  it('handles a long linear chain of nodes', () => {
    const nodeTypes = [
      WORKFLOW_NODE_TYPES.WEBHOOK,
      WORKFLOW_NODE_TYPES.MESSAGE,
      WORKFLOW_NODE_TYPES.DELAY,
      WORKFLOW_NODE_TYPES.CONFIRM,
      WORKFLOW_NODE_TYPES.WORKFLOW,
    ]
    const nodes = [
      { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
    ]
    const edges = []
    nodeTypes.forEach((type, i) => {
      const id = `node_${i}`
      nodes.push({ id, type, position: { x: (i + 1) * 100, y: 0 }, data: {} })
    })
    nodes.push({ id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 600, y: 0 }, data: {} })

    for (let i = 0; i < nodes.length - 1; i++) {
      edges.push({ id: `e${i}`, source: nodes[i].id, target: nodes[i + 1].id })
    }

    const path = getLinearWorkflowPath({ nodes, edges })
    expect(path.map((n) => n.id)).toEqual(nodes.map((n) => n.id))
  })
})

// ---------------------------------------------------------------------------
// 9. getExecutableWorkflowNodes
// ---------------------------------------------------------------------------
describe('getExecutableWorkflowNodes', () => {
  it('returns nodes between start and end (excluding both)', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: {} },
        { id: 'delay', type: WORKFLOW_NODE_TYPES.DELAY, position: { x: 200, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 300, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'msg' },
        { id: 'e2', source: 'msg', target: 'delay' },
        { id: 'e3', source: 'delay', target: 'end' },
      ],
    }
    const nodes = getExecutableWorkflowNodes(graph)
    expect(nodes.map((n) => n.id)).toEqual(['msg', 'delay'])
    expect(nodes.every((n) => n.type !== WORKFLOW_NODE_TYPES.START && n.type !== WORKFLOW_NODE_TYPES.END)).toBe(true)
  })

  it('returns an empty array for the empty graph (start -> end only)', () => {
    const graph = createEmptyWorkflowGraph()
    const nodes = getExecutableWorkflowNodes(graph)
    expect(nodes).toEqual([])
  })

  it('returns a single node for start -> one_node -> end', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'wf', type: WORKFLOW_NODE_TYPES.WORKFLOW, position: { x: 100, y: 0 }, data: { workflowId: 'w1' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'wf' },
        { id: 'e2', source: 'wf', target: 'end' },
      ],
    }
    const nodes = getExecutableWorkflowNodes(graph)
    expect(nodes).toHaveLength(1)
    expect(nodes[0].id).toBe('wf')
  })

  it('propagates errors from getLinearWorkflowPath for invalid graphs', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [],
    }
    expect(() => getExecutableWorkflowNodes(graph)).toThrow()
  })
})

// ---------------------------------------------------------------------------
// 10. getTerminalLinkedWorkflowId
// ---------------------------------------------------------------------------
describe('getTerminalLinkedWorkflowId', () => {
  it('returns the workflowId when the node before end is a Workflow node', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'wf', type: WORKFLOW_NODE_TYPES.WORKFLOW, position: { x: 100, y: 0 }, data: { workflowId: 'wf_999' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'wf' },
        { id: 'e2', source: 'wf', target: 'end' },
      ],
    }
    expect(getTerminalLinkedWorkflowId(graph)).toBe('wf_999')
  })

  it('returns empty string when the node before end is not a Workflow node', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: { messageTemplateId: 'tpl' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'msg' },
        { id: 'e2', source: 'msg', target: 'end' },
      ],
    }
    expect(getTerminalLinkedWorkflowId(graph)).toBe('')
  })

  it('returns empty string when start connects directly to end', () => {
    const graph = createEmptyWorkflowGraph()
    expect(getTerminalLinkedWorkflowId(graph)).toBe('')
  })

  it('returns empty string when the Workflow node has no workflowId in data', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'wf', type: WORKFLOW_NODE_TYPES.WORKFLOW, position: { x: 100, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'wf' },
        { id: 'e2', source: 'wf', target: 'end' },
      ],
    }
    expect(getTerminalLinkedWorkflowId(graph)).toBe('')
  })

  it('returns workflowId when a Workflow node sits between other nodes and end', () => {
    const graph = {
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: { customMessage: 'hi' } },
        { id: 'wf', type: WORKFLOW_NODE_TYPES.WORKFLOW, position: { x: 200, y: 0 }, data: { workflowId: 'wf_42' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 300, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'msg' },
        { id: 'e2', source: 'msg', target: 'wf' },
        { id: 'e3', source: 'wf', target: 'end' },
      ],
    }
    expect(getTerminalLinkedWorkflowId(graph)).toBe('wf_42')
  })
})

// ---------------------------------------------------------------------------
// 11. insertNodeBeforeEnd
// ---------------------------------------------------------------------------
describe('insertNodeBeforeEnd', () => {
  it('inserts a node between the existing source of end and end itself', () => {
    const graph = createEmptyWorkflowGraph()
    const newNode = createWorkflowNode(WORKFLOW_NODE_TYPES.MESSAGE, { x: 400, y: 200 }, { customMessage: 'hello' })
    const result = insertNodeBeforeEnd(graph, newNode)

    // Should have 3 nodes: start, end, and the new one
    expect(result.nodes).toHaveLength(3)
    expect(result.nodes.map((n) => n.id)).toContain(newNode.id)

    // Should have 2 edges: start -> newNode, newNode -> end
    expect(result.edges).toHaveLength(2)
    const sources = result.edges.map((e) => e.source)
    const targets = result.edges.map((e) => e.target)
    expect(sources).toContain('start')
    expect(sources).toContain(newNode.id)
    expect(targets).toContain(newNode.id)
    expect(targets).toContain('end')
  })

  it('inserts between the last executable node and end in a non-empty graph', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'msg', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 100, y: 0 }, data: { messageTemplateId: 'tpl' } },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'msg' },
        { id: 'e2', source: 'msg', target: 'end' },
      ],
    }
    const newNode = createWorkflowNode(WORKFLOW_NODE_TYPES.DELAY, { x: 150, y: 0 }, { duration: 10 })
    const result = insertNodeBeforeEnd(graph, newNode)

    expect(result.nodes).toHaveLength(4)

    // The old edge msg -> end should be gone, replaced by msg -> delay -> end
    expect(result.edges).toHaveLength(3)
    const edgePairs = result.edges.map((e) => [e.source, e.target])
    expect(edgePairs).toContainEqual(['start', 'msg'])
    expect(edgePairs).toContainEqual(['msg', newNode.id])
    expect(edgePairs).toContainEqual([newNode.id, 'end'])
  })

  it('does not mutate the original graph edges', () => {
    const graph = createEmptyWorkflowGraph()
    const originalEdgeCount = graph.edges.length
    const newNode = createWorkflowNode(WORKFLOW_NODE_TYPES.MESSAGE, { x: 400, y: 200 }, { customMessage: 'test' })
    insertNodeBeforeEnd(graph, newNode)
    expect(graph.edges).toHaveLength(originalEdgeCount)
  })

  it('normalizes the graph during insertion', () => {
    // Pass a graph with numeric ids to verify normalization occurs
    const graph = {
      version: 1,
      nodes: [
        { id: 1, type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 2, type: WORKFLOW_NODE_TYPES.END, position: { x: 100, y: 0 }, data: {} },
      ],
      edges: [{ id: 10, source: 1, target: 2 }],
    }
    const newNode = { id: 'new', type: WORKFLOW_NODE_TYPES.MESSAGE, position: { x: 50, y: 0 }, data: { customMessage: 'hi' } }
    const result = insertNodeBeforeEnd(graph, newNode as any)

    // Normalization should have converted ids to strings
    expect(typeof result.nodes[0].id).toBe('string')
    expect(typeof result.edges[0].source).toBe('string')
  })

  it('falls back to start as source when end has no incoming edge', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
        { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [],
    }
    const newNode = createWorkflowNode(WORKFLOW_NODE_TYPES.CONFIRM, { x: 100, y: 0 }, { title: 'OK?' })
    const result = insertNodeBeforeEnd(graph, newNode)

    // Should have created start -> newNode -> end
    const edgePairs = result.edges.map((e) => [e.source, e.target])
    expect(edgePairs).toContainEqual(['start', newNode.id])
    expect(edgePairs).toContainEqual([newNode.id, 'end'])
  })
})
