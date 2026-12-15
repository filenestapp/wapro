import React from 'react';
import { MessageSquare, Plus } from 'lucide-react';

const TemplateEmptyState = ({ t, onCreate, canCreate = true }) => (
  <div className="flex flex-col items-center px-6 py-16 text-center">
    <MessageSquare className="h-10 w-10 text-[#B9A8FF]" aria-hidden="true" />
    <p className="mt-3 text-sm font-medium text-[#16132B] dark:text-gray-100">{t('templateNoTemplates')}</p>
    <p className="mt-1 max-w-sm text-sm text-gray-500 dark:text-gray-400">{t('tpEmptyBody')}</p>
    {canCreate && (
      <button
        type="button"
        onClick={onCreate}
        className="btn-primary mt-4 inline-flex h-10 items-center gap-1.5 rounded-xl px-4 py-0 text-sm"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        {t('createTemplate')}
      </button>
    )}
  </div>
);

export default TemplateEmptyState;
