import React, { useState, useEffect } from 'react';
import {
  Button,
  Tag,
  message,
  Space,
  Pagination,
  Tooltip,
  Popconfirm,
  Input,
} from 'antd';
import { PoweroffOutlined, DeleteOutlined, ReloadOutlined, CloseCircleOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';

interface AdminUser {
  id: number;
  username: string;
  email: string;
}

interface Session {
  id: number;
  adminUserId: number;
  tenantId?: number;
  tenantCode?: string;
  tenantName?: string;
  ipAddress?: string;
  ip?: string;
  sessionToken: string;
  expiresAt: string;
  isActive: boolean;
  lastAccessedAt: string;
  createdAt: string;
  updatedAt: string;
  adminUser: AdminUser;
}

const maskSessionToken = (token?: string) => {
  if (!token) return 'No token';
  if (token.length <= 12) return `••••${token.slice(-4)}`;
  return `${token.slice(0, 6)}••••${token.slice(-4)}`;
};

const SessionManagement: React.FC = () => {
  const intl = useIntl();
  const { hasPermission } = useAuth();
  const canDeactivateSession = hasPermission('sessions:deactivate');
  const canDeactivateUserSessions = hasPermission('sessions:deactivate_user');
  const canDeleteSessions = hasPermission('sessions:delete');
  const canCleanupSessions = hasPermission('sessions:cleanup');
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(false);
  const [cleanupLoading, setCleanupLoading] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [filterAdminUserId, setFilterAdminUserId] = useState<string>('');

  useEffect(() => {
    loadSessions();
  }, [pagination.page, pagination.pageSize, filterAdminUserId]);

  const loadSessions = async () => {
    setLoading(true);
    try {
      const params: any = {
        page: pagination.page,
        pageSize: pagination.pageSize,
      };

      if (filterAdminUserId) {
        params.adminUserId = filterAdminUserId;
      }

      const response = await apiService.getSessions(params.page, params.pageSize, params.adminUserId);
      setSessions(response.data || []);
      setPagination(prev => ({ ...prev, total: response.pagination.total }));
    } catch (error: any) {
      message.error(error.message || 'Failed to load sessions');
      console.error('Load sessions error:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleDeactivateSession = async (sessionId: number) => {
    try {
      await apiService.deactivateSession(sessionId.toString());
      message.success('Session deactivated successfully');
      loadSessions();
    } catch (error: any) {
      message.error(error.message || 'Failed to deactivate session');
    }
  };

  const handleDeleteSession = async (sessionId: number) => {
    try {
      await apiService.deleteSession(sessionId.toString());
      message.success('Session deleted successfully');
      loadSessions();
    } catch (error: any) {
      message.error(error.message || 'Failed to delete session');
    }
  };

  const handleDeactivateUserSessions = async (adminUserId: number) => {
    try {
      await apiService.deactivateUserSessions(adminUserId.toString());
      message.success('All user sessions deactivated successfully');
      loadSessions();
    } catch (error: any) {
      message.error(error.message || 'Failed to deactivate user sessions');
    }
  };

  const handleCleanupExpiredSessions = async () => {
    setCleanupLoading(true);
    try {
      await apiService.cleanupExpiredSessions();
      message.success('Expired sessions cleaned up successfully');
      loadSessions();
    } catch (error: any) {
      message.error(error.message || 'Failed to cleanup expired sessions');
    } finally {
      setCleanupLoading(false);
    }
  };

  const getStatusText = (session: Session) => {
    if (!session.isActive) return 'Inactive';
    const now = new Date();
    const expiresAt = new Date(session.expiresAt);
    if (expiresAt < now) return 'Expired';
    return 'Active';
  };

  const getStatusTone = (session: Session) => {
    const status = getStatusText(session);
    if (status === 'Active') return 'success';
    if (status === 'Expired') return 'warning';
    return 'danger';
  };

  const getTenantScope = (session: Session) => {
    if (session.tenantName || session.tenantCode) {
      return `${session.tenantName || session.tenantCode}${session.tenantCode && session.tenantName ? ` (${session.tenantCode})` : ''}`;
    }
    return session.tenantId ? `Tenant #${session.tenantId}` : 'Global';
  };

  const getSessionIp = (session: Session) => session.ipAddress || session.ip || '-';

  const renderSessionActions = (record: Session) => (
    <Space>
      {record.isActive && canDeactivateSession && (
        <Tooltip title="Deactivate Session">
          <Popconfirm
            title="Are you sure you want to deactivate this session?"
            onConfirm={() => handleDeactivateSession(record.id)}
            okText="Yes"
            cancelText="No"
          >
            <Button
              type="text"
              icon={<PoweroffOutlined />}
              aria-label={`Deactivate session ${record.id}`}
              danger
            />
          </Popconfirm>
        </Tooltip>
      )}
      {canDeactivateUserSessions && (
        <Tooltip title="Deactivate All User Sessions">
          <Popconfirm
            title={`Are you sure you want to deactivate all sessions for user ${record.adminUser?.username}?`}
            onConfirm={() => handleDeactivateUserSessions(record.adminUserId)}
            okText="Yes"
            cancelText="No"
          >
            <Button
              type="text"
              icon={<CloseCircleOutlined />}
              aria-label={`Deactivate all sessions for ${record.adminUser?.username || record.adminUserId}`}
              danger
            />
          </Popconfirm>
        </Tooltip>
      )}
      {canDeleteSessions && (
        <Tooltip title="Delete Session">
          <Popconfirm
            title="Are you sure you want to permanently delete this session?"
            onConfirm={() => handleDeleteSession(record.id)}
            okText="Yes"
            cancelText="No"
          >
            <Button
              type="text"
              icon={<DeleteOutlined />}
              aria-label={`Delete session ${record.id}`}
              danger
            />
          </Popconfirm>
        </Tooltip>
      )}
    </Space>
  );

  const columns = [
    {
      title: 'ID',
      dataIndex: 'id',
      key: 'id',
      width: 80,
    },
    {
      title: 'Admin User',
      key: 'adminUser',
      render: (record: Session) => (
        <div>
          <div><strong>{record.adminUser?.username || 'Unknown'}</strong></div>
          <div style={{ fontSize: '12px', color: 'var(--portal-muted)' }}>
            {record.adminUser?.email || 'No email'}
          </div>
        </div>
      ),
    },
    {
      title: 'Session Token',
      dataIndex: 'sessionToken',
      key: 'sessionToken',
      ellipsis: {
        showTitle: false,
      },
      render: (token: string) => (
        <Tooltip placement="topLeft" title="Masked for security">
          <Tag color="purple" className="portal-code">{maskSessionToken(token)}</Tag>
        </Tooltip>
      ),
    },
    {
      title: 'Status',
      key: 'status',
      render: (_: unknown, record: Session) => (
        <StatusBadge label={getStatusText(record)} tone={getStatusTone(record)} />
      ),
    },
    {
      title: 'Tenant Scope',
      key: 'tenantScope',
      render: (_: unknown, record: Session) => getTenantScope(record),
    },
    {
      title: 'IP',
      key: 'ip',
      render: (_: unknown, record: Session) => getSessionIp(record),
    },
    {
      title: 'Expires At',
      dataIndex: 'expiresAt',
      key: 'expiresAt',
      render: (date: string) => {
        const expiresAt = new Date(date);
        const now = new Date();
        const isExpired = expiresAt < now;
        return (
          <div style={{ color: isExpired ? 'var(--portal-danger)' : 'inherit' }}>
            {expiresAt.toLocaleString()}
          </div>
        );
      },
    },
    {
      title: 'Last Accessed',
      dataIndex: 'lastAccessedAt',
      key: 'lastAccessedAt',
      render: (date: string) => (
        <div>
          {date ? new Date(date).toLocaleString() : 'Never'}
        </div>
      ),
    },
    {
      title: 'Created At',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (date: string) => (
        <div>
          {new Date(date).toLocaleString()}
        </div>
      ),
    },
    {
      title: 'Actions',
      key: 'actions',
      fixed: 'right' as const,
      width: 140,
      render: (_: unknown, record: Session) => renderSessionActions(record),
    },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="People & Access"
        title="Sessions"
        description="Inspect active admin sessions, last activity, origin IP, and terminate risky access."
      />
      <FilterToolbar
        controls={(
          <Space>
            <span>Filter by Admin User ID:</span>
            <Input
              placeholder="Enter admin user ID"
              value={filterAdminUserId}
              onChange={(e) => setFilterAdminUserId(e.target.value)}
              style={{ width: 200 }}
              allowClear
            />
          </Space>
        )}
        mobileControls={(
          <>
            <span>Filter by Admin User ID:</span>
            <Input
              placeholder="Enter admin user ID"
              value={filterAdminUserId}
              onChange={(e) => setFilterAdminUserId(e.target.value)}
              allowClear
            />
          </>
        )}
        actions={(
          <>
            {canCleanupSessions && (
              <Button
                type="primary"
                icon={<DeleteOutlined />}
                onClick={handleCleanupExpiredSessions}
                loading={cleanupLoading}
                danger
              >
                Cleanup Expired
              </Button>
            )}
            <Button
              icon={<ReloadOutlined />}
              onClick={loadSessions}
              loading={loading}
            >
              Refresh
            </Button>
          </>
        )}
      />
      <DataTableFrame
        columns={columns}
        dataSource={sessions}
        rowKey="id"
        loading={loading}
        pagination={false}
        rowClassName={(record) => {
          if (!record.isActive) return 'row-inactive';
          const now = new Date();
          const expiresAt = new Date(record.expiresAt);
          if (expiresAt < now) return 'row-expired';
          return '';
        }}
        mobileCard={(record: Session) => (
          <>
            <strong>{record.adminUser?.username || 'Unknown'}</strong>
            <div style={{ color: 'var(--portal-muted)' }}>{record.adminUser?.email || 'No email'}</div>
            <div>Tenant: {getTenantScope(record)}</div>
            <div>Last activity: {record.lastAccessedAt ? new Date(record.lastAccessedAt).toLocaleString() : 'Never'}</div>
            <div>IP: {getSessionIp(record)}</div>
            <StatusBadge label={getStatusText(record)} tone={getStatusTone(record)} />
            {renderSessionActions(record)}
          </>
        )}
      />
      <div className="portal-pagination-footer">
        <span>Showing {sessions.length ? ((pagination.page - 1) * pagination.pageSize) + 1 : 0}-{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total} sessions</span>
        <Pagination
          current={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          responsive
          showSizeChanger
          showQuickJumper
          showTotal={(total) => `Total ${total} sessions`}
          onChange={(page, pageSize) => {
            setPagination(prev => ({ ...prev, page, pageSize: pageSize || 20 }));
          }}
        />
      </div>

      <style>{`
        .row-inactive {
          background-color: var(--portal-row-danger-bg) !important;
        }
        .row-expired {
          background-color: var(--portal-row-warning-bg) !important;
        }
      `}</style>
    </div>
  );
};

export default SessionManagement;
