import React from 'react';
import { Plus } from 'lucide-react';

const CredentialsHeader = ({
  title,
  description,
  onAdd,
  t,
  canUpdate = true,
}) => (
  <header className="mb-6 flex flex-wrap items-center gap-3">
    <div className="mr-auto min-w-0">
      <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{title}</h1>
      <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{description}</p>
    </div>

    {canUpdate && (
      <button
        type="button"
        onClick={onAdd}
        className="btn-primary inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-xl px-4 py-0 text-sm"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        {t('addCredential')}
      </button>
    )}
  </header>
);

export default CredentialsHeader;
