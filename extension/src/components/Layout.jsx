import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { debugLogger } from '../utils/debug';
import {
  LayoutDashboard,
  Settings,
  Book,
  X,
  ChevronLeft,
  ChevronRight,
  Contact,
  Mails,
  MessageSquare,
  ListTodo,
  Workflow,
  KeyRound,
  Compass,
  Brain,
  Image,
  PhoneCall,
  BarChart3,
  Puzzle,
  TrendingUp,
  Loader2,
  Forward
} from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import { GetTodoBadgeCount } from '../utils/functions';
import ApiErrorToast from './ui/ApiErrorToast';
import { loadVersionInfo } from '../utils/common';
import { postMessageToHost } from '../utils/desktopPanelBridge';

const Layout = ({ children, currentPage, onPageChange, onClose, pagePermissions = {} }) => {
  const { t } = useTranslation();
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [badgeCounts, setBadgeCounts] = useState({ pendingCount: 0, overdueCount: 0 });
  const [versionInfo, setVersionInfo] = useState({});
  const [isContactsSyncing, setIsContactsSyncing] = useState(false);
  const [expandedMenus, setExpandedMenus] = useState(new Set(['core'])); // Expand core features by default.
  const [hoveredMenuGroup, setHoveredMenuGroup] = useState(null); // Menu group shown on hover.
  const [hoverTimer, setHoverTimer] = useState(null); // Hover delay timer.
  const [popupPosition, setPopupPosition] = useState(null); // Popup position: { top, left }.
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const counts = await GetTodoBadgeCount();
        if (mounted) setBadgeCounts(counts);

      } catch {}
    };
    load();
    const id = setInterval(load, 60000); // refresh every 60s
    loadVersionInfo().then((versionInfo) => {
      if (mounted) setVersionInfo(versionInfo);
    });
    const onMsg = (e) => {
      const data = e?.data || {};
      if (data?.type === 'TODO_BADGE_UPDATE') {
        const { pendingCount = 0, overdueCount = 0 } = data.payload || {};
        if (mounted) setBadgeCounts({ pendingCount, overdueCount });
        postMessageToHost(data);
      }
    };
    window.addEventListener('message', onMsg);

    // Listen for navigateToContact event
    const handleNavigateToContact = (event) => {
      debugLogger.log('[Layout] navigateToContact event received:', event.detail);
      const { contactId, customData } = event.detail || {};
      if (contactId && onPageChange) {
        debugLogger.log('[Layout] Switching to contacts page');
        // Store pending contact data for Contacts page to pick up
        window.__pendingContactSettings = { contactId, customData };
        onPageChange('contacts');
      }
    };
    window.addEventListener('navigateToContact', handleNavigateToContact);

    // Listen for contacts sync status
    const handleContactsSyncStatus = (event) => {
      debugLogger.log('[Layout] contacts-sync-status event received:', event.detail);
      const { syncing } = event.detail || {};
      setIsContactsSyncing(syncing || false);
    };
    window.addEventListener('contacts-sync-status', handleContactsSyncStatus);

    return () => {
      mounted = false;
      clearInterval(id);
      window.removeEventListener('message', onMsg);
      window.removeEventListener('navigateToContact', handleNavigateToContact);
      window.removeEventListener('contacts-sync-status', handleContactsSyncStatus);
    };
  }, [onPageChange]);

  // Menu structure with groups and submenus
  const menuGroups = [
    {
      id: 'core',
      label: t('coreFunctions') || 'Core Functions',
      icon: LayoutDashboard,
      items: [
        { id: 'dashboard', label: t('dashboard'), icon: LayoutDashboard },
        { id: 'contacts', label: t('contacts'), icon: Contact },
        { id: 'bulk-message', label: t('bulkMessage'), icon: Mails },
      ]
    },
    {
      id: 'messages',
      label: t('messageManagement') || 'Message Management',
      icon: MessageSquare,
      items: [
        { id: 'message-templates', label: t('messageTemplates'), icon: MessageSquare },
        { id: 'media-library', label: t('mediaLibraryTitle'), icon: Image },
        { id: 'call-logs', label: t('callLogs'), icon: PhoneCall },
      ]
    },
    {
      id: 'analytics',
      label: t('dataAnalytics') || 'Data Analytics',
      icon: BarChart3,
      items: [
        { id: 'stats-history', label: t('statsHistory'), icon: BarChart3 },
        { id: 'message-stats', label: t('messageStats'), icon: TrendingUp },
      ]
    },
    {
      id: 'smart',
      label: t('smartTools') || 'Smart Tools',
      icon: Brain,
      items: [
        { id: 'knowledge-base', label: t('knowledgeBase'), icon: Book },
        { id: 'todolist', label: t('todoList'), icon: ListTodo },
        { id: 'workflow', label: t('workflows'), icon: Workflow },
        { id: 'message-forwarding', label: t('messageForwarding'), icon: Forward },
        { id: 'ai-analysis', label: t('aiAnalysis'), icon: Brain },
      ]
    },
    {
      id: 'system',
      label: t('systemSettings') || 'System Settings',
      icon: Settings,
      items: [
        { id: 'credentials', label: t('credentials'), icon: KeyRound },
        { id: 'plugins', label: t('plugins'), icon: Puzzle },
        { id: 'settings', label: t('settings'), icon: Settings },
      ]
    },
  ];

  const isCurrentAllowed = pagePermissions[currentPage] !== false; // default allow if not explicitly false

  // Toggle menu expansion
  const toggleMenu = (menuId) => {
    setExpandedMenus(prev => {
      const newSet = new Set(prev);
      if (newSet.has(menuId)) {
        newSet.delete(menuId);
      } else {
        newSet.add(menuId);
      }
      return newSet;
    });
  };

  // Handle hover for collapsed sidebar popup menu
  const handleHoverMenu = (menuId, event) => {
    // Only enable hover popup when sidebar is collapsed
    if (!isSidebarCollapsed) return;

    // Clear existing timer
    if (hoverTimer) {
      clearTimeout(hoverTimer);
    }

    // Calculate popup position immediately
    const target = event?.currentTarget;
    if (!target) return;

    const rect = target.getBoundingClientRect();
    setPopupPosition({
      top: rect.top,
      right: window.innerWidth - rect.left
    });

    // Show popup immediately (no delay)
    setHoveredMenuGroup(menuId);
  };

  const handleLeaveMenu = () => {
    // Clear hover timer and close popup
    if (hoverTimer) {
      clearTimeout(hoverTimer);
      setHoverTimer(null);
    }
    setHoveredMenuGroup(null);
  };

  const handleSubmenuClick = (pageId) => {
    onPageChange(pageId);
    setHoveredMenuGroup(null); // Close popup after navigation
  };

  // Check if a submenu item belongs to a group
  const findGroupForPage = (pageId) => {
    for (const group of menuGroups) {
      if (group.items.some(item => item.id === pageId)) {
        return group.id;
      }
    }
    return null;
  };

  // Auto-expand parent menu when accessing a submenu item
  useEffect(() => {
    if (currentPage) {
      const parentGroupId = findGroupForPage(currentPage);
      if (parentGroupId && !expandedMenus.has(parentGroupId)) {
        setExpandedMenus(prev => new Set([...prev, parentGroupId]));
      }
    }
  }, [currentPage]);

  // Cleanup hover timer on unmount
  useEffect(() => {
    return () => {
      if (hoverTimer) {
        clearTimeout(hoverTimer);
      }
    };
  }, [hoverTimer]);

  return (
    <div className="flex h-screen bg-gray-50 dark:bg-gray-900">
      {/* Global API Error Toast */}
      <ApiErrorToast />

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden relative">
        {children}
        {/* Permission overlay only for page content (sidebar remains usable) */}
        {!isCurrentAllowed && (
          <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px] z-50 flex items-center justify-center">
            <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6 max-w-sm mx-4 text-center border border-gray-200 dark:border-gray-700">
              <div className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">{t('noPermissionTitle')}</div>
              <div className="text-sm text-gray-600 dark:text-gray-300">{t('noPermissionDesc')}</div>
            </div>
          </div>
        )}
      </div>

      {/* Sidebar */}
      <div className={`${isSidebarCollapsed ? 'w-16' : 'w-50'} bg-white dark:bg-gray-800 border-l border-gray-200 dark:border-gray-700 flex flex-col transition-all duration-300 ease-in-out relative z-10`}>
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-gray-700">
          <div className={`flex items-center space-x-2 ${isSidebarCollapsed ? 'justify-center' : ''}`}>
            <div className="w-8 h-8 bg-wa-green rounded-full flex items-center justify-center flex-shrink-0">
              <span className="text-white text-sm font-bold">WA+</span>
            </div>
            {!isSidebarCollapsed && (
              <span className="font-semibold text-gray-900 dark:text-gray-100">WA Pro</span>
            )}
          </div>
          <div className="flex items-center space-x-1">
            <button
              onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
              title={isSidebarCollapsed ? t('expand') : t('collapse')}
            >
              {isSidebarCollapsed ? (
                <ChevronLeft size={16} className="text-gray-500 dark:text-gray-400" />
              ) : (
                <ChevronRight size={16} className="text-gray-500 dark:text-gray-400" />
              )}
            </button>
            {!isSidebarCollapsed && (
              <button
                onClick={onClose}
                className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
                title={t('close')}
              >
                <X size={16} className="text-gray-500 dark:text-gray-400" />
              </button>
            )}
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 py-4 overflow-y-auto overflow-x-visible">
          <ul className="space-y-1">
            {menuGroups.map((group) => {
              const GroupIcon = group.icon;
              const isGroupExpanded = expandedMenus.has(group.id);
              const hasActiveSubmenu = group.items.some(item => currentPage === item.id);
              const isHovered = hoveredMenuGroup === group.id;

              return (
                <li
                  key={group.id}
                  onMouseEnter={(e) => handleHoverMenu(group.id, e)}
                  onMouseLeave={handleLeaveMenu}
                  className="relative"
                >
                  {/* Main menu item */}
                  <button
                    onClick={() => {
                      if (isSidebarCollapsed) {
                        // In collapsed mode, click expands sidebar and menu
                        setIsSidebarCollapsed(false);
                        setTimeout(() => {
                          setExpandedMenus(prev => new Set([...prev, group.id]));
                        }, 100);
                      } else {
                        toggleMenu(group.id);
                      }
                    }}
                    className={`w-full nav-item relative group flex items-center px-3 py-2.5 rounded-lg transition-all duration-200 ${
                      hasActiveSubmenu
                        ? 'bg-wa-green/10 text-wa-green font-medium'
                        : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                    } ${isSidebarCollapsed ? 'justify-center px-2' : ''}`}
                    title={isSidebarCollapsed ? group.label : ''}
                  >
                    <GroupIcon size={18} className={`flex-shrink-0 ${isSidebarCollapsed ? '' : 'mr-3'}`} />
                    {!isSidebarCollapsed && (
                      <>
                        <span className="flex-1 text-left font-medium text-sm">
                          {group.label}
                        </span>
                        <ChevronRight
                          size={16}
                          className={`transition-transform duration-200 ${isGroupExpanded ? 'rotate-90' : ''}`}
                        />
                      </>
                    )}
                  </button>

                  {/* Hover popup menu for collapsed sidebar */}
                  {isSidebarCollapsed && isHovered && popupPosition && createPortal(
                    <div
                      className="bg-white dark:bg-gray-800 rounded-lg shadow-xl border border-gray-200 dark:border-gray-700 py-2 min-w-[200px]"
                      style={{
                        position: 'fixed',
                        top: `${popupPosition.top}px`,
                        right: `${popupPosition.right}px`,
                        transform: 'translateX(0.5rem)',
                        zIndex: 9999
                      }}
                      onMouseEnter={() => {
                        // Keep open when hovering over the popup itself
                        if (hoverTimer) {
                          clearTimeout(hoverTimer);
                          setHoverTimer(null);
                        }
                      }}
                      onMouseLeave={handleLeaveMenu}
                    >
                      <div className="px-3 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700 mb-1">
                        {group.label}
                      </div>
                      {group.items.map((item) => {
                        const ItemIcon = item.icon;
                        const isActive = currentPage === item.id;
                        const isAllowed = pagePermissions[item.id] !== false;

                        return (
                          <button
                            key={item.id}
                            onClick={() => isAllowed && handleSubmenuClick(item.id)}
                            disabled={!isAllowed}
                            className={`w-full text-left px-3 py-2 rounded-md transition-colors flex items-center ${
                              isActive
                                ? 'bg-wa-green text-white'
                                : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                            } ${!isAllowed ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                            title={!isAllowed ? 'No permission' : item.label}
                          >
                            <ItemIcon size={16} className="flex-shrink-0 mr-2" />
                            <span className="text-sm">{item.label}</span>
                          </button>
                        );
                      })}
                    </div>,
                    document.body
                  )}

                  {/* Submenu items */}
                  {!isSidebarCollapsed && isGroupExpanded && (
                    <ul className="mt-1 ml-4 space-y-1">
                      {group.items.map((item) => {
                        const ItemIcon = item.icon;
                        const isActive = currentPage === item.id;
                        const isAllowed = pagePermissions[item.id] !== false;
                        const isContacts = item.id === 'contacts';
                        const showLoadingIcon = isContacts && isContactsSyncing;
                        const isTodo = item.id === 'todolist';

                        const isWarn = badgeCounts.overdueCount > 0;
                        let showCount = '';
                        if (isTodo) {
                          if (isWarn) {
                            if(badgeCounts.overdueCount < badgeCounts.pendingCount) {
                              showCount = `${badgeCounts.overdueCount}/${badgeCounts.pendingCount}`;
                            } else {
                              showCount = `${badgeCounts.overdueCount}`;
                            }
                          } else if(badgeCounts.pendingCount > 0) {
                            showCount = `${badgeCounts.pendingCount}`;
                          }
                        }

                        return (
                          <li key={item.id}>
                            <button
                              onClick={() => isAllowed && onPageChange(item.id)}
                              disabled={!isAllowed}
                              className={`w-full nav-item relative group flex items-center px-3 py-2 rounded-lg transition-all duration-200 ${
                                isActive
                                  ? 'bg-wa-green/20 text-wa-green font-medium'
                                  : 'text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700/50'
                              } ${!isAllowed ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                              title={!isAllowed ? 'No permission' : item.label}
                            >
                              <ItemIcon size={16} className="flex-shrink-0 mr-2" />
                              <span className="flex-1 text-left text-sm">
                                {item.label}
                              </span>
                              {/* Loading icon for contacts */}
                              {showLoadingIcon && (
                                <Loader2 size={14} className="animate-spin text-blue-500" />
                              )}
                              {/* Todo badge */}
                              {isTodo && showCount !== '' && (
                                <span className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-xs font-medium ${
                                  isActive
                                    ? 'bg-wa-green/20 text-wa-green'
                                    : isWarn
                                      ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                                      : 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                                }`}>
                                  {showCount}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Footer */}
        {!isSidebarCollapsed && (
          <div className="p-4 border-t border-gray-200 dark:border-gray-700">
            <div className="text-xs text-gray-500 dark:text-gray-400 text-center">
              <p>{t('version')} {versionInfo.version} </p>
              <p>{versionInfo.environment}</p>
              <p>{versionInfo.buildTime}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Layout;
