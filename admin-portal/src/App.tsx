import React, { useEffect, useMemo } from 'react';
import { Alert, Spin } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';

import { adminNavigation, isPortalRouteKey, routeAliases } from './config/adminNavigation';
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
import ForgotPasswordPage from './pages/ForgotPassword';
import RoleManagement from './pages/RoleManagement';
import SettingsManagement from './pages/SettingsManagement';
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
  const { locale, setLocale } = useLocale();
  const { themeMode, effectiveTheme, setThemeMode } = usePortalTheme();
  const { user, loading, logout, isAuthenticated, hasPermission, isSuperAdmin } = useAuth();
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
  const requestedRouteKey: CurrentRouteKey = location.pathname.startsWith('/chat/')
    ? 'chat'
    : routeAliases[currentPath] || (isPortalRouteKey(currentPath) ? currentPath : availableKeys[0] || 'dashboard');
  const fallbackRouteKey = availableKeys[0];
  const activeKey: CurrentRouteKey | null = requestedRouteKey === 'chat'
    ? 'chat'
    : availableKeys.includes(requestedRouteKey)
      ? requestedRouteKey
      : authorizedKeys.includes(requestedRouteKey)
        ? requestedRouteKey
        : fallbackRouteKey || null;
  useEffect(() => {
    if (isStandaloneSwagger || !isAuthenticated || location.pathname.startsWith('/chat/')) return;
    if (!availableKeys.length) return;
    if (requestedRouteKey !== activeKey) {
      navigate(`/${activeKey}`, { replace: true });
    }
  }, [activeKey, availableKeys.length, isAuthenticated, isStandaloneSwagger, location.pathname, navigate, requestedRouteKey]);

  const selectedSectionKey = availableSections.find(section => section.children.some(item => item.key === activeKey))?.key;

  const localeOptions = [
    { label: 'English', value: 'en' },
    { label: '简体中文', value: 'zh' },
  ];

  const renderPage = () => {
    if (location.pathname.startsWith('/chat/')) {
      return <ChatView />;
    }

    if (activeKey === null) {
      return (
        <Alert
          type="warning"
          showIcon
          message="No admin access"
          description="Your account does not have permission to access any admin portal pages."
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
      case 'user-list':
        return <WhatsAppUserManagement />;
      case 'whatsapp-roles':
        return <WhatsAppRoleManagement />;
      case 'user-contacts':
        return (
          <UserSubPageLayout title="Contacts">
            {(userId) => <ContactManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-knowledge':
        return (
          <UserSubPageLayout title="Knowledge">
            {(userId) => <KnowledgePage filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-messages':
        return (
          <UserSubPageLayout title="Messages">
            {(userId) => <MessageManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'call-logs':
        return (
          <UserSubPageLayout title="Call Logs">
            {(userId) => <CallLogManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-todos':
        return (
          <UserSubPageLayout title="Todos">
            {(userId) => <TodoManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-campaigns':
        return (
          <UserSubPageLayout title="Campaigns">
            {(userId) => <CampaignManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-timeBasedReplies':
        return (
          <UserSubPageLayout title="Time Rules">
            {(userId) => <TimeBasedReplyManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-workflows':
        return (
          <UserSubPageLayout title="Workflows">
            {(userId) => <WorkflowManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'user-customTags':
        return (
          <UserSubPageLayout title="Custom Tags">
            {(userId) => <CustomTagManagement filterUserId={userId} />}
          </UserSubPageLayout>
        );
      case 'settings':
        return <SettingsManagement />;
      case 'billing':
        return <BillingManagement />;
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

  if (!isAuthenticated) {
    const authPath = location.pathname.replace(/\/+$/, '');
    if (authPath === '/register') return <RegisterPage />;
    if (authPath === '/forgot-password') return <ForgotPasswordPage />;
    return <LoginPage />;
  }

  return (
    <PortalShell
      mode={roleMode}
      sections={availableSections}
      currentKey={activeKey}
      selectedSectionKey={selectedSectionKey}
      scopeLabel={isSuperAdmin ? 'All Tenants' : user?.tenantName || user?.tenantCode || `Tenant #${user?.tenantId}`}
      userDisplayName={user?.displayName || user?.username}
      userEmail={user?.email}
      locale={locale}
      localeOptions={localeOptions}
      themeMode={themeMode}
      effectiveTheme={effectiveTheme}
      onLocaleChange={setLocale}
      onThemeModeChange={setThemeMode}
      onNavigate={(key) => navigate(`/${key}`)}
      onLogout={logout}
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
