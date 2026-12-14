import React from 'react';

/**
 * Header component for KnowledgeBase page
 */
const Header = ({ t }) => {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
        {t('knowledgeBase')}
      </h1>
      <p className="text-gray-600 dark:text-gray-400">
        {t('knowledgeBaseDescription')}
      </p>
    </div>
  );
};

export default Header;