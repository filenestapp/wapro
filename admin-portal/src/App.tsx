import React, { useEffect, useMemo } from 'react';
import { Alert, Spin } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';

import { adminNavigation, isPortalRouteKey, routeAliases } from './config/adminNavigation';
import { useT } from './i18n/useT';
import { useLocale } from './contexts/LocaleContext';
import { useAuth } from './contexts/AuthContext';
import { usePortalTheme } from './contexts/ThemeContext';
import PortalShell from './components/portal/PortalShell';
import MailboxChangeDialog from './components/auth/MailboxChangeDialog';
import AccountEmailBanner from './components/auth/AccountEmailBanner';
import UserSubPageLayout from './components/UserSubPageLayout';
import AdminUserManagement from './pages/AdminUserManagement';
import BillingManagement from './pages/BillingManagement';
import APIKeyManagement from './pages/APIKeyManagement';
import CampaignManagement from './pages/CampaignManagement';
import CallLogManagement from './pages/CallLogManagement';
import ChatView from './pages/ChatView';
import ContactManagement from './pages/ContactManagement';
import CustomTagManagement from './pages/CustomTagManagement';
import DashboardPage from './pages/Dashboard';
import KnowledgePage from './pages/Knowledge';
import LoginPage from './pages/Login';
import MessageManagement from './pages/MessageManagement';
import PermissionManagement from './pages/PermissionManagement';
import RegisterPage from './pages/Register';
import CheckoutResult from './pages/CheckoutResult';
import ForgotPasswordPage from './pages/ForgotPassword';
import RoleManagement from './pages/RoleManagement';
import SeatManagement from './pages/SeatManagement';
import SettingsManagement from './pages/SettingsManagement';
import ServerProblem from './pages/ServerProblem';
import SessionManagement from './pages/SessionManagement';
import SwaggerPage from './pages/SwaggerPage';
import TenantManagement from './pages/TenantManagement';
import TenantPublicConfigManagement from './pages/TenantPublicConfigManagement';
import TimeBasedReplyManagement from './pages/TimeBasedReplyManagement';
import TodoManagement from './pages/TodoManagement';
import WhatsAppUserManagement from './pages/WhatsAppUserManagement';
import WhatsAppRoleManagement from './pages/WhatsAppRoleManagement';
import WorkflowManagement from './pages/WorkflowManagement';
import type { PortalNavSection, PortalRouteKey } from './types/portal';

type CurrentRouteKey = PortalRouteKey | 'chat';

