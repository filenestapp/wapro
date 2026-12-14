import React, { useState } from 'react';
import { Save, X, Brain, FileText } from 'lucide-react';

/**
 * Knowledge entry form component
 */
const KnowledgeEntryForm = ({
  entry,
  isNew,
  workflows,
  t,
  onSave,
  onCancel
}) => {
  const [formData, setFormData] = useState({
    title: entry?.title || '',
    answer: entry?.answer || '',
    answerType: entry?.answerType || 'text',
    workflowId: entry?.workflowId || ''
  });

  const handleSave = () => {
    onSave(formData);
  };

  const getWorkflowName = (workflowId) => {
    const workflow = workflows.find(w => w.id === workflowId);
    return workflow ? workflow.name : t('selectWorkflow');
  };

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('entryTitle')}
        </label>
        <input
          type="text"
          value={formData.title}
          onChange={(e) => setFormData({ ...formData, title: e.target.value })}
          placeholder={t('entryTitlePlaceholder')}
          className="w-full p-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-700 dark:text-gray-100"
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('answerType')}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex items-center space-x-2 p-3 border border-gray-300 dark:border-gray-600 rounded-lg cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-600">
            <input
              type="radio"
              value="text"
              checked={formData.answerType === 'text'}
              onChange={(e) => setFormData({ ...formData, answerType: e.target.value, workflowId: '' })}
              className="text-wa-green focus:ring-wa-green"
            />
            <FileText size={16} className="text-gray-400" />
            <span className="text-sm font-medium">{t('textAnswer')}</span>
          </label>
          <label className="flex items-center space-x-2 p-3 border border-gray-300 dark:border-gray-600 rounded-lg cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-600">
            <input
              type="radio"
              value="workflow"
              checked={formData.answerType === 'workflow'}
              onChange={(e) => setFormData({ ...formData, answerType: e.target.value })}
              className="text-wa-green focus:ring-wa-green"
            />
            <Brain size={16} className="text-gray-400" />
            <span className="text-sm font-medium">{t('workflowAnswer')}</span>
          </label>
        </div>
      </div>

      {formData.answerType === 'text' ? (
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('answerContent')}
          </label>
          <textarea
            value={formData.answer}
            onChange={(e) => setFormData({ ...formData, answer: e.target.value })}
            placeholder={t('answerContentPlaceholder')}
            rows={4}
            className="w-full p-3 border border-gray-300 dark:border-gray-600 rounded-lg resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-700 dark:text-gray-100"
          />
        </div>
      ) : (
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('selectWorkflow')}
          </label>
          <select
            value={formData.workflowId}
            onChange={(e) => setFormData({ ...formData, workflowId: e.target.value })}
            className="w-full p-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-700 dark:text-gray-100"
          >
            <option value="">{t('selectWorkflow')}</option>
            {workflows.map(workflow => (
              <option key={workflow.id} value={workflow.id}>
                {workflow.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="flex space-x-3">
        <button
          className="btn-primary flex items-center text-sm"
          onClick={handleSave}
        >
          <Save size={14} className="mr-2" />
          {isNew ? t('addEntry') : t('save')}
        </button>
        <button
          className="btn-secondary flex items-center text-sm"
          onClick={onCancel}
        >
          <X size={14} className="mr-2" />
          {t('cancel')}
        </button>
      </div>
    </div>
  );
};

export default KnowledgeEntryForm;