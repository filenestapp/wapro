import React, { useEffect, useRef, useState } from 'react';
import { debugLogger } from '../utils/debug';
import {
  Sun,
  Users,
  Send,
  BookOpen,
  Zap,
  BarChart3,
  Settings,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Loader2,
} from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import { GetTodoBadgeCount } from '../utils/functions';
import ApiErrorToast from './ui/ApiErrorToast';
import { loadVersionInfo } from '../utils/common';
import { postMessageToHost } from '../utils/desktopPanelBridge';
import {
  NAV_GROUPS,
  SETTINGS_GROUP,
  findGroupForPage,
  isPageAllowed,
  pickGroupPage,
} from './navGroups';

const GROUP_ICONS = {
  today: Sun,
  contacts: Users,
  bulk: Send,
  library: BookOpen,
  automation: Zap,
  reports: BarChart3,
  settings: Settings,
};

function todoBadgeText({ pendingCount, overdueCount }) {
  if (overdueCount > 0) {
    return overdueCount < pendingCount ? `${overdueCount}/${pendingCount}` : `${overdueCount}`;
  }
  return pendingCount > 0 ? `${pendingCount}` : '';
}

const Layout = ({ children, currentPage, onPageChange, onClose, pagePermissions = {} }) => {
  const { t } = useTranslation();
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [badgeCounts, setBadgeCounts] = useState({ pendingCount: 0, overdueCount: 0 });
  const [versionInfo, setVersionInfo] = useState({});
  const [isContactsSyncing, setIsContactsSyncing] = useState(false);
  // Last page visited in each group, so returning to a group reopens the same tab.
  const lastVisitedRef = useRef({});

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
    loadVersionInfo().then((info) => {
      if (mounted) setVersionInfo(info);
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
        // Store pending contact data for Contacts page to pick up
        window.__pendingContactSettings = { contactId, customData };
        onPageChange('contacts');
      }
    };
    window.addEventListener('navigateToContact', handleNavigateToContact);

    // Listen for contacts sync status
    const handleContactsSyncStatus = (event) => {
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

  const activeGroup = findGroupForPage(currentPage);

  useEffect(() => {
    if (activeGroup) lastVisitedRef.current[activeGroup.id] = currentPage;
  }, [activeGroup, currentPage]);

  const isCurrentAllowed = isPageAllowed(pagePermissions, currentPage);
  const todoText = todoBadgeText(badgeCounts);
  const todoIsLate = badgeCounts.overdueCount > 0;

  const openGroup = (group) => {
    const page = pickGroupPage(group, pagePermissions, lastVisitedRef.current[group.id]);
    if (page) onPageChange(page);
  };

  const renderNavItem = (group) => {
    const Icon = GROUP_ICONS[group.id] || Settings;
    const isActive = activeGroup?.id === group.id;
    const isAllowed = group.pages.some((p) => isPageAllowed(pagePermissions, p.id));
    const label = t(group.labelKey);
    const showTodo = group.id === 'today' && todoText !== '';
    const showSync = group.id === 'contacts' && isContactsSyncing;

    return (
      <li key={group.id}>
        <button
          type="button"
          onClick={() => isAllowed && openGroup(group)}
          disabled={!isAllowed}
          aria-current={isActive ? 'page' : undefined}
          title={isSidebarCollapsed || !isAllowed ? (isAllowed ? label : t('noPermissionTitle')) : undefined}
          className={`w-full flex items-center gap-3 rounded-lg text-sm transition-colors ${
            isSidebarCollapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2'
          } ${
            isActive
              ? 'bg-[#F3F0FF] text-[#4A2BC9] font-semibold dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
              : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700/60'
          } ${!isAllowed ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5B3BEA]`}
        >
          <span className="relative flex-shrink-0">
            <Icon size={18} aria-hidden="true" />
            {isSidebarCollapsed && showTodo && (
              <span className={`absolute -top-1.5 -right-2 w-2 h-2 rounded-full ${todoIsLate ? 'bg-red-500' : 'bg-[#FFCB47]'}`} />
            )}
          </span>
          {!isSidebarCollapsed && <span className="flex-1 text-left">{label}</span>}
          {!isSidebarCollapsed && showSync && (
            <Loader2 size={14} className="animate-spin text-gray-400" aria-label={t('syncingContacts')} />
          )}
          {!isSidebarCollapsed && showTodo && (
            <span
              className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-xs font-semibold ${
                todoIsLate
                  ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                  : 'bg-[#FFCB47] text-[#16132B]'
              }`}
            >
              {todoText}
            </span>
          )}
        </button>
      </li>
    );
  };

  const tabs = activeGroup && activeGroup.pages.length > 1 ? activeGroup.pages : null;

  return (
    <div className="flex h-screen bg-gray-50 dark:bg-gray-900">
      {/* Global API Error Toast */}
      <ApiErrorToast />

      {/* Sidebar */}
      <nav
        aria-label="WA Pro"
        className={`${isSidebarCollapsed ? 'w-16' : 'w-52'} flex-shrink-0 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 flex flex-col transition-[width] duration-200 ease-out relative z-10`}
      >
        <div className={`flex items-center h-14 border-b border-gray-200 dark:border-gray-700 ${isSidebarCollapsed ? 'justify-center' : 'justify-between px-4'}`}>
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#5B3BEA] flex items-center justify-center flex-shrink-0" title={versionInfo.version ? `WA Pro ${versionInfo.version}` : 'WA Pro'}>
              <span className="text-white text-[11px] font-bold">WA</span>
            </div>
            {!isSidebarCollapsed && <span className="font-semibold text-gray-900 dark:text-gray-100 truncate">WA Pro</span>}
          </div>
          {!isSidebarCollapsed && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
              title={t('close')}
              aria-label={t('close')}
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-3">
          <ul className="space-y-0.5">{NAV_GROUPS.map(renderNavItem)}</ul>
        </div>

        <div className="px-2 py-3 border-t border-gray-200 dark:border-gray-700 space-y-0.5">
          <ul>{renderNavItem(SETTINGS_GROUP)}</ul>
          <button
            type="button"
            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
            className={`w-full flex items-center gap-3 rounded-lg text-xs text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700/60 ${isSidebarCollapsed ? 'justify-center py-2' : 'px-3 py-2'}`}
            title={isSidebarCollapsed ? t('expand') : t('collapse')}
            aria-label={isSidebarCollapsed ? t('expand') : t('collapse')}
          >
            {isSidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            {!isSidebarCollapsed && <span>{t('collapse')}</span>}
          </button>
        </div>
      </nav>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden relative">
        {tabs && (
          <div role="tablist" aria-label={t(activeGroup.labelKey)} className="flex items-center gap-1 px-4 h-11 flex-shrink-0 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
            {tabs.map((page) => {
              const isActive = page.id === currentPage;
              const allowed = isPageAllowed(pagePermissions, page.id);
              return (
                <button
                  key={page.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  disabled={!allowed}
                  onClick={() => allowed && onPageChange(page.id)}
                  title={allowed ? undefined : t('noPermissionTitle')}
                  className={`relative h-11 px-3 text-sm transition-colors ${
                    isActive
                      ? 'text-[#4A2BC9] font-semibold dark:text-[#B9A8FF]'
                      : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
                  } ${!allowed ? 'opacity-40 cursor-not-allowed' : ''}`}
                >
                  {t(page.labelKey)}
                  {page.id === 'todolist' && todoText !== '' && (
                    <span className={`ml-1.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-semibold ${todoIsLate ? 'bg-red-100 text-red-700' : 'bg-[#FFCB47] text-[#16132B]'}`}>
                      {todoText}
                    </span>
                  )}
                  {isActive && <span className="absolute left-3 right-3 bottom-0 h-0.5 rounded-full bg-[#5B3BEA] dark:bg-[#B9A8FF]" />}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex-1 flex flex-col overflow-hidden relative">
          {children}
          {/* Permission overlay only for page content (navigation remains usable) */}
          {!isCurrentAllowed && (
            <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px] z-50 flex items-center justify-center">
              <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6 max-w-sm mx-4 text-center border border-gray-200 dark:border-gray-700">
                <div className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">{t('noPermissionTitle')}</div>
                <div className="text-sm text-gray-600 dark:text-gray-300">{t('noPermissionDesc')}</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Layout;
