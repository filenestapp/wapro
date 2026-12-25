import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Progress, Skeleton } from 'antd';
import {
  ApiOutlined,
  CloudSyncOutlined,
  ContactsOutlined,
  CreditCardOutlined,
  IdcardOutlined,
  RightOutlined,
  SendOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import apiService, { type SubscriptionSnapshot } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import { storageUsage } from '../config/billingPlans';
import { useErrorText } from '../i18n/errorText';
import PageHeader from '../components/portal/PageHeader';
import MetricCard from '../components/portal/MetricCard';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';

interface DashboardStats {
  totalTenants: number;
  activeTenants: number;
  totalUsers: number;
  activeUsers: number;
  totalContacts: number;
  totalMessages: number;
  totalTodos: number;
  completedTodos: number;
}

interface SystemHealth {
  databaseStatus: string;
}

interface TopTenant {
  name?: string;
  userCount?: number;
  contactCount?: number;
  messageCount?: number;
}

// A panel that could not be read says so and leaves the rest of the page alone.
type Panel<T> = T | 'loading' | 'failed';

const percent = (used: number, limit: number) => (limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0);

const DashboardPage: React.FC = () => {
  const { hasPermission, isSuperAdmin, user } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const format = useFormat();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [health, setHealth] = useState<Panel<SystemHealth>>('loading');
  const [topTenants, setTopTenants] = useState<Panel<TopTenant[]>>('loading');
  const [subscription, setSubscription] = useState<SubscriptionSnapshot | null>(null);
  const canViewTopTenants = isSuperAdmin && hasPermission('analytics:top_tenants');
  const canViewHealth = isSuperAdmin && hasPermission('analytics:system_health');

  const loadHealth = useCallback(async () => {
    if (!canViewHealth) return;
    setHealth('loading');
    try {
      setHealth((await apiService.getSystemHealth()) || 'failed');
    } catch {
      setHealth('failed');
    }
  }, [canViewHealth]);

  const loadTopTenants = useCallback(async () => {
    if (!canViewTopTenants) return;
    setTopTenants('loading');
    try {
      const tenants = await apiService.getTopTenants(5);
      setTopTenants(Array.isArray(tenants) ? tenants : []);
    } catch {
      setTopTenants('failed');
    }
  }, [canViewTopTenants]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [statsData, subscriptionData] = await Promise.all([
        apiService.getDashboardStats(),
        // The plan panel is an extra: without it the page still works.
        isSuperAdmin ? null : apiService.getBillingSubscription().catch(() => null),
      ]);
      setStats(statsData);
      setSubscription(subscriptionData);
    } catch (err) {
      setError(err || new Error());
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadHealth(); }, [loadHealth]);
  useEffect(() => { loadTopTenants(); }, [loadTopTenants]);

  const header = (
    <PageHeader
      title={isSuperAdmin ? t('nav.dashboard') : t('dashboard.today', { name: user?.tenantName || user?.tenantCode || 'WA Pro' })}
      description={t(isSuperAdmin ? 'dashboard.platform.help' : 'dashboard.today.help')}
    />
  );

  if (loading) {
    return <>{header}<div className="portal-card portal-dashboard-panel"><Skeleton active paragraph={{ rows: 6 }} /></div></>;
  }

  if (error !== null) {
    return (
      <>
        {header}
        <Alert
          type="error"
          showIcon
          message={t('dashboard.loadFailed')}
          description={errorText(error, 'common.loadFailed')}
          action={<Button size="small" onClick={load}>{t('common.retry')}</Button>}
        />
      </>
    );
  }

  const linkTo = (permission: string, path: string) => (hasPermission(permission) ? () => navigate(path) : undefined);
  const openTodos = Math.max((stats?.totalTodos || 0) - (stats?.completedTodos || 0), 0);

  const renderPanel = <T,>(panel: Panel<T>, retry: () => void, render: (value: T) => React.ReactNode) => {
    if (panel === 'loading') return <Skeleton active title={false} paragraph={{ rows: 2 }} />;
    if (panel === 'failed') {
      return (
        <div className="portal-usage__line" role="status">
          <span>{t('dashboard.panelFailed')}</span>
          <Button size="small" onClick={retry}>{t('common.retry')}</Button>
        </div>
      );
    }
    return render(panel as T);
  };

  const renderHealth = ({ databaseStatus }: SystemHealth) => {
    const healthy = ['healthy', 'ok', 'up'].includes((databaseStatus || '').toLowerCase());
    return (
      <div className="portal-usage__line">
        <span>{t('dashboard.health.database')}</span>
        <StatusBadge
          label={healthy ? t('dashboard.health.ok') : databaseStatus || t('dashboard.health.unknown')}
          tone={healthy ? 'success' : 'warning'}
        />
      </div>
    );
  };

  const shortcuts = [
    { path: '/user-campaigns', permission: 'campaigns:list', icon: <SendOutlined />, label: 'dashboard.link.campaigns', show: !isSuperAdmin },
    { path: '/user-contacts', permission: 'contacts:list', icon: <ContactsOutlined />, label: 'dashboard.link.contacts', show: !isSuperAdmin },
    { path: '/admin', permission: 'admin_users:list', icon: <TeamOutlined />, label: 'dashboard.link.admins', show: true },
    { path: '/roles', permission: 'roles:list', icon: <IdcardOutlined />, label: 'dashboard.link.roles', show: isSuperAdmin },
    { path: '/public-config', permission: 'tenant_public_configs:get', icon: <CloudSyncOutlined />, label: 'dashboard.link.publicConfig', show: isSuperAdmin },
    { path: '/api-keys', permission: 'api_keys:list', icon: <ApiOutlined />, label: 'dashboard.link.apiKeys', show: isSuperAdmin },
    { path: '/billing', icon: <CreditCardOutlined />, label: 'dashboard.link.billing', show: true },
  ].filter(item => item.show && (!item.permission || hasPermission(item.permission)));

  const shortcutPanel = (
    <section className="portal-card portal-dashboard-panel">
      <h2>{t('dashboard.shortcuts')}</h2>
      <div className="portal-link-list">
        {shortcuts.map(item => (
          <button key={item.path} type="button" onClick={() => navigate(item.path)}>
            {item.icon}
            <span>{t(item.label)}</span>
            <RightOutlined />
          </button>
        ))}
      </div>
    </section>
  );

  const count = (used: number, limit: number) => ({
    text: `${format.number(used)} / ${format.number(limit)}`,
    percent: percent(used, limit),
    full: limit > 0 && used >= limit,
  });
  const usage = subscription && [
    { key: 'seats', label: t('dashboard.usage.seats'), ...count(subscription.seatsUsed, subscription.seatLimit) },
    { key: 'ai', label: t('dashboard.usage.ai'), ...count(subscription.aiCreditsUsed, subscription.aiCreditsLimit) },
    { key: 'storage', label: t('billing.storage'), ...storageUsage(subscription, format.number) },
  ];

  return (
    <>
      {header}
      <div className="portal-metric-grid">
        {isSuperAdmin && (
          <MetricCard
            label={t('nav.tenant')}
            value={format.number(stats?.totalTenants)}
            helper={t('dashboard.active', { count: format.number(stats?.activeTenants) })}
            onClick={linkTo('tenants:list', '/tenant')}
          />
        )}
        <MetricCard
          label={t('dashboard.activeUsers')}
          value={format.number(stats?.activeUsers)}
          helper={t('dashboard.ofTotal', { count: format.number(stats?.totalUsers) })}
          onClick={linkTo('users:list', '/user-list')}
        />
        <MetricCard
          label={t('nav.user-contacts')}
          value={format.number(stats?.totalContacts)}
          onClick={linkTo('contacts:list', '/user-contacts')}
        />
        <MetricCard label={t('dashboard.messages')} value={format.number(stats?.totalMessages)} />
        <MetricCard
          label={t('dashboard.openTodos')}
          value={format.number(openTodos)}
          helper={t('dashboard.completed', { count: format.number(stats?.completedTodos) })}
          onClick={linkTo('todos:list', '/user-todos')}
        />
      </div>

      <div className="portal-dashboard-panels">
        {canViewTopTenants && (
          <section className="portal-card portal-dashboard-panel">
            <h2>{t('dashboard.topTenants')}</h2>
            {renderPanel(topTenants, loadTopTenants, tenants => (
              <DataTableFrame<TopTenant & { key: number }>
                columns={[
                  { title: t('common.workspace'), key: 'name', render: (_, row) => row.name || t('common.unnamed') },
                  { title: t('dashboard.users'), key: 'users', align: 'right', render: (_, row) => format.number(row.userCount) },
                  { title: t('nav.user-contacts'), key: 'contacts', align: 'right', render: (_, row) => format.number(row.contactCount) },
                  { title: t('dashboard.messages'), key: 'messages', align: 'right', render: (_, row) => format.number(row.messageCount) },
                ]}
                dataSource={tenants.map((tenant, key) => ({ ...tenant, key }))}
                rowKey="key"
                pagination={false}
                sticky={false}
                size="middle"
              />
            ))}
          </section>
        )}
        {!isSuperAdmin && usage && (
          <section className="portal-card portal-dashboard-panel">
            <h2>{t('dashboard.usage', { plan: subscription.planName })}</h2>
            <div className="portal-usage">
              {usage.map(item => (
                <div key={item.key}>
                  <div className="portal-usage__line">
                    <span>{item.label}</span>
                    <span>{item.text}</span>
                  </div>
                  <Progress
                    percent={item.percent}
                    showInfo={false}
                    status={item.full ? 'exception' : 'normal'}
                    aria-label={item.label}
                  />
                </div>
              ))}
            </div>
          </section>
        )}
        <div className="portal-dashboard-side">
          {shortcutPanel}
          {canViewHealth && (
            <section className="portal-card portal-dashboard-panel">
              <h2>{t('dashboard.health')}</h2>
              {renderPanel(health, loadHealth, renderHealth)}
            </section>
          )}
        </div>
      </div>
    </>
  );
};

export default DashboardPage;
