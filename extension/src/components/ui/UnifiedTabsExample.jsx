import React, { useState } from 'react';
import { Settings, Star, Image, File } from 'lucide-react';
import UnifiedTabs from './UnifiedTabs';

/**
 * UnifiedTabs Example Component
 * Demonstrates different tab styles and configurations
 */
const UnifiedTabsExample = () => {
  const [activeButtonTab, setActiveButtonTab] = useState('tab1');
  const [activeUnderlineTab, setActiveUnderlineTab] = useState('tab1');
  const [activeWorkflowTab, setActiveWorkflowTab] = useState('custom');

  // Example data
  const buttonTabs = [
    { key: 'tab1', label: 'All', count: 45, showBadge: true },
    { key: 'tab2', label: 'Active', count: 12, showBadge: true },
    { key: 'tab3', label: 'Completed', icon: <File size={14} />, count: 30, showBadge: true },
    { key: 'tab4', label: 'Settings', icon: <Settings size={14} /> }
  ];

  const underlineTabs = [
    { key: 'tab1', label: 'Overview', icon: <File size={14} />, count: 5 },
    { key: 'tab2', label: 'Analytics', count: 12 },
    { key: 'tab3', label: 'Reports' },
    { key: 'tab4', label: 'Settings', icon: <Settings size={14} />, count: 0 }
  ];

  const workflowTabs = [
    {
      key: 'custom',
      label: 'Custom Workflows',
      icon: <Settings size={16} />,
      count: 8
    },
    {
      key: 'default',
      label: 'Default Workflows',
      icon: <Star size={16} />,
      count: 15
    }
  ];

  return (
    <div className="p-6 space-y-8">
      <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-6">
        Unified Tabs Component Examples
      </h2>

      {/* Button Style (Default) */}
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
          Button Style (Default) - Used in StatsHistory, Contacts, MediaLibrary
        </h3>
        <p className="text-gray-600 dark:text-gray-400 mb-4">
          Rounded buttons with corner badges for counts. Active tab has green background.
        </p>
        <UnifiedTabs
          tabs={buttonTabs}
          activeTab={activeButtonTab}
          onTabChange={setActiveButtonTab}
          style="button"
          showCountBadges={false} // Individual tab control
        />
      </div>

      {/* Underline Style */}
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
          Underline Style - Traditional tab navigation
        </h3>
        <p className="text-gray-600 dark:text-gray-400 mb-4">
          Classic tab style with bottom border highlight. Counts shown as inline badges.
        </p>
        <UnifiedTabs
          tabs={underlineTabs}
          activeTab={activeUnderlineTab}
          onTabChange={setActiveUnderlineTab}
          style="underline"
          showCountBadges={true}
        />
      </div>

      {/* Workflow Style */}
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
          Workflow Style - Used in Workflows component
        </h3>
        <p className="text-gray-600 dark:text-gray-400 mb-4">
          Underline style specifically for workflow navigation with inline count badges.
        </p>
        <UnifiedTabs
          tabs={workflowTabs}
          activeTab={activeWorkflowTab}
          onTabChange={setActiveWorkflowTab}
          style="workflow"
        />
      </div>

      {/* Usage Examples */}
      <div className="border-t border-gray-200 dark:border-gray-600 pt-6">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
          Usage Examples
        </h3>
        <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 space-y-4">
          <div>
            <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-2">Basic Usage:</h4>
            <pre className="text-sm text-gray-600 dark:text-gray-400">
{`<UnifiedTabs
  tabs={[
    { key: 'all', label: 'All', count: 45, showBadge: true },
    { key: 'active', label: 'Active', count: 12, showBadge: true }
  ]}
  activeTab={activeTab}
  onTabChange={setActiveTab}
  style="button"
/>`}
            </pre>
          </div>

          <div>
            <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-2">With Icons:</h4>
            <pre className="text-sm text-gray-600 dark:text-gray-400">
{`<UnifiedTabs
  tabs={[
    { key: 'settings', label: 'Settings', icon: <Settings size={14} /> },
    { key: 'files', label: 'Files', icon: <File size={14} />, count: 23, showBadge: true }
  ]}
  activeTab={activeTab}
  onTabChange={setActiveTab}
  style="underline"
  showCountBadges={true}
/>`}
            </pre>
          </div>

          <div>
            <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-2">Available Styles:</h4>
            <ul className="text-sm text-gray-600 dark:text-gray-400 space-y-1">
              <li><code className="bg-gray-200 dark:bg-gray-700 px-1 rounded">"button"</code> - Rounded buttons with corner badges (default)</li>
              <li><code className="bg-gray-200 dark:bg-gray-700 px-1 rounded">"underline"</code> - Traditional tabs with bottom border</li>
              <li><code className="bg-gray-200 dark:bg-gray-700 px-1 rounded">"workflow"</code> - Workflow-specific underline style</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};

export default UnifiedTabsExample;