import React from 'react';
import { MessageSquare, Plus } from 'lucide-react';

const TemplateEmptyState = ({ t, onCreate, canCreate = true }) => (
  <div className="col-span-full text-center py-12">
    <MessageSquare className="w-16 h-16 mx-auto text-gray-300 dark:text-gray-600 mb-4" />
    <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100 mb-2">
      {t('templateNoTemplates')}
    </h3>
    <p className="text-gray-600 dark:text-gray-400 mb-4">
      {t('templateCreateFirst')}
    </p>
    {canCreate && (
      <button
        onClick={onCreate}
        className="inline-flex items-center px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
      >
        <Plus size={20} className="mr-2" />
        {t('createTemplate')}
      </button>
    )}
  </div>
);

export default TemplateEmptyState;
