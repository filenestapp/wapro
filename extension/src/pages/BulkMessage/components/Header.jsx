import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

/**
 * Header Component
 * Header section with title and description
 */
const Header = () => {
  const { t } = useTranslation();

  return (
    <div className="mb-6">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
        {t('bulkMessage')}
      </h1>
      <p className="text-gray-600 dark:text-gray-400">
        {t('sendBulkMessagesDescription')}
      </p>
    </div>
  );
};

export default Header;
