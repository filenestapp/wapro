import React from 'react';
import { Save } from 'lucide-react';
import Modal from '../../../components/ui/Modal';

const PromptModal = ({
  t,
  isOpen,
  editingPrompt,
  promptForm,
  onFieldChange,
  onCancel,
  onSubmit,
}) => (
  <Modal
    isOpen={isOpen}
    onClose={onCancel}
    title={editingPrompt?.id ? t('editPrompt') : t('createPrompt')}
    size="large"
  >
    <div className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('promptName')}
        </label>
        <input
          type="text"
          value={promptForm.name}
          onChange={(e) => onFieldChange('name', e.target.value)}
          className="w-full px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green placeholder-gray-400"
          placeholder={t('enterPromptName')}
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('promptType')}
        </label>
        <select
          value={promptForm.type}
          onChange={(e) => onFieldChange('type', e.target.value)}
          className="w-full px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green"
        >
          <option value="custom">{t('custom')}</option>
          <option value="sentiment">{t('sentimentAnalysis')}</option>
          <option value="topic">{t('topicAnalysis')}</option>
          <option value="behavior">{t('behaviorAnalysis')}</option>
        </select>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('promptDescription')}
        </label>
        <input
          type="text"
          value={promptForm.description}
          onChange={(e) => onFieldChange('description', e.target.value)}
          className="w-full px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green placeholder-gray-400"
          placeholder={t('enterPromptDescription')}
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('promptContent')}
        </label>
        <textarea
          value={promptForm.content}
          onChange={(e) => onFieldChange('content', e.target.value)}
          rows={6}
          className="w-full px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green placeholder-gray-400"
          placeholder={t('enterPromptContent')}
        />
      </div>

      <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
        <button
          onClick={onCancel}
          className="px-4 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 border border-gray-300 dark:border-gray-600 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
        >
          {t('cancel')}
        </button>
        <button onClick={onSubmit} className="btn-primary px-4 py-2 rounded-lg flex items-center">
          <Save size={16} className="mr-2" />
          {editingPrompt?.id ? t('update') : t('create')}
        </button>
      </div>
    </div>
  </Modal>
);

export default PromptModal;
