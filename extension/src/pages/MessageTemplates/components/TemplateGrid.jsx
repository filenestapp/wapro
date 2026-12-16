import React from 'react';

import TemplateRow from './TemplateRow';
import TemplateEmptyState from './TemplateEmptyState';

/** The template list: one row per template, newest first as the hook sorts them. */
const TemplateGrid = ({
  templates,
  workflows,
  getCategoryLabel,
  t,
  onPreview,
  onEdit,
  onCreate,
  onDuplicate,
  onBulkMessage,
  onDelete,
  isLoading,
  canCreate = true,
  canUpdate = true,
  canDelete = true,
}) => {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-[#5B3BEA] border-t-transparent" />
      </div>
    );
  }

  if (!templates.length) {
    return <TemplateEmptyState t={t} onCreate={onCreate} canCreate={canCreate} />;
  }

  return (
    <ul className="divide-y divide-gray-100 dark:divide-gray-800">
      {templates.map((template) => (
        <TemplateRow
          key={template.id}
          template={template}
          workflows={workflows}
          categoryLabel={template.category ? getCategoryLabel(template.category) : ''}
          t={t}
          onOpen={canUpdate ? onEdit : onPreview}
          onPreview={onPreview}
          onDuplicate={onDuplicate}
          onBulkMessage={onBulkMessage}
          onDelete={onDelete}
          canUpdate={canUpdate}
          canDelete={canDelete}
        />
      ))}
    </ul>
  );
};

export default TemplateGrid;
