import React from 'react';

const SettingRow = ({ label, description, children }) => (
  <div className="flex items-center justify-between py-3 border-b border-gray-200 dark:border-gray-700 last:border-b-0">
    <div className="flex-1">
      <div className="font-medium text-gray-900 dark:text-gray-100">{label}</div>
      {description && (
        <div className="text-sm text-gray-600 dark:text-gray-400 mt-1">{description}</div>
      )}
    </div>
    <div className="ml-4">{children}</div>
  </div>
);

export default SettingRow;
