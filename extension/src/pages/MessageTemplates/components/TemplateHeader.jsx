import React from 'react';
import { Download, Plus, Upload } from 'lucide-react';

const TemplateHeader = ({
  title,
  description,
  ctaLabel,
  exportLabel = 'Export',
  importLabel = 'Import',
  onCreate,
  onExport,
  onImport,
  disableExport = false,
  canCreate = true,
  canImport = true,
}) => (
  <div className="mb-6">
    <div className="flex items-center justify-between mb-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
          {title}
        </h1>
        <p className="text-gray-600 dark:text-gray-400">
          {description}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {onImport && canImport && (
          <button
            onClick={onImport}
            className="btn-secondary flex items-center"
          >
            <Upload size={18} className="mr-2" />
            {importLabel}
          </button>
        )}
        {onExport && (
          <button
            onClick={onExport}
            disabled={disableExport}
            className="btn-secondary flex items-center disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Download size={18} className="mr-2" />
            {exportLabel}
          </button>
        )}
        {canCreate && (
          <button
            onClick={onCreate}
            className="btn-primary flex items-center"
          >
            <Plus size={20} className="mr-2" />
            {ctaLabel}
          </button>
        )}
      </div>
    </div>
  </div>
);

export default TemplateHeader;
