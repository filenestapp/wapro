/**
 * PluginHeader component - displays page header with add button
 */

import React from 'react';

const PluginHeader = ({ title, description, canAddPlugin, onAddPlugin, t }) => {
  return (
    <div className="mb-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
          <p className="text-sm text-gray-500 mt-1">{description}</p>
        </div>
        {canAddPlugin && (
          <button
            onClick={onAddPlugin}
            className="px-4 py-2 bg-wa-green text-white rounded-lg hover:bg-wa-green-dark transition-colors flex items-center gap-2"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            {t('addPlugin')}
          </button>
        )}
      </div>
    </div>
  );
};

export default PluginHeader;
