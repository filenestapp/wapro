import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { debugLogger } from '../utils/debug';
import {
  Sun,
  Moon,
  Monitor,
  Users,
  Send,
  BookOpen,
  Zap,
  BarChart3,
  Building2,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Loader2,
  Crown,
  Sparkles,
  LogOut,
  UserCircle,
  Lock,
  MailCheck,
} from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import AccessAction from './billing/AccessAction';
import { accessReason, reasonCopy } from './billing/accessReason';
import { useTheme } from '../hooks/useTheme';
import { useExtensionPermissions } from '../contexts/ExtensionPermissionContext';
import { InterfaceLanguageSelector } from './ui/LanguageSelector';
import { attachHoverTips } from './ui/hoverTip';
import { GetTodoBadgeCount } from '../utils/functions';
import AccountCover from './AccountCover';
import ConnectionBanner from './ConnectionBanner';
import NewDatabaseNotice from './NewDatabaseNotice';
import { useCover } from '../hooks/useAccess';
import ApiErrorToast from './ui/ApiErrorToast';
import AuthModal from './billing/AuthModal';
import UpgradeModal from './billing/UpgradeModal';
import AccountEmailModal from './billing/AccountEmailModal';
import { authService } from '../services/authService';
import AccountCenter, { planLabel, storageUsage, usageCount } from './billing/AccountCenter';
import { useAccountCenter } from './billing/AccountCenterSession';
import { loadVersionInfo } from '../utils/common';
import { postMessageToHost } from '../utils/desktopPanelBridge';
import {
  NAV_GROUPS,
  SETTINGS_GROUP,
  WORKSPACE_GROUP,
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
  workspace: Building2,
};

function todoBadgeText({ pendingCount, overdueCount }) {
  if (overdueCount > 0) {
    return overdueCount < pendingCount ? `${overdueCount}/${pendingCount}` : `${overdueCount}`;
  }
  return pendingCount > 0 ? `${pendingCount}` : '';
}

