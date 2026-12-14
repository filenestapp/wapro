import { useCallback, useState } from 'react';

export const useWorkflowExpansion = () => {
  const [expandedWorkflows, setExpandedWorkflows] = useState(new Set());

  const toggleWorkflowExpansion = useCallback((workflowId) => {
    setExpandedWorkflows(prev => {
      const next = new Set(prev);
      if (next.has(workflowId)) {
        next.delete(workflowId);
      } else {
        next.add(workflowId);
      }
      return next;
    });
  }, []);

  const isExpanded = useCallback((workflowId) => expandedWorkflows.has(workflowId), [expandedWorkflows]);

  return {
    expandedWorkflows,
    toggleWorkflowExpansion,
    isExpanded,
  };
};

export default useWorkflowExpansion;
