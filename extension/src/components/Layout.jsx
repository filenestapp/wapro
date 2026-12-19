import React, { useEffect, useRef, useState } from 'react';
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
  Settings,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Loader2,
  Crown,
  Sparkles,
  LogOut,
  Lock,
  MailCheck,
} from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import { useTheme } from '../hooks/useTheme';
import { useExtensionPermissions } from '../contexts/ExtensionPermissionContext';
import { InterfaceLanguageSelector } from './ui/LanguageSelector';
import { GetTodoBadgeCount } from '../utils/functions';
import ApiErrorToast from './ui/ApiErrorToast';
import AuthModal from './billing/AuthModal';
import UpgradeModal from './billing/UpgradeModal';
import AccountEmailModal from './billing/AccountEmailModal';
import { authService } from '../services/authService';
import { getCachedSubscriptionSnapshot } from '../services/billingService';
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
  const { theme, changeTheme } = useTheme();
  const { hasOperation } = useExtensionPermissions();
  const canUpdateSettings = isPageAllowed(pagePermissions, 'settings') && hasOperation('settings:update');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [badgeCounts, setBadgeCounts] = useState({ pendingCount: 0, overdueCount: 0 });
  const [versionInfo, setVersionInfo] = useState({});
  const [isContactsSyncing, setIsContactsSyncing] = useState(false);
  const [subscription, setSubscription] = useState(() => getCachedSubscriptionSnapshot());
  const [creditsMeter, setCreditsMeter] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(() => authService.isAuthenticated());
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

    const handleSubscriptionUpdated = (event) => {
      const snap = event?.detail || null;
      setSubscription(snap);
      if (snap && Number.isFinite(snap.aiCreditsRemaining) && Number.isFinite(snap.aiCreditsLimit)) {
        setCreditsMeter({ remaining: snap.aiCreditsRemaining, limit: snap.aiCreditsLimit });
      }
    };
    const handleCreditsUpdated = (event) => {
      const { remaining, limit } = event?.detail || {};
      if (Number.isFinite(remaining) && Number.isFinite(limit)) {
        setCreditsMeter({ remaining, limit });
      }
    };
    const handleSessionChanged = (event) => {
      setIsAuthenticated(Boolean(event?.detail?.isAuthenticated ?? authService.isAuthenticated()));
    };
    window.addEventListener('billing:subscription-updated', handleSubscriptionUpdated);
    window.addEventListener('billing:credits-updated', handleCreditsUpdated);
    window.addEventListener('auth:session-changed', handleSessionChanged);

    return () => {
      mounted = false;
      clearInterval(id);
      window.removeEventListener('message', onMsg);
      window.removeEventListener('navigateToContact', handleNavigateToContact);
      window.removeEventListener('contacts-sync-status', handleContactsSyncStatus);
      window.removeEventListener('billing:subscription-updated', handleSubscriptionUpdated);
      window.removeEventListener('billing:credits-updated', handleCreditsUpdated);
      window.removeEventListener('auth:session-changed', handleSessionChanged);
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

  const rowClass = `w-full flex items-center gap-3 rounded-lg text-sm transition-colors cursor-pointer
    focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5B3BEA]
    ${isSidebarCollapsed ? 'justify-center px-0' : 'px-3'} py-2`;
  const idleClass = 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700/60';
  const controlClass = `${rowClass} min-h-10 ${idleClass} disabled:opacity-60 disabled:cursor-not-allowed`;
  const ThemeIcon = { light: Sun, dark: Moon, system: Monitor }[theme] || Monitor;
  const themeLabel = `${t('theme')} — ${t(`spTheme_${theme}`)}`;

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
          onClick={() => (isAllowed ? openGroup(group) : openUpgradeModal({ code: 'UPGRADE_REQUIRED', feature: group.id }))}
          aria-current={isActive ? 'page' : undefined}
          title={isSidebarCollapsed || !isAllowed ? (isAllowed ? label : t('noPermissionTitle')) : undefined}
          aria-label={isSidebarCollapsed ? label : undefined}
          className={`${rowClass} ${isSidebarCollapsed || group === SETTINGS_GROUP ? 'min-h-10' : ''} ${isActive
            ? 'bg-[#F3F0FF] text-[#4A2BC9] font-semibold dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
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

  const tabs = activeGroup && activeGroup.pages.length > 1 ? activeGroup.pages : null;

  const openAuthModal = (mode = 'login') => {
    window.dispatchEvent(new CustomEvent('billing:open-auth', { detail: { mode } }));
  };

  const openUpgradeModal = (detail = {}) => {
    window.dispatchEvent(new CustomEvent('billing:open-upgrade', { detail }));
  };

  const effectivePlan = subscription?.effectivePlanCode || 'free';
  const planBadgeLabel =
    effectivePlan === 'business'
      ? t('billingBusinessPlan')
      : effectivePlan === 'pro'
        ? t('billingProPlan')
        : t('billingFreePlan');
  const trialDaysLeft = (() => {
    if (subscription?.status !== 'trialing' || !subscription?.trialEndsAt) return null;
    const diffMs = new Date(subscription.trialEndsAt).getTime() - Date.now();
    if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
    return Math.max(1, Math.ceil(diffMs / 86_400_000));
  })();
  const creditsRemaining = creditsMeter?.remaining ?? subscription?.aiCreditsRemaining ?? 50;
  const creditsLimit = creditsMeter?.limit ?? subscription?.aiCreditsLimit ?? 50;
  const creditsPercent = creditsLimit > 0 ? Math.min(100, Math.max(0, Math.round((creditsRemaining / creditsLimit) * 100))) : 0;

  return (
    <div className="flex h-screen bg-gray-50 dark:bg-gray-900">
      {/* Global API Error Toast & Billing Modals */}
      <ApiErrorToast />
      <AuthModal />
      <UpgradeModal subscription={subscription} />
      <AccountEmailModal />

      {/* Sidebar */}
      <nav
        aria-label="WA Pro"
        className={`${isSidebarCollapsed ? 'w-16' : 'w-52'} flex-shrink-0 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 flex flex-col transition-[width] duration-200 ease-out relative z-10`}
      >
        <div className={`flex shrink-0 items-center h-12 border-b border-gray-200 dark:border-gray-700 ${isSidebarCollapsed ? 'justify-center' : 'justify-between px-4'}`}>
          <div className="flex items-center gap-2 min-w-0">
            <img src="../assets/icon.svg" alt="" className="w-7 h-7 flex-shrink-0" title={versionInfo?.version ? `WA Pro ${versionInfo.version}` : 'WA Pro'} />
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

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <ul className="flex-1 space-y-0.5 px-2 py-3">{NAV_GROUPS.map(renderNavItem)}</ul>

          <div className="px-2 py-3 border-t border-gray-200 dark:border-gray-700 space-y-2">
            {isSidebarCollapsed && isAuthenticated && subscription?.emailVerificationRequired && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('billing:open-account-email'))}
                title={t('accountEmailVerifyCta')}
                aria-label={t('accountEmailVerifyCta')}
                className="w-full flex items-center justify-center py-2 rounded-lg border border-[#5B3BEA] text-[#5B3BEA] hover:bg-[#F3F0FF] dark:text-[#B9A8FF] dark:border-[#7C63F7] dark:hover:bg-gray-700 transition-colors"
              >
                <MailCheck size={16} />
              </button>
            )}
            {isSidebarCollapsed ? (
              <button
                type="button"
                onClick={() => (isAuthenticated ? openUpgradeModal() : openAuthModal('register'))}
                title={isAuthenticated ? `${planBadgeLabel} · ${creditsRemaining}/${creditsLimit}` : t('billingSignInCta')}
                aria-label={isAuthenticated ? t('billingUpgradeCta') : t('billingSignInCta')}
                className="w-full flex items-center justify-center py-2 rounded-lg bg-[#F3F0FF] text-[#5B3BEA] hover:bg-[#E7E0FF] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF] transition-colors"
              >
                {isAuthenticated ? <Crown size={16} /> : <Sparkles size={16} />}
              </button>
            ) : (
              <div className="rounded-xl border border-[#5B3BEA]/20 bg-[#FAF9FF] dark:bg-[#7C63F7]/10 dark:border-[#7C63F7]/30 p-2.5 space-y-2">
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
                      {t('billingCreditsCount', { remaining: creditsRemaining, limit: creditsLimit })}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#5B3BEA] dark:bg-[#7C63F7] transition-all"
                      style={{ width: `${creditsPercent}%` }}
                    />
                  </div>
                </div>

                {isAuthenticated && subscription?.emailVerificationRequired && (
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent('billing:open-account-email'))}
                    className="w-full rounded-lg border border-[#5B3BEA] px-2.5 py-1.5 text-[11px] font-semibold text-[#5B3BEA] hover:bg-[#F3F0FF] dark:text-[#B9A8FF] dark:border-[#7C63F7] dark:hover:bg-gray-700 transition-colors"
                  >
                    {t('accountEmailVerifyCta')}
                  </button>
                )}

                {isAuthenticated ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openUpgradeModal()}
                      className="flex-1 rounded-lg bg-[#5B3BEA] hover:bg-[#4A2BC9] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors"
                    >
                      {effectivePlan === 'free' || trialDaysLeft !== null ? t('billingUpgradeCta') : t('billingManageCta')}
                    </button>
                    <button
                      type="button"
                      onClick={() => authService.logout()}
                      title={t('billingSignOut')}
                      aria-label={t('billingSignOut')}
                      className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200/70 dark:text-gray-400 dark:hover:bg-gray-700"
                    >
                      <LogOut size={13} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => openAuthModal('register')}
                    className="w-full rounded-lg bg-[#5B3BEA] hover:bg-[#4A2BC9] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors"
                  >
                    {t('billingSignInCta')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="max-h-[55vh] shrink-0 overflow-y-auto border-t border-gray-200 p-2 dark:border-gray-700">
          <ul>{renderNavItem(SETTINGS_GROUP)}</ul>
          <InterfaceLanguageSelector
            sidebar
            collapsed={isSidebarCollapsed}
            disabled={!canUpdateSettings}
            className={controlClass}
          />
          <label
            title={themeLabel}
            className={`${controlClass} relative focus-within:ring-2 focus-within:ring-wa-green ${!canUpdateSettings ? 'opacity-60' : ''}`}
          >
            <ThemeIcon size={18} className="shrink-0" aria-hidden="true" />
            {!isSidebarCollapsed && (
              <>
                <span className="flex-1 text-left">{t('theme')}</span>
                <span className="text-xs text-gray-500 dark:text-gray-300">{t(`spTheme_${theme}`)}</span>
              </>
            )}
            <select
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              aria-label={t('theme')}
              title={themeLabel}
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
            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
            className={controlClass}
            aria-expanded={!isSidebarCollapsed}
            title={isSidebarCollapsed ? t('expand') : t('collapse')}
            aria-label={isSidebarCollapsed ? t('expand') : t('collapse')}
          >
            {isSidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            {!isSidebarCollapsed && <span>{t('collapse')}</span>}
          </button>
        </div>
      </nav>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden relative">
        {tabs && (
          <div role="tablist" aria-label={t(activeGroup.labelKey)} className="flex items-center gap-1 overflow-x-auto px-4 max-sm:px-1 h-12 flex-shrink-0 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
            {tabs.map((page) => {
              const isActive = page.id === currentPage;
              const allowed = isPageAllowed(pagePermissions, page.id);
              return (
                <button
                  key={page.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => (allowed ? onPageChange(page.id) : openUpgradeModal({ code: 'UPGRADE_REQUIRED', feature: page.id }))}
                  title={allowed ? undefined : t('noPermissionTitle')}
                  className={`relative shrink-0 whitespace-nowrap h-12 px-3 max-sm:px-1.5 text-sm max-sm:text-xs transition-colors cursor-pointer ${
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
        <div className="flex-1 flex flex-col overflow-hidden relative">
          {children}
          {/* Permission overlay only for page content (navigation remains usable) */}
          {!isCurrentAllowed && (
            <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px] z-50 flex items-center justify-center">
              <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-lg p-6 max-w-sm mx-4 text-center border border-gray-200 dark:border-gray-700">
                <div className="w-10 h-10 rounded-xl bg-[#F3F0FF] text-[#5B3BEA] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF] flex items-center justify-center mx-auto mb-3">
                  <Crown size={20} />
                </div>
                <div className="text-lg font-semibold text-[#16132B] dark:text-gray-100 mb-1.5">
                  {t('billingLockedOverlayTitle')}
                </div>
                <div className="text-sm text-gray-600 dark:text-gray-300 mb-5">
                  {t('billingLockedOverlayDesc')}
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => openUpgradeModal()}
                    className="w-full rounded-xl bg-[#5B3BEA] hover:bg-[#4A2BC9] px-4 py-2 text-sm font-semibold text-white transition-colors"
                  >
                    {t('billingSelectPro')}
                  </button>
                  {!isAuthenticated && (
                    <button
                      type="button"
                      onClick={() => openAuthModal('login')}
                      className="w-full rounded-xl bg-[#F3F0FF] hover:bg-[#E7E0FF] text-[#4A2BC9] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF] px-4 py-2 text-xs font-semibold transition-colors"
                    >
                      {t('billingAuthSignInTab')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Layout;