const App: React.FC = () => {
  const t = useT();
  const { locale, setLocale } = useLocale();
  const { themeMode, setThemeMode } = usePortalTheme();
  const { user, loading, restoreError, logout, isAuthenticated, hasPermission, isSuperAdmin, teamPortal, planReadFailed, updatePlan } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isStandaloneSwagger = location.pathname === '/swagger';

  const [changingMailbox, setChangingMailbox] = React.useState(false);
  const canChangeMailbox = isSuperAdmin || user?.role === 'admin';
  const roleMode = isSuperAdmin ? 'control' : 'workspace';

  const availableSections = useMemo<PortalNavSection[]>(() => {
    const seen = new Set<PortalRouteKey>();
    return adminNavigation
      .filter(section => section.mode === 'both' || section.mode === roleMode)
      .map(section => ({
        ...section,
        children: section.children.filter(item => {
          if (seen.has(item.key)) return false;
          if (item.permission && !hasPermission(item.permission)) return false;
          seen.add(item.key);
          return true;
        }),
      }))
      .filter(section => section.children.length > 0);
  }, [hasPermission, roleMode]);

  const availableKeys = useMemo(() => availableSections.flatMap(section => section.children.map(item => item.key)), [availableSections]);
  const authorizedKeys = useMemo(() => (
    adminNavigation
      .flatMap(section => section.children)
      .filter(item => !item.permission || hasPermission(item.permission))
      .map(item => item.key)
  ), [hasPermission]);
  const currentPath = location.pathname.replace(/^\/+/, '');
  const isChat = teamPortal === true && location.pathname.startsWith('/chat/');
  // Plans without the whole portal start at the billing page.
  const fallbackRouteKey = teamPortal ? availableKeys[0] : 'billing';
  const requestedRouteKey: CurrentRouteKey = isChat
    ? 'chat'
    : routeAliases[currentPath] || (isPortalRouteKey(currentPath) ? currentPath : fallbackRouteKey || 'dashboard');
  const activeKey: CurrentRouteKey | null = requestedRouteKey === 'chat'
    ? 'chat'
    : availableKeys.includes(requestedRouteKey)
      ? requestedRouteKey
      : authorizedKeys.includes(requestedRouteKey)
        ? requestedRouteKey
        : fallbackRouteKey || null;
  useEffect(() => {
    // While the plan is unknown the address stays, so its page opens once the plan was read.
    if (isStandaloneSwagger || !isAuthenticated || teamPortal === null || isChat) return;
    if (!availableKeys.length) return;
    if (requestedRouteKey !== activeKey) {
      navigate(`/${activeKey}`, { replace: true });
    }
  }, [activeKey, availableKeys.length, isAuthenticated, isChat, isStandaloneSwagger, navigate, requestedRouteKey, teamPortal]);


  const localeOptions = [
    { label: 'English', value: 'en' },
    { label: '简体中文', value: 'zh' },
  ];

  const renderPage = () => {
    if (isChat) {
      return <ChatView />;
    }

    if (activeKey === null) {
      return (
        <Alert
          type="warning"
          showIcon
          message={t('app.noAccess')}
          description={t('app.noAccess.help')}
        />
      );
    }

    switch (activeKey) {
      case 'dashboard':
        return <DashboardPage />;
      case 'permissions':
        return <PermissionManagement />;
      case 'roles':
        return <RoleManagement />;
      case 'sessions':
        return <SessionManagement />;
      case 'api-keys':
        return <APIKeyManagement />;
      case 'swagger':
        return <SwaggerPage />;
      case 'admin':
        return <AdminUserManagement />;
      case 'tenant':
        return <TenantManagement />;
      case 'public-config':
        return <TenantPublicConfigManagement />;
      case 'seats':
        return <SeatManagement />;
      case 'user-list':
        return <WhatsAppUserManagement />;
      case 'whatsapp-roles':
        return <WhatsAppRoleManagement />;
      case 'user-contacts':
        return (
          <UserSubPageLayout>
            {(userId) => <ContactManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-knowledge':
        return (
          <UserSubPageLayout>
            {(userId) => <KnowledgePage filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-messages':
        return (
          <UserSubPageLayout>
            {(userId) => <MessageManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'call-logs':
        return (
          <UserSubPageLayout>
            {(userId) => <CallLogManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-todos':
        return (
          <UserSubPageLayout>
            {(userId) => <TodoManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-campaigns':
        return (
          <UserSubPageLayout>
            {(userId) => <CampaignManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-timeBasedReplies':
        return (
          <UserSubPageLayout>
            {(userId) => <TimeBasedReplyManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-workflows':
        return (
          <UserSubPageLayout requireUser>
            {(userId) => <WorkflowManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-customTags':
        return (
          <UserSubPageLayout>
            {(userId) => <CustomTagManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'settings':
        return <SettingsManagement />;
      case 'billing':
        return <BillingManagement onSubscription={isSuperAdmin ? undefined : updatePlan} />;
      default:
        return <TenantManagement />;
    }
  };

  if (isStandaloneSwagger) {
    return <SwaggerPage />;
  }

  if (loading) {
    return (
      <div className="portal-loading">
        <Spin size="large" />
      </div>
    );
  }

  const signOut = async () => {
    await logout();
    // The next person to sign in here does not start at this person's page.
    navigate('/login', { replace: true });
  };

  if (!isAuthenticated) {
    const authPath = location.pathname.replace(/\/+$/, '');
    const checkout = authPath === '/billing' && new URLSearchParams(location.search).get('checkout');
    if (checkout === 'success' || checkout === 'canceled') return <CheckoutResult canceled={checkout === 'canceled'} />;
    if (restoreError) return <ServerProblem error={restoreError} onSignOut={signOut} />;
    if (authPath === '/register') return <RegisterPage />;
    if (authPath === '/forgot-password') return <ForgotPasswordPage />;
    return <LoginPage />;
  }

  if (teamPortal === null && !planReadFailed) {
    return (
      <div className="portal-loading">
        <Spin size="large" />
      </div>
    );
  }

  return (
    <PortalShell
      mode={roleMode}
      sections={availableSections}
      currentKey={activeKey}
      scopeLabel={isSuperAdmin ? t('app.platform') : user?.tenantName || user?.tenantCode || `#${user?.tenantId}`}
      userDisplayName={user?.displayName || user?.username}
      userEmail={user?.email}
      locale={locale}
      localeOptions={localeOptions}
      themeMode={themeMode}
      onLocaleChange={setLocale}
      onThemeModeChange={setThemeMode}
      onNavigate={(key) => navigate(`/${key}`)}
      onLogout={signOut}
      onChangeMailbox={canChangeMailbox ? () => setChangingMailbox(true) : undefined}
    >
      {changingMailbox && canChangeMailbox && (
        <MailboxChangeDialog
          key={user?.id}
          recovery={isSuperAdmin}
          onClose={() => setChangingMailbox(false)}
        />
      )}
      {!isSuperAdmin && <AccountEmailBanner locale={locale} canBind={user?.role === 'admin'} />}
      {renderPage()}
    </PortalShell>
  );
};

export default App;
