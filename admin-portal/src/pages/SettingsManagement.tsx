import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Modal, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { EyeOutlined, ReloadOutlined } from '@ant-design/icons';
import apiService, { type AdminSetting } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';

const { Text } = Typography;

const formatValue = (value: unknown) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
};

const formatValuePretty = (value: unknown) => {
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2);
};

// Settings are written by the WAPro extension (per WhatsApp user) and synced to the server.
// The admin API exposes them read-only: GET /admin/settings (paginated, tenant-scoped).
const SettingsManagement: React.FC = () => {
  const { isSuperAdmin, hasPermission } = useAuth();
  const [settings, setSettings] = useState<AdminSetting[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [tenantId, setTenantId] = useState<number | undefined>(undefined);
  const [tenants, setTenants] = useState<{ id: number; name: string }[]>([]);
  const [viewing, setViewing] = useState<AdminSetting | null>(null);

  const canFilterTenants = isSuperAdmin && hasPermission('tenants:list');

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiService.getAdminSettings(pagination.page, pagination.pageSize, { search, tenantId });
      setSettings(response.data || []);
      setPagination(prev => (prev.total === response.pagination.total ? prev : { ...prev, total: response.pagination.total }));
    } catch (err: any) {
      setSettings([]);
      setError(err?.message || 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, [pagination.page, pagination.pageSize, search, tenantId]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (!canFilterTenants) return;
    apiService
      .getTenants(1, 100)
      .then(response => setTenants((response.data || []).map((tenant: any) => ({ id: tenant.id, name: tenant.name }))))
      .catch((err: any) => setError(err?.message || 'Failed to load tenants'));
  }, [canFilterTenants]);

  const tenantLabel = (record: AdminSetting) =>
    record.tenantName || tenants.find(t => t.id === record.tenantId)?.name || `Tenant #${record.tenantId}`;

  const columns: ColumnsType<AdminSetting> = [
    { title: 'Key', dataIndex: 'key', key: 'key', width: '24%', render: (key: string) => <Text code>{key}</Text> },
    {
      title: 'Value',
      dataIndex: 'value',
      key: 'value',
      ellipsis: true,
      render: (value: unknown) => <Text style={{ fontFamily: 'monospace', fontSize: 12 }}>{formatValue(value)}</Text>,
    },
    ...(isSuperAdmin
      ? [{ title: 'Tenant', key: 'tenant', width: '14%', render: (_: unknown, record: AdminSetting) => tenantLabel(record) }]
      : []),
    {
      title: 'WhatsApp user',
      key: 'user',
      width: '16%',
      render: (_: unknown, record: AdminSetting) => record.userEmail || `User #${record.userId}`,
    },
    { title: 'Updated', dataIndex: 'updatedAt', key: 'updatedAt', width: '16%' },
    {
      title: '',
      key: 'actions',
      width: 64,
      render: (_: unknown, record: AdminSetting) => (
        <Button type="text" icon={<EyeOutlined />} aria-label={`View ${record.key}`} onClick={() => setViewing(record)} />
      ),
    },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="System"
        title="Settings"
        description="Settings synced from the WAPro extension. Users change them in the extension; this view is read-only."
        actions={
          <>
            <Input.Search
              allowClear
              placeholder="Search by key"
              style={{ width: 220 }}
              value={searchInput}
              onChange={event => {
                setSearchInput(event.target.value);
                if (!event.target.value) {
                  setSearch('');
                  setPagination(prev => ({ ...prev, page: 1 }));
                }
              }}
              onSearch={value => {
                setSearch(value.trim());
                setPagination(prev => ({ ...prev, page: 1 }));
              }}
            />
            {canFilterTenants && (
              <Select
                allowClear
                placeholder="All tenants"
                style={{ width: 200 }}
                value={tenantId}
                onChange={value => {
                  setTenantId(value);
                  setPagination(prev => ({ ...prev, page: 1 }));
                }}
                options={tenants.map(tenant => ({ value: tenant.id, label: tenant.name }))}
                showSearch
                optionFilterProp="label"
              />
            )}
            <Button icon={<ReloadOutlined />} onClick={loadSettings} loading={loading}>
              Refresh
            </Button>
          </>
        }
      />

      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {error && (
          <Alert
            type="error"
            showIcon
            message="Could not load settings"
            description={error}
            action={<Button size="small" onClick={loadSettings}>Retry</Button>}
          />
        )}

        <Card className="portal-card">
          <Table<AdminSetting>
            columns={columns}
            dataSource={settings}
            rowKey={record => `${record.tenantId}:${record.userId}:${record.key}`}
            loading={loading}
            locale={{ emptyText: search ? 'No settings match this key.' : 'No settings have been synced yet.' }}
            pagination={{
              current: pagination.page,
              pageSize: pagination.pageSize,
              total: pagination.total,
              showSizeChanger: true,
              showTotal: total => `Total ${total} settings`,
              onChange: (page, pageSize) => setPagination(prev => ({ ...prev, page, pageSize: pageSize || prev.pageSize })),
            }}
          />
        </Card>
      </Space>

      <Modal
        title={viewing ? <Text code>{viewing.key}</Text> : null}
        open={!!viewing}
        onCancel={() => setViewing(null)}
        footer={<Button onClick={() => setViewing(null)}>Close</Button>}
        width={640}
      >
        {viewing && (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Text type="secondary">
              {isSuperAdmin ? `${tenantLabel(viewing)} · ` : ''}
              {viewing.userEmail || `User #${viewing.userId}`} · updated {viewing.updatedAt}
            </Text>
            <pre style={{ maxHeight: 420, overflow: 'auto', margin: 0, padding: 12, borderRadius: 8, background: 'rgba(127,127,127,0.08)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {formatValuePretty(viewing.value)}
            </pre>
          </Space>
        )}
      </Modal>
    </div>
  );
};

export default SettingsManagement;