const Layout = ({ children, currentPage, onPageChange, onClose, pagePermissions = {} }) => {
  const { t } = useTranslation();
  const { theme, changeTheme } = useTheme();
  const { hasOperation } = useExtensionPermissions();
  const canUpdateSettings = isPageAllowed(pagePermissions, 'settings') && hasOperation('settings:update');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [badgeCounts, setBadgeCounts] = useState({ pendingCount: 0, overdueCount: 0 });
  const [versionInfo, setVersionInfo] = useState({});
  const [isContactsSyncing, setIsContactsSyncing] = useState(false);
  const account = useAccountCenter();
  const cover = useCover();
  const subscription = account.session?.snapshot;
  const isAuthenticated = Boolean(account.session);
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
      const { contactId } = event.detail || {};
      if (contactId && onPageChange) {
        // Store pending contact data for Contacts page to pick up
        window.__pendingContactSettings = { contactId };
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

  // The button that collapses the menu and the logo that expands it replace each other: keep the focus.
  const toggleRef = useRef(null);
  const toggledRef = useRef(false);
  const toggleSidebar = () => {
    toggledRef.current = true;
    setIsSidebarCollapsed((collapsed) => !collapsed);
  };
  useLayoutEffect(() => {
    if (toggledRef.current) toggleRef.current?.focus();
    toggledRef.current = false;
  }, [isSidebarCollapsed]);

  const rootRef = useRef(null);
  // The panel has no close button. From the menu, Escape leaves it, but an open editor or
  // dialog comes first and handles the key itself.
  const leaveWithEscape = (event) => {
    if (event.key === 'Escape' && !rootRef.current.querySelector('aside, dialog[open], [role="dialog"], .fixed.inset-0')) onClose?.();
  };
  useEffect(() => attachHoverTips(rootRef.current), []);

  const activeGroup = findGroupForPage(currentPage);
  const tabListRef = useRef(null);
  useLayoutEffect(() => {
    // Keep the open tab in view when the bar is too narrow for all of them, also
    // while the menu expands. Centred, so that the tabs next to it stay reachable.
    const bar = tabListRef.current;
    if (!bar) return undefined;
    const reveal = () => bar.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    reveal();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(reveal);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [currentPage]);
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);
  const reasonFor = (id, pageOnly = false) =>
    accessReason(id, subscription, isAuthenticated, authService.getState?.(), online, pageOnly);
  const reasonText = (id, pageOnly) => t(reasonCopy[reasonFor(id, pageOnly)][0]);
  const explain = (feature, pageOnly = false) => {
    // Contacts and Settings share an ID with their first tab.
    const target = pageOnly && feature === activeGroup?.id ? { pageOnly: true } : {};
    openUpgradeModal({ code: 'UPGRADE_REQUIRED', feature, ...target });
  };

  useEffect(() => {
    if (activeGroup) lastVisitedRef.current[activeGroup.id] = currentPage;
  }, [activeGroup, currentPage]);

  const onBusiness = isAuthenticated && account.effectivePlan === 'business';
  const menuGroups = onBusiness ? [...NAV_GROUPS, WORKSPACE_GROUP] : NAV_GROUPS;
  // Workspace pages have no place in the menu of another plan. While the plan of a
  // signed-in account is unknown, also offline, an open page stays, with what was typed in it.
  const planUnknown = isAuthenticated && (!account.effectivePlan || account.offlineAccess);
  const leavesWorkspace = activeGroup === WORKSPACE_GROUP && !onBusiness && !planUnknown;
  const menuRef = useRef(null);
  const contentRef = useRef(null);
  useEffect(() => {
    if (!leavesWorkspace) return;
    const focused = document.activeElement;
    // The page may already be gone, together with the focus in it.
    const lost = focused === document.body && document.hasFocus();
    if (lost || contentRef.current?.contains(focused) || tabListRef.current?.contains(focused)) {
      menuRef.current?.querySelector('button')?.focus();
    }
    onPageChange('dashboard');
  }, [leavesWorkspace, onPageChange]);

  const isCurrentAllowed = isPageAllowed(pagePermissions, currentPage);
  const todoText = todoBadgeText(badgeCounts);
  const todoIsLate = badgeCounts.overdueCount > 0;

  const openGroup = (group) => {
    const page = pickGroupPage(group, pagePermissions, lastVisitedRef.current[group.id]);
    if (page) onPageChange(page);
  };

  const rowClass = `w-full flex items-center gap-3 rounded-lg text-sm transition-colors cursor-pointer
    focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5B3BEA]
    ${isSidebarCollapsed ? 'justify-center px-0' : 'px-3'} py-2`;
  const idleClass = 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700/60';
  const activeClass = 'bg-[#F3F0FF] text-[#4A2BC9] font-semibold dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]';
  // Settings, language and theme at the right end of the top bar.
  const topControlClass = `relative inline-flex h-8 min-w-8 items-center justify-center rounded-lg text-sm transition-colors
    focus-visible:outline focus-visible:outline-2 focus-visible:outline-wa-green disabled:opacity-60 disabled:cursor-not-allowed`;
  const ThemeIcon = { light: Sun, dark: Moon, system: Monitor }[theme] || Monitor;
  const themeLabel = `${t('theme')} — ${t(`spTheme_${theme}`)}`;

  const renderNavItem = (group) => {
    const Icon = GROUP_ICONS[group.id];
    const isActive = activeGroup?.id === group.id;
    const isAllowed = group.pages.some((p) => isPageAllowed(pagePermissions, p.id));
    const label = t(group.labelKey);
    const pages = group.pages.map((page) => t(page.labelKey)).join(' · ');
    const showTodo = group.id === 'today' && todoText !== '';
    const showSync = group.id === 'contacts' && isContactsSyncing;

    return (
      <li key={group.id}>
        <button
          type="button"
          onClick={() => (isAllowed ? openGroup(group) : explain(group.id))}
          aria-current={isActive ? 'page' : undefined}
          data-wa-pro-tip={!isAllowed ? reasonText(group.id) : isSidebarCollapsed ? `${label} — ${pages}` : pages}
          aria-description={!isAllowed ? reasonText(group.id) : undefined}
          aria-label={isSidebarCollapsed ? label : undefined}
          className={`${rowClass} ${isSidebarCollapsed ? 'min-h-10' : ''} ${isActive
            ? activeClass
            : idleClass
          } ${!isAllowed ? 'opacity-60 hover:opacity-90' : ''}`}
        >
          <span className="relative flex-shrink-0">
            <Icon size={18} aria-hidden="true" />
            {isSidebarCollapsed && showTodo && (
              <span className={`absolute -top-1.5 -right-2 w-2 h-2 rounded-full ${todoIsLate ? 'bg-red-500' : 'bg-[#FFCB47]'}`} />
            )}
          </span>
          {!isSidebarCollapsed && <span className="flex-1 text-left">{label}</span>}
          {!isSidebarCollapsed && !isAllowed && (
            <Lock size={13} className="text-gray-400 dark:text-gray-500 flex-shrink-0" aria-hidden="true" />
          )}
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

  const settingsActive = activeGroup === SETTINGS_GROUP;
  const settingsAllowed = SETTINGS_GROUP.pages.some((page) => isPageAllowed(pagePermissions, page.id));
  const tabs = activeGroup && activeGroup.pages.length > 1 ? activeGroup.pages : null;

  const openAuthModal = (mode = 'login') => {
    window.dispatchEvent(new CustomEvent('billing:open-auth', { detail: { mode } }));
  };

  const openUpgradeModal = (detail = {}) => {
    window.dispatchEvent(new CustomEvent('billing:open-upgrade', { detail }));
  };

  const { effectivePlan, managePlan } = account;
  // Only the owner can pay (contract §4.2). Without a known role the server decides.
  const ownsPlan = (!account.session?.role || account.session.role === 'owner') && !subscription?.seatOverLimit;
  const planBadgeLabel = planLabel(t, effectivePlan);
  const trialDaysLeft = (() => {
    if (subscription?.status !== 'trialing' || !subscription?.trialEndsAt) return null;
    const diffMs = new Date(subscription.trialEndsAt).getTime() - Date.now();
    if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
    return Math.max(1, Math.ceil(diffMs / 86_400_000));
  })();
  const storage = storageUsage(subscription);
  const creditsRemaining = usageCount(subscription?.aiCreditsRemaining);
  const creditsLimit = usageCount(subscription?.aiCreditsLimit);
  const creditsPercent = creditsLimit > 0 && creditsRemaining !== null
    ? Math.min(100, Math.round((creditsRemaining / creditsLimit) * 100)) : null;

  return (
    <div ref={rootRef} className="flex h-screen bg-gray-50 dark:bg-gray-900">
      {/* Global API Error Toast & Billing Modals */}
      <ApiErrorToast />
      <AuthModal />
      <UpgradeModal subscription={subscription} pagePermissions={pagePermissions} reasonFor={reasonFor} />
      <AccountEmailModal />
      {account.open && isAuthenticated && !cover && <AccountCenter account={account} onPlan={openUpgradeModal} />}

      {/* The dialogs above stay in their place, with what was typed in them. */}
      {cover ? <AccountCover cover={cover} mayBuySeats={ownsPlan} onClose={onClose} /> : <>
      {/* Sidebar */}
      <nav
        aria-label="WA Pro"
        onKeyDown={leaveWithEscape}
        className={`${isSidebarCollapsed ? 'w-16' : 'w-52'} flex-shrink-0 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 flex flex-col transition-[width] duration-200 ease-out relative z-10`}
      >
        <div className={`flex shrink-0 items-center h-12 border-b border-gray-200 dark:border-gray-700 ${isSidebarCollapsed ? 'justify-center' : 'justify-between pl-4 pr-2'}`}>
          {isSidebarCollapsed ? (
            <button
              type="button"
              ref={toggleRef}
              onClick={toggleSidebar}
              aria-expanded={false}
              aria-label={t('expand')}
              data-wa-pro-tip={t('expand')}
              className="group relative flex h-10 w-10 items-center justify-center rounded-lg hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-wa-green dark:hover:bg-gray-700"
            >
              <img src="../assets/icon.svg" alt="" className="h-7 w-7 transition-opacity group-hover:opacity-0 group-focus-visible:opacity-0" />
              <PanelLeftOpen size={18} aria-hidden="true" className="absolute text-gray-600 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 dark:text-gray-300" />
            </button>
          ) : (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <img src="../assets/icon.svg" alt="" className="w-7 h-7 flex-shrink-0" title={versionInfo?.version ? `WA Pro ${versionInfo.version}` : 'WA Pro'} />
                <span className="font-semibold text-gray-900 dark:text-gray-100 truncate">WA Pro</span>
              </div>
              <button
                type="button"
                ref={toggleRef}
                onClick={toggleSidebar}
                aria-expanded
                aria-label={t('collapse')}
                data-wa-pro-tip={t('collapse')}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-wa-green dark:text-gray-400 dark:hover:bg-gray-700"
              >
                <PanelLeftClose size={18} aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <ul ref={menuRef} className="flex-1 space-y-0.5 px-2 py-3">{menuGroups.map(renderNavItem)}</ul>

          <div className="px-2 py-1.5 border-t border-gray-200 dark:border-gray-700 space-y-2">
            {isSidebarCollapsed && isAuthenticated && subscription?.emailVerificationRequired && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('billing:open-account-email'))}
                data-wa-pro-tip={t('accountEmailVerifyCta')}
                aria-label={t('accountEmailVerifyCta')}
                className="w-full flex items-center justify-center py-2 rounded-lg border border-[#5B3BEA] text-[#5B3BEA] hover:bg-[#F3F0FF] dark:text-[#B9A8FF] dark:border-[#7C63F7] dark:hover:bg-gray-700 transition-colors"
              >
                <MailCheck size={16} />
              </button>
            )}
            {!isAuthenticated ? (
              <button
                type="button"
                onClick={() => openAuthModal('register')}
                data-wa-pro-tip={isSidebarCollapsed ? t('billingSignInCta') : undefined}
                aria-label={t('billingSignInCta')}
                className={`${rowClass} bg-[#5B3BEA] hover:bg-[#4A2BC9] text-white`}
              >
                <Sparkles size={16} aria-hidden="true" className="shrink-0" />
                {!isSidebarCollapsed && t('billingSignInCta')}
              </button>
            ) : (
              <div className={isSidebarCollapsed ? '' : 'rounded-xl border border-[#5B3BEA]/20 bg-[#FAF9FF] dark:bg-[#7C63F7]/10 dark:border-[#7C63F7]/30 p-2 space-y-1'}>
                <button
                  type="button"
                  onClick={account.show}
                  aria-haspopup="dialog"
                  aria-label={t('accountCenterTitle')}
                  data-wa-pro-tip={isSidebarCollapsed ? t('accountCenterTitle') : undefined}
                  className="w-full flex items-center justify-center gap-2 rounded-lg p-1.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-wa-green bg-[#F3F0FF] text-[#4A2BC9] hover:bg-[#E7E0FF] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF] dark:hover:bg-gray-700"
                >
                  <UserCircle size={17} aria-hidden="true" />
                  {!isSidebarCollapsed && t('accountCenterTitle')}
                </button>
                {!isSidebarCollapsed && <>
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Crown size={13} className="text-[#5B3BEA] dark:text-[#B9A8FF] flex-shrink-0" />
                      <span className="text-xs font-semibold text-[#16132B] dark:text-gray-100 truncate">
                        {planBadgeLabel}
                      </span>
                    </div>
                    {trialDaysLeft !== null && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#F3F0FF] text-[#4A2BC9] dark:bg-[#7C63F7]/30 dark:text-[#B9A8FF]">
                        {t('billingTrialBadge', { days: trialDaysLeft })}
                      </span>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] text-gray-600 dark:text-gray-300 mb-1">
                      <span>{t('billingCreditsLabel')}</span>
                      <span className="font-medium tabular-nums">
                        {creditsRemaining !== null && creditsLimit !== null
                          ? t('billingCreditsCount', { remaining: creditsRemaining, limit: creditsLimit })
                          : t('accountCenterUnavailable')}
                      </span>
                    </div>
                    {creditsPercent !== null && <div className="h-1.5 w-full rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#5B3BEA] dark:bg-[#7C63F7] transition-all"
                        style={{ width: `${creditsPercent}%` }}
                      />
                    </div>}
                  </div>

                  {storage && <div>
                    <div className="flex items-center justify-between text-[11px] text-gray-600 dark:text-gray-300 mb-1">
                      <span>{t('billingStorageLabel')}</span>
                      <span className="font-medium tabular-nums">{storage.text}</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${storage.percent === 100 ? 'bg-[#B42318]' : 'bg-[#5B3BEA] dark:bg-[#7C63F7]'}`}
                        style={{ width: `${storage.percent}%` }}
                      />
                    </div>
                  </div>}

                  {subscription?.emailVerificationRequired && (
                    <button
                      type="button"
                      onClick={() => window.dispatchEvent(new CustomEvent('billing:open-account-email'))}
                      className="w-full rounded-lg border border-[#5B3BEA] px-2.5 py-1.5 text-[11px] font-semibold text-[#5B3BEA] hover:bg-[#F3F0FF] dark:text-[#B9A8FF] dark:border-[#7C63F7] dark:hover:bg-gray-700 transition-colors"
                    >
                      {t('accountEmailVerifyCta')}
                    </button>
                  )}

                  <div className="flex items-center gap-1.5">
                    {ownsPlan ? (
                      <button
                        type="button"
                        onClick={() => openUpgradeModal()}
                        className="flex-1 rounded-lg bg-[#5B3BEA] hover:bg-[#4A2BC9] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors"
                      >
                        {managePlan ? t('billingManageCta') : t('billingUpgradeCta')}
                      </button>
                    ) : <span className="flex-1" />}
                    <button
                      type="button"
                      onClick={() => authService.logout()}
                      data-wa-pro-tip={t('billingSignOut')}
                      aria-label={t('billingSignOut')}
                      className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200/70 dark:text-gray-400 dark:hover:bg-gray-700"
                    >
                      <LogOut size={13} />
                    </button>
                  </div>
                </>}
              </div>
            )}
          </div>
        </div>
      </nav>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden relative">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-gray-200 bg-white px-4 max-sm:gap-1 max-sm:px-1 dark:border-gray-700 dark:bg-gray-800">
          {tabs && (
            <div role="tablist" aria-label={t(activeGroup.labelKey)} ref={tabListRef} className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden wa-pro-no-scrollbar">
              {tabs.map((page) => {
                const isActive = page.id === currentPage;
                const allowed = isPageAllowed(pagePermissions, page.id);
                return (
                  <button
                    key={page.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => (allowed ? onPageChange(page.id) : explain(page.id, true))}
                    data-wa-pro-tip={allowed ? undefined : reasonText(page.id, true)}
                    data-wa-pro-tip-side="bottom"
                    aria-description={allowed ? undefined : reasonText(page.id, true)}
                    className={`relative shrink-0 whitespace-nowrap h-full px-3 max-sm:px-1.5 text-sm max-sm:text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'text-[#4A2BC9] font-semibold dark:text-[#B9A8FF]'
                        : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
                    } ${!allowed ? 'opacity-60 hover:opacity-90' : ''}`}
                  >
                    {t(page.labelKey)}
                    {!allowed && (
                      <Lock size={12} className="inline-block ml-1 opacity-70" aria-hidden="true" />
                    )}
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
          <div className="ml-auto flex shrink-0 items-center gap-1 max-sm:gap-0">
            <InterfaceLanguageSelector
              compact
              disabled={!canUpdateSettings}
              className={`${topControlClass} ${idleClass} px-1.5 max-sm:px-1 max-sm:text-xs`}
            />
            <label
              data-wa-pro-tip={themeLabel}
              data-wa-pro-tip-side="bottom"
              className={`${topControlClass} ${idleClass} focus-within:ring-2 focus-within:ring-wa-green ${!canUpdateSettings ? 'opacity-60' : ''}`}
            >
              <ThemeIcon size={18} className="shrink-0" aria-hidden="true" />
              <select
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed disabled:pointer-events-none"
                aria-label={t('theme')}
                value={theme}
                disabled={!canUpdateSettings}
                onChange={event => changeTheme(event.target.value)}
              >
                {['light', 'dark', 'system'].map(option => (
                  <option key={option} value={option}>{t(`spTheme_${option}`)}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => (settingsAllowed ? openGroup(SETTINGS_GROUP) : explain(SETTINGS_GROUP.id))}
              aria-current={settingsActive ? 'page' : undefined}
              aria-label={t(SETTINGS_GROUP.labelKey)}
              aria-description={settingsAllowed ? undefined : reasonText(SETTINGS_GROUP.id)}
              data-wa-pro-tip={settingsAllowed ? t(SETTINGS_GROUP.labelKey) : reasonText(SETTINGS_GROUP.id)}
              data-wa-pro-tip-side="bottom"
              className={`${topControlClass} ${settingsActive ? activeClass : idleClass} ${settingsAllowed ? '' : 'opacity-60 hover:opacity-90'}`}
            >
              <Settings size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
        <ConnectionBanner />
        <NewDatabaseNotice />
        <div ref={contentRef} className="flex-1 flex flex-col overflow-hidden relative">
          {isCurrentAllowed ? children : (
            <section className="flex flex-1 items-center justify-center overflow-y-auto p-4">
              <div className="max-w-sm text-center text-sm text-gray-700 dark:text-gray-200">
                <Lock size={22} className="mx-auto mb-3 text-wa-green" aria-hidden="true" />
                <p>{reasonText(currentPage, true)}</p>
                <div className="mt-4">
                  <AccessAction key={currentPage} reason={reasonFor(currentPage, true)} onPlans={() => explain(currentPage, true)} />
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
      </>}
    </div>
  );
};

export default Layout;
