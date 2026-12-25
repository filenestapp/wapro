import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Clock, GitBranch, Globe, MessageSquare, MousePointer2, Play, Square, Trash2 } from 'lucide-react';
import {
  createWorkflowEdgeId,
  createWorkflowNode,
  getWorkflowNodeLabel,
  insertNodeBeforeEnd,
  WORKFLOW_NODE_TYPES,
} from '../../utils/workflowGraph';

const NODE_WIDTH = 176;
const NODE_HEIGHT = 74;

const nodeIcons = {
  [WORKFLOW_NODE_TYPES.START]: Play,
  [WORKFLOW_NODE_TYPES.WEBHOOK]: Globe,
  [WORKFLOW_NODE_TYPES.MESSAGE]: MessageSquare,
  [WORKFLOW_NODE_TYPES.DELAY]: Clock,
  [WORKFLOW_NODE_TYPES.CONFIRM]: CheckCircle2,
  [WORKFLOW_NODE_TYPES.WORKFLOW]: GitBranch,
  [WORKFLOW_NODE_TYPES.END]: Square,
};

const getNodeCenter = (node) => ({
  x: (node.position?.x || 0) + NODE_WIDTH / 2,
  y: (node.position?.y || 0) + NODE_HEIGHT / 2,
});

const getEdgePath = (source, target) => {
  const sourcePoint = {
    x: (source.position?.x || 0) + NODE_WIDTH,
    y: (source.position?.y || 0) + NODE_HEIGHT / 2,
  };
  const targetPoint = {
    x: target.position?.x || 0,
    y: (target.position?.y || 0) + NODE_HEIGHT / 2,
  };
  const offset = Math.max(70, Math.abs(targetPoint.x - sourcePoint.x) / 2);
  return `M ${sourcePoint.x} ${sourcePoint.y} C ${sourcePoint.x + offset} ${sourcePoint.y}, ${targetPoint.x - offset} ${targetPoint.y}, ${targetPoint.x} ${targetPoint.y}`;
};

