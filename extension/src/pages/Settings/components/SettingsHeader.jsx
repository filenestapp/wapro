import React from 'react';

const SettingsHeader = ({ title, description }) => (
  <div className="mb-6">
    <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">{title}</h1>
    <p className="text-gray-600 dark:text-gray-400">{description}</p>
  </div>
);

export default SettingsHeader;
