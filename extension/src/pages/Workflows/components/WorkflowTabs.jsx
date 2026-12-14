import React from 'react';
import { Settings, Star, Clock } from 'lucide-react';
import UnifiedTabs from '../../../components/ui/UnifiedTabs';

const WorkflowTabs = ({ activeTab, onChange, customCount, defaultCount, periodicCount, t }) => {
  const tabs = [
    {
      key: 'custom',
      label: t('customWorkflows'),
      icon: <Settings size={16} />,
      count: customCount
    },
    {
      key: 'default',
      label: t('defaultWorkflows'),
      icon: <Star size={16} />,
      count: defaultCount
    },
    {
      key: 'periodic',
      label: t('periodicWorkflows'),
      icon: <Clock size={16} />,
      count: periodicCount
    }
  ];

  return (
    <UnifiedTabs
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={onChange}
      style="workflow"
    />
  );
};

export default WorkflowTabs;
