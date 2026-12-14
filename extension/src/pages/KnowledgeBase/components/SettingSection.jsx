import React, { useCallback } from 'react';

/**
 * Reusable setting section component
 */
const SettingSection = ({ title, description, children }) => {
  return (
    <div className="card">
      <div className="mb-4">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {title}
        </h3>
        {description && (
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            {description}
          </p>
        )}
      </div>
      {children}
    </div>
  );
};

export default SettingSection;