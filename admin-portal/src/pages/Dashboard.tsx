import React, { useEffect, useState } from 'react';
import { Button, Alert, Spin, Progress } from 'antd';
import { useNavigate } from 'react-router-dom';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import MetricCard from '../components/portal/MetricCard';
import ActionCard from '../components/portal/ActionCard';
import DataTableFrame from '../components/portal/DataTableFrame';

interface DashboardStats {
  totalTenants: number;
  activeTenants: number;
  totalUsers: number;
  activeUsers: number;
  totalContacts: number;
  totalMessages: number;
  totalCampaigns: number;
  activeCampaigns: number;
  totalTodos: number;
  completedTodos: number;
  totalKnowledgeBase: number;
}

interface SystemHealth {
  databaseStatus: string;
  totalRecords: number;
  activeSessions: number;
  errorRate: string;
  responseTime: string;
  uptimePercentage: string;
}

const DashboardPage: React.FC = () => {
  const { hasPermission, isSuperAdmin, user } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [topTenants, setTopTenants] = useState<any[]>([]);
  const canViewTopTenants = isSuperAdmin && hasPermission('analytics:top_tenants');
  const dashboardTitle = isSuperAdmin ? 'Command Center' : `Today at ${user?.tenantName || user?.tenantCode || 'your workspace'}`;
  const dashboardDescription = isSuperAdmin
    ? 'Cross-tenant visibility, security posture, and operational risks.'
    : 'Business health, open work, and actions that need attention.';

  useEffect(() => {
    loadDashboardData();
  }, []);

  const loadDashboardData = async () => {
    console.log('📊 Loading dashboard data...');
    setLoading(true);
    setError(null);

    try {
      const [statsData, healthData, tenantsData] = await Promise.all([
        apiService.getDashboardStats(),
        hasPermission('analytics:system_health') ? apiService.getSystemHealth() : Promise.resolve(null),
        canViewTopTenants ? apiService.getTopTenants(5) : Promise.resolve([]),
      ]);

      console.log('📊 Dashboard data loaded:', { statsData, healthData, tenantsData });
      setStats(statsData);
      setHealth(healthData);
      setTopTenants(Array.isArray(tenantsData) ? tenantsData : []);
    } catch (err: any) {
      console.error('❌ Dashboard load failed:', err);
      setError(err.message || 'Failed to load dashboard data');
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '50px' }}>
        <Spin size="large" />
      </div>
    );
  }

  if (error) {
    return (
      <Alert
        message="Error Loading Dashboard"
        description={error}
        type="error"
        showIcon
      />
    );
  }

  const columns = [
    {
      title: 'Tenant Name',
      dataIndex: 'name',
      key: 'name',
      render: (name?: string) => name || 'Unnamed tenant',
    },
    {
      title: 'Users',
      dataIndex: 'userCount',
      key: 'userCount',
    },
    {
      title: 'Contacts',
      dataIndex: 'contactCount',
      key: 'contactCount',
    },
    {
      title: 'Messages',
      dataIndex: 'messageCount',
      key: 'messageCount',
    },
  ];
  const headerAction = isSuperAdmin
    ? hasPermission('tenants:list')
      ? <Button type="primary" onClick={() => navigate('/tenant')}>Switch Tenant</Button>
      : null
    : hasPermission('campaigns:list')
      ? <Button type="primary" onClick={() => navigate('/user-campaigns')}>Open Campaigns</Button>
      : null;
  const managementActions = [
    hasPermission('api_keys:list') && (
      <ActionCard
        key="api-keys"
        title="Review API access"
        description="Check API keys that are expiring or have broad permissions."
        actionLabel="Open API Keys"
        onAction={() => navigate('/api-keys')}
      />
    ),
    hasPermission('roles:list') && (
      <ActionCard
        key="roles"
        title="Review permissions"
        description="Confirm roles match the intended tenant scope."
        actionLabel="Open Roles"
        onAction={() => navigate('/roles')}
      />
    ),
    isSuperAdmin && hasPermission('tenant_public_configs:get') && (
      <ActionCard
        key="public-config"
        title="Complete public config"
        description="Keep tenant public configuration ready for extension sync."
        actionLabel="Open Config"
        onAction={() => navigate('/public-config')}
      />
    ),
  ].filter(Boolean);
  const openTodos = Math.max((stats?.totalTodos || 0) - (stats?.completedTodos || 0), 0);
  const uptimePercent = parseFloat(health?.uptimePercentage || '0');
  const safeUptimePercent = Number.isFinite(uptimePercent) ? uptimePercent : 0;

  return (
    <div>
      <PageHeader
        eyebrow={isSuperAdmin ? 'Platform Control' : 'Tenant Workspace'}
        title={dashboardTitle}
        description={dashboardDescription}
        scopeLabel={isSuperAdmin ? 'All Tenants' : 'Tenant scoped'}
        actions={headerAction}
      />

      <div className="portal-dashboard-grid">
        {isSuperAdmin && <MetricCard label="Tenants" value={stats?.totalTenants || 0} helper={`${stats?.activeTenants || 0} active`} />}
        <MetricCard label="Active Users" value={stats?.activeUsers || 0} helper={`${stats?.totalUsers || 0} total`} />
        <MetricCard label="Messages" value={stats?.totalMessages || 0} helper="Current scope" />
        <MetricCard label="Contacts" value={stats?.totalContacts || 0} helper="Current scope" />
        <MetricCard label="Open Todos" value={openTodos} helper={`${stats?.completedTodos || 0} completed`} tone="risk" />
      </div>

      <div className="portal-dashboard-panels">
        <div className="portal-card portal-dashboard-panel">
          <h2>{isSuperAdmin ? 'Platform Health' : 'Business Pulse'}</h2>
          {hasPermission('analytics:system_health') && health ? (
            <>
              <p>Database: {health.databaseStatus || 'Unknown'}</p>
              <Progress percent={safeUptimePercent} format={() => health.uptimePercentage || '0%'} />
            </>
          ) : (
            <p>Metrics are scoped to your current permissions.</p>
          )}
        </div>
        <div className="portal-card portal-dashboard-panel">
          <h2>{isSuperAdmin ? 'Security Inbox' : 'Next Best Actions'}</h2>
          {managementActions.length > 0 ? (
            managementActions
          ) : (
            <p>No management actions need attention for your current permissions.</p>
          )}
        </div>
        {canViewTopTenants && (
          <div className="portal-card portal-dashboard-panel">
            <h2>Top Tenants</h2>
            <DataTableFrame
              columns={columns}
              dataSource={Array.isArray(topTenants) ? topTenants.map((tenant, index) => ({ ...tenant, key: index })) : []}
              rowKey="key"
              pagination={false}
              size="small"
              mobileCard={(tenant: any) => (
                <>
                  <strong>{tenant.name || 'Unnamed tenant'}</strong>
                  <div>Users: {tenant.userCount || 0}</div>
                  <div>Contacts: {tenant.contactCount || 0}</div>
                  <div>Messages: {tenant.messageCount || 0}</div>
                </>
              )}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default DashboardPage;
