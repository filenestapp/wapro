import { useMemo, useState } from 'react';
import { parseActionData } from '../utils/workflowHelpers';

export const useWorkflowFilters = (workflows = []) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('custom');
  const [autoExecuteFilter, setAutoExecuteFilter] = useState('all');

  const { customCount, defaultCount, periodicCount } = useMemo(() => {
    const counts = workflows.reduce((acc, workflow) => {
      if (workflow.isDefault) {
        acc.defaultCount += 1;
      } else {
        const actionData = parseActionData(workflow.action);
        if (actionData.schedule?.enabled) {
          acc.periodicCount += 1;
        } else {
          acc.customCount += 1;
        }
      }
      return acc;
    }, { customCount: 0, defaultCount: 0, periodicCount: 0 });
    return counts;
  }, [workflows]);

  const filteredWorkflows = useMemo(() => {
    let filtered = workflows;

    // Tab filtering
    if (activeTab === 'default') {
      filtered = filtered.filter(workflow => workflow.isDefault);
    } else if (activeTab === 'periodic') {
      filtered = filtered.filter(workflow => {
        const actionData = parseActionData(workflow.action);
        return Boolean(actionData.schedule?.enabled);
      });
    } else {
      // Custom tab: non-default and no enabled schedule
      filtered = filtered.filter(workflow => {
        if (workflow.isDefault) return false;
        const actionData = parseActionData(workflow.action);
        return !actionData.schedule?.enabled;
      });
    }

    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(workflow => (
        workflow.name?.toLowerCase().includes(term) ||
        workflow.label?.toLowerCase().includes(term) ||
        workflow.description?.toLowerCase().includes(term)
      ));
    }

    if (autoExecuteFilter !== 'all') {
      filtered = filtered.filter(workflow => {
        const actionData = parseActionData(workflow.action);
        return autoExecuteFilter === 'auto'
          ? Boolean(actionData.autoExecute)
          : !actionData.autoExecute;
      });
    }

    return filtered;
  }, [activeTab, autoExecuteFilter, searchTerm, workflows]);

  return {
    filteredWorkflows,
    searchTerm,
    setSearchTerm,
    activeTab,
    setActiveTab,
    autoExecuteFilter,
    setAutoExecuteFilter,
    customCount,
    defaultCount,
    periodicCount,
  };
};

export default useWorkflowFilters;
