import React, { useRef, useEffect } from 'react';
import { t } from '../../utils/translation';

/**
 * Unified Tab Component
 * Consistent tab styling across the application with multiple style options
 *
 * @param {Object} props - Component props
 * @param {Array} props.tabs - Array of tab objects
 * @param {string} props.tabs[].key - Unique identifier for tab
 * @param {string} props.tabs[].label - Display label for tab
 * @param {number} props.tabs[].count - Optional count for badge display
 * @param {boolean} props.tabs[].showBadge - Whether to show count as corner badge
 * @param {React.ReactNode} props.tabs[].icon - Optional icon for tab
 * @param {string} props.activeTab - Currently active tab key
 * @param {Function} props.onTabChange - Handler for tab change
 * @param {Object} props.className - Additional CSS classes
 * @param {boolean} props.showCountBadges - Whether to show count badges for all tabs
 * @param {string} props.style - Tab style: 'button' (default), 'underline', 'workflow'
 */
const UnifiedTabs = ({
  tabs,
  activeTab,
  onTabChange,
  className = '',
  showCountBadges = false,
  style = 'button'
}) => {
  const containerRef = useRef(null);
  const tabRefs = useRef({});

  // Scroll active tab into view
  useEffect(() => {
    if (activeTab && tabRefs.current[activeTab] && containerRef.current && tabs && tabs.length > 1) {
      const activeTabElement = tabRefs.current[activeTab];
      const containerElement = containerRef.current;

      // Get the position of the active tab relative to the container
      const tabRect = activeTabElement.getBoundingClientRect();
      const containerRect = containerElement.getBoundingClientRect();

      // Calculate if the active tab is partially or fully outside the visible area
      const isOutOfView = tabRect.left < containerRect.left ||
                          tabRect.right > containerRect.right;

      if (isOutOfView) {
        // Scroll the active tab into the center of the container
        const scrollLeft = activeTabElement.offsetLeft -
                          (containerElement.clientWidth / 2) +
                          (activeTabElement.clientWidth / 2);

        containerElement.scrollTo({
          left: scrollLeft,
          behavior: 'smooth'
        });
      }
    }
  }, [activeTab, tabs]);

  // Handle case when no tabs or single tab
  if (!tabs || tabs.length <= 1) {
    return null;
  }

  // Button style (default) - like StatsHistory, Contacts, MediaLibrary
  const renderButtonStyle = () => (
    <div
      ref={containerRef}
      className={`overflow-x-hidden scrollbar-thin scrollbar-thumb-gray-300 dark:scrollbar-thumb-gray-600 scrollbar-track-transparent ${className}`}
      style={{ overflowY: 'visible' }}
    >
      <div className="flex space-x-1 whitespace-nowrap" style={{ paddingTop: '4px' }}>
        {tabs.map((tab) => {
          const count = tab.count || 0;
          const shouldShowBadge = (tab.showBadge || showCountBadges) && count > 0;

          return (
            <button
              key={tab.key}
              ref={(el) => tabRefs.current[tab.key] = el}
              onClick={() => onTabChange && onTabChange(tab.key)}
              className={`px-3 py-1 rounded-md text-sm font-medium relative flex-shrink-0 ${
                activeTab === tab.key
                  ? 'bg-wa-green text-white'
                  : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
              }`}
              style={{ overflow: 'visible', zIndex: 10 }}
            >
              <div className="flex items-center gap-2">
                {tab.icon && <span>{tab.icon}</span>}
                <span>{tab.label}</span>
                {shouldShowBadge && (
                  <span className="text-xs text-gray-600 dark:text-gray-400 whitespace-nowrap">
                    ({count})
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  // Underline style - like traditional tabs with bottom border
  const renderUnderlineStyle = () => (
    <div className={`border-b border-gray-200 dark:border-gray-700 ${className}`} style={{ overflow: 'visible' }}>
      <nav
        ref={containerRef}
        className="-mb-px flex space-x-4 overflow-x-auto scrollbar-thin scrollbar-thumb-gray-300 dark:scrollbar-thumb-gray-600 scrollbar-track-transparent whitespace-nowrap pt-2"
        style={{ overflowY: 'visible' }}
        aria-label={t('tabsLabel')}
      >
        {tabs.map((tab) => {
          const count = tab.count || 0;
          const shouldShowBadge = (tab.showBadge || showCountBadges) && count > 0;

          return (
            <button
              key={tab.key}
              ref={(el) => tabRefs.current[tab.key] = el}
              onClick={() => onTabChange && onTabChange(tab.key)}
              className={`py-1.5 px-2 border-b-2 font-medium text-sm transition-colors flex-shrink-0 relative ${
                activeTab === tab.key
                  ? 'border-wa-green text-wa-green'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300 dark:text-gray-400 dark:hover:text-gray-300'
              }`}
              style={{ overflow: 'visible', zIndex: 10 }}
            >
              <div className="flex items-center gap-1.5">
                {tab.icon && <span className="flex-shrink-0">{tab.icon}</span>}
                <span className="whitespace-nowrap">{tab.label}</span>
                {shouldShowBadge && (
                  <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                    ({count})
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </nav>
    </div>
  );

  // Workflow style - specific to Workflows component (underline style with inline count badges)
  const renderWorkflowStyle = () => (
    <div className={`mb-6 ${className}`}>
      <div className="border-b border-gray-200 dark:border-gray-700">
        <nav
          ref={containerRef}
          className="-mb-px flex space-x-8 overflow-x-hidden scrollbar-thin scrollbar-thumb-gray-300 dark:scrollbar-thumb-gray-600 scrollbar-track-transparent whitespace-nowrap"
          style={{ overflowY: 'visible' }}
        >
          {tabs.map((tab) => (
            <button
              key={tab.key}
              ref={(el) => tabRefs.current[tab.key] = el}
              onClick={() => onTabChange && onTabChange(tab.key)}
              className={`py-2 px-1 border-b-2 font-medium text-sm transition-colors flex-shrink-0 relative ${
                activeTab === tab.key
                  ? 'border-wa-green text-wa-green'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300 dark:text-gray-400 dark:hover:text-gray-300'
              }`}
              style={{ overflow: 'visible', zIndex: 10 }}
            >
              <div className="flex items-center">
                {tab.icon && <span className="mr-2">{tab.icon}</span>}
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className="ml-2 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 py-1 px-2 rounded-full text-xs relative"
                    style={{ zIndex: 20 }}
                  >
                    {tab.count}
                  </span>
                )}
              </div>
            </button>
          ))}
        </nav>
      </div>
    </div>
  );

  // Render based on style
  switch (style) {
    case 'underline':
      return renderUnderlineStyle();
    case 'workflow':
      return renderWorkflowStyle();
    case 'button':
    default:
      return renderButtonStyle();
  }
};

export default UnifiedTabs;