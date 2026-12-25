import React from 'react';
import { Download, FileJson, FileSpreadsheet, Upload } from 'lucide-react';
import Modal from './Modal';
import { t } from '../../utils/translation';

const formatItems = [
  {
    key: 'json',
    label: 'JSON',
    descriptionKey: 'formatJsonHint',
    icon: FileJson,
  },
  {
    key: 'csv',
    label: 'CSV',
    descriptionKey: 'formatCsvHint',
    icon: FileSpreadsheet,
  },
];

const TransferFormatModal = ({
  isOpen,
  mode = 'export',
  title,
  description,
  onClose,
  onSelect,
}) => {
  const actionIcon = mode === 'import' ? Upload : Download;
  const ActionIcon = actionIcon;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      size="sm"
      resizable={false}
    >
      <div className="space-y-4">
        {description && (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {description}
          </p>
        )}

        <div className="grid gap-3">
          {formatItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                onClick={() => onSelect?.(item.key)}
                className="w-full rounded-lg border border-gray-200 dark:border-gray-700 p-4 text-left hover:border-wa-green hover:bg-wa-green/5 transition-colors"
              >
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 rounded-lg bg-gray-100 dark:bg-gray-700 p-2">
                    <Icon size={18} className="text-gray-700 dark:text-gray-200" />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                        {item.label}
                      </span>
                      <ActionIcon size={14} className="text-wa-green" />
                    </div>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                      {t(item.descriptionKey)}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
};

export default TransferFormatModal;