const WorkflowCanvas = ({
  graph,
  setGraph,
  selectedNodeId,
  setSelectedNodeId,
  selectedEdgeId,
  setSelectedEdgeId,
  renderNodePropertyPopover,
  readOnly = false,
  nodeTypes = null,
  actions = null,
  t,
}) => {
  const canvasRef = useRef(null);
  const dragRef = useRef(null);
  const [connectingFrom, setConnectingFrom] = useState(null);

  const nodeMap = useMemo(() => new Map(graph.nodes.map(node => [node.id, node])), [graph.nodes]);

  const selectNode = (nodeId) => {
    setSelectedNodeId(nodeId);
    setSelectedEdgeId(null);
  };

  const selectEdge = (edgeId) => {
    setSelectedEdgeId(edgeId);
    setSelectedNodeId(null);
  };

  const updateNodePosition = (nodeId, position) => {
    setGraph(prev => ({
      ...prev,
      nodes: prev.nodes.map(node => (
        node.id === nodeId ? { ...node, position } : node
      )),
    }));
  };

  useEffect(() => {
    if (readOnly) return undefined;

    const handlePointerMove = (event) => {
      const drag = dragRef.current;
      if (!drag) return;
      updateNodePosition(drag.nodeId, {
        x: Math.max(24, drag.startX + event.clientX - drag.pointerX),
        y: Math.max(24, drag.startY + event.clientY - drag.pointerY),
      });
    };

    const handlePointerUp = () => {
      dragRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [readOnly, setGraph]);

  useEffect(() => {
    if (readOnly) return undefined;

    const handleKeyDown = (event) => {
      if (event.key !== 'Backspace' && event.key !== 'Delete') return;
      const target = event.target;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT') return;

      if (selectedNodeId) {
        const node = nodeMap.get(selectedNodeId);
        if (!node || node.type === WORKFLOW_NODE_TYPES.START || node.type === WORKFLOW_NODE_TYPES.END) return;
        event.preventDefault();
        setGraph(prev => ({
          ...prev,
          nodes: prev.nodes.filter(item => item.id !== selectedNodeId),
          edges: prev.edges.filter(edge => edge.source !== selectedNodeId && edge.target !== selectedNodeId),
        }));
        setSelectedNodeId(null);
      } else if (selectedEdgeId) {
        event.preventDefault();
        setGraph(prev => ({
          ...prev,
          edges: prev.edges.filter(edge => edge.id !== selectedEdgeId),
        }));
        setSelectedEdgeId(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [nodeMap, readOnly, selectedEdgeId, selectedNodeId, setGraph, setSelectedEdgeId, setSelectedNodeId]);

  const handleDrop = (event) => {
    event.preventDefault();
    if (readOnly) return;

    const nodeType = event.dataTransfer.getData('application/x-workflow-node');
    if (!nodeType || (nodeTypes && !nodeTypes.includes(nodeType))) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const node = createWorkflowNode(nodeType, {
      x: Math.max(24, event.clientX - rect.left - NODE_WIDTH / 2),
      y: Math.max(24, event.clientY - rect.top - NODE_HEIGHT / 2),
    }, getDefaultNodeData(nodeType, t));

    setGraph(prev => insertNodeBeforeEnd(prev, node));
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
  };

  const handleConnectClick = (nodeId, direction) => {
    if (readOnly) return;

    if (direction === 'source') {
      setConnectingFrom(prev => prev === nodeId ? null : nodeId);
      return;
    }

    if (!connectingFrom || connectingFrom === nodeId) return;
    setGraph(prev => {
      const duplicate = prev.edges.some(edge => edge.source === connectingFrom && edge.target === nodeId);
      if (duplicate) return prev;
      return {
        ...prev,
        edges: [
          ...prev.edges,
          { id: createWorkflowEdgeId(connectingFrom, nodeId), source: connectingFrom, target: nodeId },
        ],
      };
    });
    setConnectingFrom(null);
  };

  const handleDeleteSelected = () => {
    if (readOnly) return;
    if (selectedNodeId) {
      const node = nodeMap.get(selectedNodeId);
      if (!node || node.type === WORKFLOW_NODE_TYPES.START || node.type === WORKFLOW_NODE_TYPES.END) return;
      setGraph(prev => ({
        ...prev,
        nodes: prev.nodes.filter(item => item.id !== selectedNodeId),
        edges: prev.edges.filter(edge => edge.source !== selectedNodeId && edge.target !== selectedNodeId),
      }));
      setSelectedNodeId(null);
      return;
    }
    if (selectedEdgeId) {
      setGraph(prev => ({
        ...prev,
        edges: prev.edges.filter(edge => edge.id !== selectedEdgeId),
      }));
      setSelectedEdgeId(null);
    }
  };

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) : null;
  const canvasMinWidth = useMemo(() => {
    const rightmost = (graph?.nodes || []).reduce(
      (maxX, node) => Math.max(maxX, (node.position?.x || 0) + NODE_WIDTH + 48),
      0,
    );
    return Math.max(720, rightmost);
  }, [graph?.nodes]);

  return (
    <section className="relative min-h-[620px] overflow-auto rounded-2xl border border-gray-200 dark:border-gray-700 bg-slate-50 dark:bg-gray-950 shadow-inner">
      <div className="absolute left-4 top-4 z-20 flex items-center gap-2 rounded-full bg-white/90 dark:bg-gray-900/90 border border-gray-200 dark:border-gray-700 px-3 py-2 text-xs text-gray-600 dark:text-gray-300 shadow-sm">
        <MousePointer2 size={14} />
        {connectingFrom
          ? (t('selectTargetNode') || 'Select a target node')
          : (t('dragNodesAndConnect') || 'Drag nodes, then connect handles')}
      </div>

      {!readOnly && (selectedNodeId || selectedEdgeId) && (
        <button
          type="button"
          onClick={handleDeleteSelected}
          className="absolute right-4 top-4 z-20 rounded-full border border-red-200 dark:border-red-800 bg-white/95 dark:bg-gray-900/95 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950 transition-colors"
        >
          <Trash2 size={14} className="inline mr-1" />
          {t('delete') || 'Delete'}
        </button>
      )}

      <div
        ref={canvasRef}
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
        onClick={() => {
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
          setConnectingFrom(null);
        }}
        style={{ minWidth: canvasMinWidth }}
        className="relative min-h-[620px] bg-[radial-gradient(circle_at_1px_1px,rgba(148,163,184,0.38)_1px,transparent_0)] [background-size:24px_24px]"
      >
        <svg className="absolute inset-0 w-full h-full pointer-events-none">
          {graph.edges.map(edge => {
            const source = nodeMap.get(edge.source);
            const target = nodeMap.get(edge.target);
            if (!source || !target) return null;
            const selected = selectedEdgeId === edge.id;
            return (
              <path
                key={edge.id}
                d={getEdgePath(source, target)}
                fill="none"
                stroke={selected ? '#16a34a' : '#94a3b8'}
                strokeWidth={selected ? 3 : 2}
                className="pointer-events-auto cursor-pointer"
                onClick={(event) => {
                  event.stopPropagation();
                  selectEdge(edge.id);
                }}
              />
            );
          })}
        </svg>

        {graph.nodes.map(node => {
          const Icon = nodeIcons[node.type] || GitBranch;
          const selected = selectedNodeId === node.id;
          const center = getNodeCenter(node);
          return (
            <div
              key={node.id}
              onClick={(event) => {
                event.stopPropagation();
                selectNode(node.id);
              }}
              onPointerDown={(event) => {
                if (readOnly || event.button !== 0) return;
                selectNode(node.id);
                dragRef.current = {
                  nodeId: node.id,
                  pointerX: event.clientX,
                  pointerY: event.clientY,
                  startX: node.position?.x || 0,
                  startY: node.position?.y || 0,
                };
              }}
              className={`absolute rounded-2xl border bg-white dark:bg-gray-900 shadow-sm transition-shadow ${selected ? 'border-wa-green ring-4 ring-wa-green/15 shadow-md' : 'border-gray-200 dark:border-gray-700 hover:shadow-md'}`}
              style={{
                width: NODE_WIDTH,
                height: NODE_HEIGHT,
                left: node.position?.x || 0,
                top: node.position?.y || 0,
              }}
            >
              {node.type !== WORKFLOW_NODE_TYPES.START && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleConnectClick(node.id, 'target');
                  }}
                  className={`absolute -left-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-2 bg-white dark:bg-gray-900 ${connectingFrom ? 'border-wa-green' : 'border-gray-300 dark:border-gray-600'}`}
                  aria-label={t('connectTarget')}
                />
              )}

              {node.type !== WORKFLOW_NODE_TYPES.END && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleConnectClick(node.id, 'source');
                  }}
                  className={`absolute -right-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-2 bg-white dark:bg-gray-900 ${connectingFrom === node.id ? 'border-wa-green ring-4 ring-wa-green/20' : 'border-gray-300 dark:border-gray-600'}`}
                  aria-label={t('connectSource')}
                />
              )}

              <div className="flex h-full items-center gap-3 p-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-wa-green/10 text-wa-green">
                  <Icon size={19} />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
                    {node.data?.label || getWorkflowNodeLabel(node.type, t)}
                  </div>
                  <div className="truncate text-xs text-gray-500 dark:text-gray-400">
                    {getNodeSubtitle(node, t, actions)}
                  </div>
                </div>
              </div>

              <span
                className="sr-only"
                aria-label={t('nodeCenter', { x: center.x, y: center.y })}
              />
            </div>
          );
        })}

        {selectedNode && renderNodePropertyPopover?.(selectedNode, getNodePropertyPopoverStyle(selectedNode))}
      </div>
    </section>
  );
};

