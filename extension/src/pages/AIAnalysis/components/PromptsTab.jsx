import React from 'react';
import { Plus, Edit, Trash2 } from 'lucide-react';
import { valueLabel } from '../../../utils/valueLabels';

const PromptsTab = ({ t, prompts, onCreatePrompt, onEditPrompt, onDeletePrompt }) => (
  <div className="space-y-6">
    <div className="flex justify-between items-center mb-6">
      <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100">
        {t('promptManagement')}
      </h2>
      <button onClick={onCreatePrompt} className="btn-primary flex items-center px-4 py-2 text-sm font-medium">
        <Plus size={16} className="mr-2" />
        {t('createPrompt')}
      </button>
    </div>

    <div className="grid gap-4">
      {prompts.map(prompt => (
        <div key={prompt.id} className="card p-4">
          <div className="flex justify-between items-start">
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-2">
                <h3 className="font-medium text-gray-900 dark:text-gray-100">
                  {prompt.name}
                </h3>
                <span className={`text-xs px-2 py-1 rounded ${
                  prompt.isBuiltIn
                    ? 'bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                }`}>
                  {prompt.isBuiltIn ? t('builtIn') : t('custom')}
                </span>
                <span className="text-xs px-2 py-1 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded">
                  {valueLabel('promptType', prompt.type, t)}
                </span>
              </div>
              <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
                {prompt.description}
              </p>
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {t('promptUsage', { count: prompt.usageCount || 0 })}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onEditPrompt(prompt)}
                className="p-2 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 transition-colors"
                title={t('edit')}
              >
                <Edit size={16} />
              </button>
              <button
                onClick={() => onDeletePrompt(prompt.id)}
                className="p-2 rounded hover:bg-red-100 dark:hover:bg-red-900 text-red-600 dark:text-red-400 transition-colors"
                title={t('delete')}
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  </div>
);

export default PromptsTab;
