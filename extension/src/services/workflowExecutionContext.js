export const getWorkflowNodeMetadata = (node) => {
  if (!node) return null;
  return {
    id: String(node.id || ''),
    type: String(node.type || ''),
    label: String(node.data?.label || node.data?.title || node.data?.workflowName || ''),
  };
};

export const createWorkflowNodeContext = (baseContext, currentNode, previousNodeResult, previousNode) => ({
  ...baseContext,
  previousNodeResult: previousNodeResult || null,
  workflowGraph: {
    ...(baseContext?.workflowGraph || {}),
    previousNode: getWorkflowNodeMetadata(previousNode),
    currentNode: getWorkflowNodeMetadata(currentNode),
  },
});
