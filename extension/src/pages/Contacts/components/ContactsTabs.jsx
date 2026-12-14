import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';
import UnifiedTabs from '../../../components/ui/UnifiedTabs';
/**
 * ContactsTabs Component
 * Server tabs navigation with contact counts
 *
 * @param {Object} contactsByServer - Contacts organized by server
 * @param {string} activeTab - Currently active tab
 * @param {Function} onTabChange - Handler for tab change
 */
const ContactsTabs = ({ contactsByServer, activeTab, onTabChange }) => {
  const { t } = useTranslation();
  if (Object.keys(contactsByServer).length <= 1) {
    return null;
  }

  const tabs = Object.keys(contactsByServer).map(serverName => ({
    key: serverName,
    label: t(serverName),
    count: (contactsByServer[serverName] || []).length,
    showBadge: true
  }));

  return (
    <div className="mb-6">
      <UnifiedTabs
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={onTabChange}
        showCountBadges={true}
        style="underline"
      />
    </div>
  );
};

export default ContactsTabs;
