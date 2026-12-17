import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Col,
  Collapse,
  Form,
  Input,
  Modal,
  Pagination,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  message,
} from 'antd';
import { CopyOutlined, DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';

import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import DataTableFrame from '../components/portal/DataTableFrame';
import FilterToolbar from '../components/portal/FilterToolbar';
import StatusBadge from '../components/portal/StatusBadge';

const { Panel } = Collapse;

interface APIKey {
  id: number;
  tenantId?: number;
  tenantName?: string;
  tenantCode?: string;
  adminUsername?: string;
  name: string;
  keyPrefix: string;
  permissions: string[];
  isActive: boolean;
  lastUsedAt?: string;
  expiresAt?: string;
  createdAt: string;
}

interface Permission {
  id: number;
  name: string;
  displayName: string;
  resource: string;
  action: string;
  description?: string;
}

interface PermissionGroup {
  resource: string;
  displayName: string;
  permissions: Permission[];
}

interface TenantOption {
  id: number;
  name: string;
  code: string;
}

const resourceLabels: Record<string, string> = {
  admin_users: 'Admin Users',
  analytics: 'Analytics',
  api_keys: 'API Keys',
  call_logs: 'Call Logs',
  cloud_actions: 'Cloud Actions',
  contacts: 'Contacts',
  knowledge: 'Knowledge',
  logs: 'Logs',
  permissions: 'Permissions',
  roles: 'Roles',
  sessions: 'Sessions',
  swagger: 'Swagger',
  tenant_public_configs: 'Tenant Public Configs',
  tenants: 'Tenants',
  users: 'WhatsApp Users',
};

const getActionColor = (action: string) => {
  switch (action.toLowerCase()) {
    case 'create':
      return 'green';
    case 'update':
      return 'orange';
    case 'delete':
      return 'red';
    case 'list':
    case 'get':
      return 'blue';
    default:
      return 'default';
  }
};

const groupPermissionsByResource = (items: Permission[]): PermissionGroup[] => {
  const map = new Map<string, Permission[]>();

  items.forEach((permission) => {
    const current = map.get(permission.resource) || [];
    current.push(permission);
    map.set(permission.resource, current);
  });

  return Array.from(map.entries())
    .map(([resource, groupPermissions]) => ({
      resource,
      displayName: resourceLabels[resource] || resource,
      permissions: groupPermissions.sort((left, right) => left.action.localeCompare(right.action)),
    }))
    .sort((left, right) => left.displayName.localeCompare(right.displayName));
};

const parseDateInput = (value?: string) => {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

const APIKeyManagement: React.FC = () => {
  const { hasPermission, isSuperAdmin } = useAuth();
  const [apiKeys, setAPIKeys] = useState<APIKey[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [createVisible, setCreateVisible] = useState(false);
  const [editVisible, setEditVisible] = useState(false);
  const [selected, setSelected] = useState<APIKey | null>(null);
  const [createdKey, setCreatedKey] = useState('');
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [updateSubmitting, setUpdateSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [permissionSearch, setPermissionSearch] = useState('');
  const apiKeysRequestSeq = useRef(0);
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();

  const canCreate = hasPermission('api_keys:create');
  const canUpdate = hasPermission('api_keys:update');
  const canDelete = hasPermission('api_keys:delete');

  const permissionGroups = useMemo(() => groupPermissionsByResource(permissions), [permissions]);
  const filteredPermissionGroups = useMemo(() => {
    const keyword = permissionSearch.trim().toLowerCase();
    if (!keyword) return permissionGroups;

    return permissionGroups
      .map((group) => ({
        ...group,
        permissions: group.permissions.filter((permission) => [
          group.displayName,
          permission.name,
          permission.displayName,
          permission.resource,
          permission.action,
          permission.description || '',
        ].some((value) => value.toLowerCase().includes(keyword))),
      }))
      .filter((group) => group.permissions.length > 0);
  }, [permissionGroups, permissionSearch]);

  const allPermissionNames = useMemo(() => permissions.map((permission) => permission.name), [permissions]);

  useEffect(() => {
    loadAPIKeys();
  }, [pagination.page, pagination.pageSize]);

  useEffect(() => {
    loadPermissions();
    if (isSuperAdmin) {
      loadTenants();
    }
  }, [isSuperAdmin]);

  const loadAPIKeys = async () => {
    const requestSeq = apiKeysRequestSeq.current + 1;
    apiKeysRequestSeq.current = requestSeq;
    setLoading(true);
    try {
      const response = await apiService.getAPIKeys(pagination.page, pagination.pageSize);
      if (requestSeq !== apiKeysRequestSeq.current) return;
      setAPIKeys(response.data || []);
      setPagination(prev => ({ ...prev, total: response.pagination.total }));
    } catch (error: any) {
      if (requestSeq !== apiKeysRequestSeq.current) return;
      message.error(error.message || 'Failed to load API keys');
    } finally {
      if (requestSeq === apiKeysRequestSeq.current) {
        setLoading(false);
      }
    }
  };

  const loadPermissions = async () => {
    try {
      const pageSize = 100;
      let page = 1;
      const all: Permission[] = [];
      while (true) {
        const response = await apiService.getPermissions(page, pageSize);
        all.push(...(response.data || []));
        if (!response.pagination || page >= response.pagination.totalPages) break;
        page += 1;
      }
      setPermissions(all);
    } catch (error: any) {
      message.error(error.message || 'Failed to load permissions');
    }
  };

  const loadTenants = async () => {
    try {
      const response = await apiService.getTenants(1, 200);
      setTenants(response.data || []);
    } catch (error: any) {
      message.error(error.message || 'Failed to load tenants');
    }
  };

  const handleCreate = async (values: any) => {
    if (createSubmitting) return;
    setCreateSubmitting(true);
    try {
      const result = await apiService.createAPIKey({
        tenantId: values.tenantId,
        name: values.name,
        permissions: values.permissions || [],
        expiresAt: parseDateInput(values.expiresAt),
      });
      setCreatedKey(result.key);
      setCreateVisible(false);
      createForm.resetFields();
      loadAPIKeys();
      message.success('API key created');
    } catch (error: any) {
      message.error(error.message || 'Failed to create API key');
    } finally {
      setCreateSubmitting(false);
    }
  };

  const handleUpdate = async (values: any) => {
    if (!selected) return;
    if (updateSubmitting) return;
    setUpdateSubmitting(true);
    const expiresAt = parseDateInput(values.expiresAt);
    const clearExpiresAt = Boolean(selected.expiresAt && !values.expiresAt);
    try {
      await apiService.updateAPIKey(selected.id.toString(), {
        name: values.name,
        permissions: values.permissions || [],
        isActive: values.isActive,
        expiresAt,
        clearExpiresAt,
      });
      setEditVisible(false);
      setSelected(null);
      editForm.resetFields();
      loadAPIKeys();
      message.success('API key updated');
    } catch (error: any) {
      message.error(error.message || 'Failed to update API key');
    } finally {
      setUpdateSubmitting(false);
    }
  };

  const openEdit = (apiKey: APIKey) => {
    setSelected(apiKey);
    setPermissionSearch('');
    editForm.setFieldsValue({
      name: apiKey.name,
      permissions: apiKey.permissions,
      isActive: apiKey.isActive,
      expiresAt: apiKey.expiresAt ? new Date(apiKey.expiresAt).toISOString().slice(0, 16) : undefined,
    });
    setEditVisible(true);
  };

  const handleDelete = async (apiKey: APIKey) => {
    if (deletingId !== null) return;
    setDeletingId(apiKey.id);
    try {
      await apiService.deleteAPIKey(apiKey.id.toString());
      message.success('API key revoked');
      loadAPIKeys();
    } catch (error: any) {
      message.error(error.message || 'Failed to revoke API key');
    } finally {
      setDeletingId(null);
    }
  };

  const copyCreatedKey = async () => {
    try {
      await navigator.clipboard.writeText(createdKey);
      message.success('API key copied');
    } catch (error: any) {
      message.error(error.message || 'Failed to copy API key');
    }
  };

  const renderAPIKeyActions = (record: APIKey) => (
    <Space>
      {canUpdate && (
        <Tooltip title="Edit">
          <Button
            size="small"
            icon={<EditOutlined />}
            aria-label={`Edit API key ${record.name}`}
            disabled={updateSubmitting || deletingId !== null}
            onClick={() => openEdit(record)}
          />
        </Tooltip>
      )}
      {canDelete && (
        <Popconfirm
          title="Revoke this API key?"
          onConfirm={() => handleDelete(record)}
          okButtonProps={{ loading: deletingId === record.id, disabled: deletingId !== null && deletingId !== record.id }}
          cancelButtonProps={{ disabled: deletingId === record.id }}
        >
          <Tooltip title="Revoke">
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              aria-label={`Revoke API key ${record.name}`}
              disabled={deletingId !== null}
              loading={deletingId === record.id}
            />
          </Tooltip>
        </Popconfirm>
      )}
    </Space>
  );

  const columns = [
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      render: (_: string, record: APIKey) => (
        <div>
          <strong>{record.name}</strong>
          <div style={{ fontSize: 12, color: 'var(--portal-muted)' }}>{record.keyPrefix}...</div>
        </div>
      ),
    },
    {
      title: 'Tenant',
      key: 'tenant',
      render: (_: unknown, record: APIKey) => record.tenantId ? `${record.tenantName || record.tenantId} ${record.tenantCode ? `(${record.tenantCode})` : ''}` : <Tag>Global</Tag>,
    },
    {
      title: 'Permissions',
      dataIndex: 'permissions',
      key: 'permissions',
      render: (items: string[]) => (
        <Space wrap>
          {(items || []).slice(0, 5).map((item) => <Tag key={item}>{item}</Tag>)}
          {(items || []).length > 5 && <Tag>+{items.length - 5}</Tag>}
        </Space>
      ),
    },
    {
      title: 'Status',
      dataIndex: 'isActive',
      key: 'isActive',
      render: (isActive: boolean) => (
        <StatusBadge label={isActive ? 'Active' : 'Inactive'} tone={isActive ? 'success' : 'danger'} />
      ),
    },
    {
      title: 'Last Used',
      dataIndex: 'lastUsedAt',
      key: 'lastUsedAt',
      render: (value?: string) => value ? new Date(value).toLocaleString() : 'Never',
    },
    {
      title: 'Expires',
      dataIndex: 'expiresAt',
      key: 'expiresAt',
      render: (value?: string) => value ? new Date(value).toLocaleString() : 'Never',
    },
    {
      title: 'Actions',
      key: 'actions',
      fixed: 'right' as const,
      width: 110,
      render: (_: unknown, record: APIKey) => renderAPIKeyActions(record),
    },
  ];

  const handleToggleAllPermissions = (form: any, checked: boolean) => {
    form.setFieldsValue({ permissions: checked ? allPermissionNames : [] });
  };

  const handleTogglePermissionGroup = (group: PermissionGroup, form: any) => {
    const currentPermissions = form.getFieldValue('permissions') || [];
    const groupPermissionNames = group.permissions.map((permission) => permission.name);
    const allSelected = groupPermissionNames.every((name) => currentPermissions.includes(name));
    const nextPermissions = allSelected
      ? currentPermissions.filter((name: string) => !groupPermissionNames.includes(name))
      : Array.from(new Set([...currentPermissions, ...groupPermissionNames]));

    form.setFieldsValue({ permissions: nextPermissions });
  };

  const renderPermissionSelector = (form: any) => (
    <div>
      <Form.Item
        name="permissions"
        noStyle
        rules={[{
          validator: async (_, value) => {
            if (Array.isArray(value) && value.length > 0) return;
            throw new Error('Select at least one permission');
          },
        }]}
      >
        <Input type="hidden" />
      </Form.Item>
      <Form.Item noStyle shouldUpdate={(previous, current) => previous.permissions !== current.permissions}>
        {({ getFieldValue }) => {
          const selectedPermissions: string[] = getFieldValue('permissions') || [];
          const selectedCount = selectedPermissions.length;
          const allSelected = allPermissionNames.length > 0 && allPermissionNames.every((name) => selectedPermissions.includes(name));

          return (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
                <Space wrap>
                  <Tag color="blue">{selectedCount} selected</Tag>
                  <Tag>{permissions.length} available</Tag>
                </Space>
                <Space wrap>
                  <Button size="small" onClick={() => handleToggleAllPermissions(form, !allSelected)}>
                    {allSelected ? 'Deselect All' : 'Select All'}
                  </Button>
                  <Button size="small" onClick={() => handleToggleAllPermissions(form, false)}>
                    Clear
                  </Button>
                </Space>
              </Space>
              <Input.Search
                allowClear
                placeholder="Search permissions by module, action, or endpoint"
                value={permissionSearch}
                onChange={(event) => setPermissionSearch(event.target.value)}
              />
              <div style={{ maxHeight: 420, overflowY: 'auto', paddingRight: 4 }}>
                {filteredPermissionGroups.length === 0 ? (
                  <div style={{ color: 'var(--portal-muted)', padding: '16px 4px' }}>
                    No permissions match the current search.
                  </div>
                ) : (
                  <Collapse size="small" ghost>
                    {filteredPermissionGroups.map((group) => {
                      const groupPermissionNames = group.permissions.map((permission) => permission.name);
                      const allGroupSelected = groupPermissionNames.every((name) => selectedPermissions.includes(name));
                      const selectedInGroup = groupPermissionNames.filter((name) => selectedPermissions.includes(name)).length;

                      return (
                        <Panel
                          key={group.resource}
                          header={(
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                              <span style={{ fontWeight: 600 }}>{group.displayName}</span>
                              <Space onClick={(event) => event.stopPropagation()}>
                                <Tag color={selectedInGroup > 0 ? 'purple' : 'default'}>{selectedInGroup}/{group.permissions.length}</Tag>
                                <Button size="small" type={allGroupSelected ? 'default' : 'primary'} onClick={() => handleTogglePermissionGroup(group, form)}>
                                  {allGroupSelected ? 'Deselect Group' : 'Select Group'}
                                </Button>
                              </Space>
                            </div>
                          )}
                        >
                          <Row gutter={[12, 10]}>
                            {group.permissions.map((permission) => {
                              const checked = selectedPermissions.includes(permission.name);

                              return (
                                <Col xs={24} md={12} key={permission.name}>
                                  <Checkbox
                                    checked={checked}
                                    onChange={(event) => {
                                      const current = form.getFieldValue('permissions') || [];
                                      const next = event.target.checked
                                        ? [...current, permission.name]
                                        : current.filter((item: string) => item !== permission.name);
                                      form.setFieldsValue({ permissions: Array.from(new Set(next)) });
                                    }}
                                  >
                                    <div>
                                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                                        <Tag color={getActionColor(permission.action)}>{permission.action.toUpperCase()}</Tag>
                                        <span>{permission.displayName || permission.name}</span>
                                      </div>
                                      <div style={{ fontSize: 12, color: 'var(--portal-muted)', marginTop: 4 }}>
                                        {permission.description || permission.name}
                                      </div>
                                    </div>
                                  </Checkbox>
                                </Col>
                              );
                            })}
                          </Row>
                        </Panel>
                      );
                    })}
                  </Collapse>
                )}
              </div>
            </Space>
          );
        }}
      </Form.Item>
    </div>
  );

  return (
    <>
      <PageHeader
        eyebrow="Developer Access"
        title="API Keys"
        description="Give integrations limited access to tenant-scoped admin APIs."
        scopeLabel={isSuperAdmin ? 'All tenants' : 'Tenant scoped'}
        actions={(
          canCreate && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => {
              setPermissionSearch('');
              setCreateVisible(true);
            }}>
              New API Key
            </Button>
          )
      )}
      />
      <FilterToolbar
        controls={<span style={{ color: 'var(--portal-muted)' }}>Review key scope, permission summary, last used time, and expiry.</span>}
        actions={<Button icon={<ReloadOutlined />} onClick={loadAPIKeys} loading={loading}>Refresh</Button>}
      />
      <DataTableFrame
        columns={columns}
        dataSource={apiKeys}
        rowKey="id"
        loading={loading}
        pagination={false}
        mobileCard={(record: APIKey) => (
          <>
            <strong>{record.name}</strong>
            <div className="portal-code">{record.keyPrefix}...</div>
            <div>{record.tenantId ? record.tenantName || record.tenantId : 'Global'}</div>
            <StatusBadge label={record.isActive ? 'Active' : 'Inactive'} tone={record.isActive ? 'success' : 'danger'} />
            <div>Last used: {record.lastUsedAt ? new Date(record.lastUsedAt).toLocaleString() : 'Never'}</div>
            {renderAPIKeyActions(record)}
          </>
        )}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
        <Pagination
          current={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          showSizeChanger
          responsive
          onChange={(page, pageSize) => setPagination(prev => ({ ...prev, page, pageSize: pageSize || 20 }))}
        />
      </div>

      <Modal
        title="Create API Key"
        open={createVisible}
        onCancel={() => {
          if (!createSubmitting) setCreateVisible(false);
        }}
        footer={null}
        maskClosable={!createSubmitting}
        width={760}
      >
        <Alert
          type="info"
          showIcon
          message="Create a limited integration key"
          description="Choose the tenant scope and only the modules this integration needs. The secret is shown once after creation."
          style={{ marginBottom: 16 }}
        />
        <Form form={createForm} layout="vertical" onFinish={handleCreate}>
          {isSuperAdmin && (
            <Form.Item name="tenantId" label="Tenant" tooltip="Leave empty to create a global super-admin key">
              <Select allowClear options={tenants.map(tenant => ({ label: `${tenant.name} (${tenant.code})`, value: tenant.id }))} />
            </Form.Item>
          )}
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="expiresAt" label="Expires At" tooltip="Optional. Use local datetime, for example 2026-05-01T09:00">
            <Input placeholder="YYYY-MM-DDTHH:mm" />
          </Form.Item>
          <Form.Item label="Permissions" required>
            {renderPermissionSelector(createForm)}
          </Form.Item>
          <Form.Item>
            <Button type="primary" htmlType="submit" loading={createSubmitting} disabled={createSubmitting}>Create</Button>
          </Form.Item>
        </Form>
      </Modal>

      <Modal title="API Key Created" open={!!createdKey} onCancel={() => setCreatedKey('')} footer={null}>
        <Alert type="warning" showIcon message="Copy this key now. It will not be shown again." />
        <Input.TextArea value={createdKey} rows={3} readOnly style={{ marginTop: 16 }} />
        <Button style={{ marginTop: 12 }} icon={<CopyOutlined />} onClick={copyCreatedKey}>Copy</Button>
      </Modal>

      <Modal
        title="Edit API Key"
        open={editVisible}
        onCancel={() => {
          if (!updateSubmitting) setEditVisible(false);
        }}
        footer={null}
        maskClosable={!updateSubmitting}
        width={760}
      >
        <Form form={editForm} layout="vertical" onFinish={handleUpdate}>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="expiresAt" label="Expires At">
            <Input placeholder="YYYY-MM-DDTHH:mm" />
          </Form.Item>
          <Form.Item label="Permissions" required>
            {renderPermissionSelector(editForm)}
          </Form.Item>
          <Form.Item name="isActive" label="Active" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item>
            <Button type="primary" htmlType="submit" loading={updateSubmitting} disabled={updateSubmitting}>Save</Button>
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};

export default APIKeyManagement;
