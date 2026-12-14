import React from 'react';
import { Plus } from 'lucide-react';

const WorkflowHeader = ({
  title,
  description,
  canAddWorkflow = false,
  onAddWorkflow,
  t
}) => (
  <div className="mb-6">
    <div className="flex items-center justify-between">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
          {title}
        </h1>
        <p className="text-gray-600 dark:text-gray-400">
          {description}
        </p>
      </div>

      {canAddWorkflow && (
        <button
          onClick={onAddWorkflow}
          className="btn-primary flex items-center justify-center px-4 py-2 text-sm font-medium whitespace-nowrap"
        >
          <Plus size={16} className="mr-2" />
          {t('addWorkflow')}
        </button>
      )}
    </div>
  </div>
);

export default WorkflowHeader;