const getNodePropertyPopoverStyle = (node) => {
  const nodeX = node.position?.x || 0;
  const nodeY = node.position?.y || 0;
  const placeOnLeft = nodeX > 560;

  return {
    left: placeOnLeft ? Math.max(24, nodeX - 366) : nodeX + NODE_WIDTH + 18,
    top: Math.max(24, nodeY - 8),
  };
};

const getDefaultNodeData = (type, t) => {
  switch (type) {
    case WORKFLOW_NODE_TYPES.WEBHOOK:
      return { actionId: '', contextCount: 5 };
    case WORKFLOW_NODE_TYPES.MESSAGE:
      return { messageTemplateId: '', customMessage: '', contactFilters: null };
    case WORKFLOW_NODE_TYPES.DELAY:
      return { duration: 5, unit: 'seconds' };
    case WORKFLOW_NODE_TYPES.CONFIRM:
      return {
        title: t('workflowConfirmTitlePlaceholder'),
        message: t('workflowConfirmMessage'),
        confirmText: t('continue'),
        cancelText: t('cancel'),
        showPreviousResult: true,
      };
    case WORKFLOW_NODE_TYPES.WORKFLOW:
      return { workflowId: '' };
    default:
      return {};
  }
};

const getNodeSubtitle = (node, t, actions) => {
  switch (node.type) {
    case WORKFLOW_NODE_TYPES.WEBHOOK:
      return actions?.find((action) => action.id === node.data?.actionId)?.name
        || t(node.data?.actionId && actions ? 'fpUnknownAction' : 'externalRequest');
    case WORKFLOW_NODE_TYPES.MESSAGE:
      return node.data?.messageTemplateId ? t('templateMessage') : (node.data?.customMessage || t('customMessage'));
    case WORKFLOW_NODE_TYPES.DELAY:
      return `${node.data?.duration || 1} ${node.data?.unit || 'seconds'}`;
    case WORKFLOW_NODE_TYPES.CONFIRM:
      return node.data?.title || node.data?.message || t('workflowConfirmStep');
    case WORKFLOW_NODE_TYPES.WORKFLOW:
      return node.data?.workflowName || node.data?.workflowId || t('nextWorkflow');
    case WORKFLOW_NODE_TYPES.START:
      return t('entryPoint');
    case WORKFLOW_NODE_TYPES.END:
      return t('stopExecution');
    default:
      return '';
  }
};

export default WorkflowCanvas;
