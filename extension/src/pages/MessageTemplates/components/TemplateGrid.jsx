import React from 'react';

import TemplateCard from './TemplateCard';
import TemplateEmptyState from './TemplateEmptyState';

const TemplateGrid = ({
  templates,
  workflows,
  getCategoryColor,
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
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500" />
      </div>
    );
  }

  if (!templates.length) {
    return <TemplateEmptyState t={t} onCreate={onCreate} canCreate={canCreate} />;
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {templates.map(template => (
        <TemplateCard
          key={template.id}
          template={template}
          workflows={workflows}
          getCategoryColor={getCategoryColor}
          getCategoryLabel={getCategoryLabel}
          t={t}
          onPreview={onPreview}
          onEdit={onEdit}
          onDuplicate={onDuplicate}
          onBulkMessage={onBulkMessage}
          onDelete={onDelete}
          canUpdate={canUpdate}
          canDelete={canDelete}
        />
      ))}
    </div>
  );
};

export default TemplateGrid;
