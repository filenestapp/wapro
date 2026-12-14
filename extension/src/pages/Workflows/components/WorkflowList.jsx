import React from 'react';
import { Zap } from 'lucide-react';
import WorkflowCard from './WorkflowCard';

const WorkflowList = ({
  t,
  filteredWorkflows,
  searchTerm,
  activeTab,
  onAddWorkflow,
  onEditWorkflow,
  onDeleteWorkflow,
  onChangePriority,
  toggleWorkflowExpansion,
  isExpanded,
  credentials,
  onConfigureSchedule,
  availableWorkflows = [],
  canAddWorkflow = true,
  canUpdate = true,
  canDelete = true,
}) => (
  <div className="space-y-4">
    <div className="mb-4">
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
        {t('workflowsList')} ({filteredWorkflows.length})
      </h2>
    </div>

    {filteredWorkflows.length === 0 ? (
      <div className="text-center py-12 card">
        <Zap size={48} className="mx-auto text-gray-400 mb-3" />
        <p className="text-gray-500 dark:text-gray-400 mb-2">
          {searchTerm ? t('noMatchingWorkflows') : (
            activeTab === 'periodic' ? t('noPeriodicWorkflows') : t('noWorkflows')
          )}
        </p>
        {!searchTerm && activeTab === 'custom' && canAddWorkflow && (
          <button
            onClick={onAddWorkflow}
            className="mt-3 text-wa-green hover:text-wa-green-dark text-sm"
          >
            {t('addFirstWorkflow')}
          </button>
        )}
        {!searchTerm && activeTab === 'periodic' && (
          <div className="mt-4 text-sm">
            <p className="text-gray-600 dark:text-gray-400 mb-2">{t('periodicWorkflowsInfo')}</p>
            <button
              onClick={() => {
                // Switch to custom tab
                if (window.setWorkflowActiveTab) {
                  window.setWorkflowActiveTab('custom');
                }
              }}
              className="text-wa-green hover:text-wa-green-dark font-medium"
            >
              {t('goToCustomWorkflows')}
            </button>
          </div>
        )}
      </div>
    ) : (
      <div className="space-y-3">
        {filteredWorkflows.map(workflow => (
          <WorkflowCard
            key={workflow.id}
            workflow={workflow}
            t={t}
            onEdit={onEditWorkflow}
            onDelete={onDeleteWorkflow}
            onChangePriority={canUpdate ? onChangePriority : undefined}
            toggleWorkflowExpansion={toggleWorkflowExpansion}
            isExpanded={isExpanded}
            credentials={credentials}
            onConfigureSchedule={canUpdate ? onConfigureSchedule : undefined}
            activeTab={activeTab}
            availableWorkflows={availableWorkflows}
            canUpdate={canUpdate}
            canDelete={canDelete}
          />
        ))}
      </div>
    )}
  </div>
);

export default WorkflowList;
