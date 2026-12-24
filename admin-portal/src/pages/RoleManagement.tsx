import React, { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  Col,
  Collapse,
  Divider,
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
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';

import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';

const { Panel } = Collapse;

interface Permission {
  id: number;
  name: string;
  displayName: string;
  resource: string;
  action: string;
  description: string;
}

interface Role {
  id: number;
  tenantId?: number;
  tenantCode?: string;
  tenantName?: string;
  name: string;
  displayName: string;
  description: string;
  permissions: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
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
  api_keys: 'API Keys',
  users: 'WhatsApp Users',
  analytics: 'Analytics',
  call_logs: 'Call Logs',
  tenants: 'Tenants',
  tenant_public_configs: 'Tenant Public Configs',
  billing: 'Billing',
  contacts: 'Contacts',
  knowledge: 'Knowledge',
  messages: 'Message Templates',
  todos: 'Todos',
  campaigns: 'Campaigns',
  time_based_replies: 'Time Rules',
  custom_tags: 'Custom Tags',
  chat_messages: 'Chat Messages',
  logs: 'Logs',
  media: 'Media',
  media_tags: 'Media Tags',
  settings: 'Settings',
  permissions: 'Permissions',
  roles: 'Roles',
  sessions: 'Sessions',
  swagger: 'Swagger',
  actions: 'Workspace Actions',
  cloud_actions: 'Cloud Actions',
  whatsapp_roles: 'WhatsApp Roles',
};

const getActionColor = (action: string) => {
  switch (action.toLowerCase()) {
    case 'create':
      return 'green';
    case 'read':
      return 'blue';
    case 'update':
      return 'orange';
    case 'delete':
      return 'red';
    default:
      return 'default';
  }
};

const parseRolePermissions = (raw: string) => {
  const trimmed = (raw || '').trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
    } catch (error) {
      return [];
    }
  }
  return trimmed.split(',').map((item) => item.trim()).filter(Boolean);
};

const groupPermissionsByResource = (permissions: Permission[]): PermissionGroup[] => {
  const map = new Map<string, Permission[]>();

  permissions.forEach((permission) => {
    const current = map.get(permission.resource) || [];
    current.push(permission);
    map.set(permission.resource, current);
  });

  return Array.from(map.entries())
    .map(([resource, items]) => ({
      resource,
      displayName: resourceLabels[resource] || resource,
      permissions: items.sort((left, right) => left.action.localeCompare(right.action)),
    }))
    .sort((left, right) => left.displayName.localeCompare(right.displayName));
};

const RoleManagement: React.FC = () => {
  const { hasPermission, isSuperAdmin, tenantScopeId } = useAuth();
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [selectedRole, setSelectedRole] = useState<Role | null>(null);
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const canCreateRole = hasPermission('roles:create');
  const canUpdateRole = hasPermission('roles:update');
  const canDeleteRole = hasPermission('roles:delete');

  const permissionGroups = useMemo(() => groupPermissionsByResource(permissions), [permissions]);
  const tenantOptions = useMemo(() => tenants.map((tenant) => ({
    label: `${tenant.name || tenant.code} (${tenant.code})`,
    value: tenant.id,
  })), [tenants]);

  useEffect(() => {
    loadRoles();
    loadPermissions();
  }, [pagination.page, pagination.pageSize]);

  useEffect(() => {
    if (isSuperAdmin) {
      loadTenants();
    }
  }, [isSuperAdmin]);

  const loadRoles = async () => {
    setLoading(true);
    try {
      const response = await apiService.getRoles(pagination.page, pagination.pageSize);
      setRoles(response.data || []);
      setPagination((previous) => ({ ...previous, total: response.pagination.total }));
    } catch (error: any) {
      message.error(error.message || 'Failed to load roles');
    } finally {
      setLoading(false);
    }
  };

  const loadPermissions = async () => {
    setPermissionsLoading(true);
    try {
      const pageSize = 100;
      let page = 1;
      let totalPages = 1;
      const allPermissions: Permission[] = [];

      do {
        const response = await apiService.getPermissions(page, pageSize);
        allPermissions.push(...(response.data || []));
        totalPages = response.pagination.totalPages || 1;
        page += 1;
      } while (page <= totalPages);

      setPermissions(allPermissions);
    } catch (error: any) {
      message.error(error.message || 'Failed to load permissions');
    } finally {
      setPermissionsLoading(false);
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

  const handleSelectAllInGroup = (group: PermissionGroup, form: any) => {
    const currentPermissions = form.getFieldValue('permissions') || [];
    const groupPermissionNames = group.permissions.map((item) => item.name);
    const allSelected = groupPermissionNames.every((name) => currentPermissions.includes(name));

    const nextPermissions = allSelected
      ? currentPermissions.filter((name: string) => !groupPermissionNames.includes(name))
      : Array.from(new Set([...currentPermissions, ...groupPermissionNames]));

    form.setFieldsValue({ permissions: nextPermissions });
  };

  const renderPermissionSelector = (form: any) => {
    if (permissionsLoading) {
      return <div>Loading permissions...</div>;
    }

    return (
      <>
        <Form.Item name="permissions" noStyle>
          <Input type="hidden" />
        </Form.Item>
        <Form.Item noStyle shouldUpdate={(previous, current) => previous.permissions !== current.permissions}>
          {({ getFieldValue }) => {
            const selectedPermissions = getFieldValue('permissions') || [];

            return (
              <Collapse size="small" ghost>
                {permissionGroups.map((group) => {
                  const groupPermissionNames = group.permissions.map((item) => item.name);
                  const allSelected = groupPermissionNames.every((name) => selectedPermissions.includes(name));

                  return (
                    <Panel
                      key={group.resource}
                      header={(
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontWeight: 500 }}>{group.displayName}</span>
                          <Space onClick={(event) => event.stopPropagation()}>
                            <Tag color="blue">{group.permissions.length}</Tag>
                            <Button size="small" type={allSelected ? 'default' : 'primary'} onClick={() => handleSelectAllInGroup(group, form)}>
                              {allSelected ? 'Deselect All' : 'Select All'}
                            </Button>
                          </Space>
                        </div>
                      )}
                    >
                      <Row gutter={[16, 8]}>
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
                                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                    <Tag color={getActionColor(permission.action)}>{permission.action.toUpperCase()}</Tag>
                                    <span>{permission.displayName}</span>
                                  </div>
                                  {permission.description && (
                                    <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4 }}>{permission.description}</div>
                                  )}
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
            );
          }}
        </Form.Item>
      </>
    );
  };

  const handleCreateRole = async (values: any) => {
    try {
      await apiService.createRole({
        ...values,
        tenantId: isSuperAdmin ? values.tenantId : tenantScopeId,
        permissions: (values.permissions || []).join(','),
      });
      message.success('Role created successfully');
      setCreateModalVisible(false);
      createForm.resetFields();
      loadRoles();
    } catch (error: any) {
      message.error(error.message || 'Failed to create role');
    }
  };

  const handleUpdateRole = async (values: any) => {
    if (!selectedRole) return;

    try {
      await apiService.updateRole(String(selectedRole.id), {
        ...values,
        tenantId: isSuperAdmin ? values.tenantId : selectedRole.tenantId,
        permissions: (values.permissions || []).join(','),
      });
      message.success('Role updated successfully');
      setEditModalVisible(false);
      setSelectedRole(null);
      editForm.resetFields();
      loadRoles();
    } catch (error: any) {
      message.error(error.message || 'Failed to update role');
    }
  };

  const handleDeleteRole = async (roleId: number) => {
    try {
      await apiService.deleteRole(String(roleId));
      message.success('Role deleted successfully');
      loadRoles();
    } catch (error: any) {
      message.error(error.message || 'Failed to delete role');
    }
  };

  const openCreateModal = () => {
    createForm.setFieldsValue({
      tenantId: isSuperAdmin ? undefined : tenantScopeId,
      permissions: [],
      isActive: true,
    });
    setCreateModalVisible(true);
  };

  const openEditModal = (role: Role) => {
    setSelectedRole(role);
    editForm.setFieldsValue({
      tenantId: role.tenantId,
      name: role.name,
      displayName: role.displayName,
      description: role.description,
      permissions: parseRolePermissions(role.permissions),
      isActive: role.isActive,
    });
    setEditModalVisible(true);
  };

  const renderScope = (record: Role) => (
    record.tenantId
      ? <Tag color="blue">{record.tenantCode || record.tenantName || `Tenant #${record.tenantId}`}</Tag>
      : <Tag color="gold">Global</Tag>
  );

  const renderPermissionSummary = (value: string) => {
    const items = parseRolePermissions(value);
    const preview = items.slice(0, 3);
    const extra = items.length - preview.length;

    return (
      <Space size={[4, 8]} wrap>
        {preview.map((item) => (
          <Tag key={item}>{item}</Tag>
        ))}
        {extra > 0 && <Tag>+{extra} more</Tag>}
        {items.length === 0 && <Tag>No permissions</Tag>}
      </Space>
    );
  };

  const renderRoleActions = (record: Role) => (
    <Space>
      {canUpdateRole && (
        <Tooltip title="Edit Role">
          <Button type="text" icon={<EditOutlined />} aria-label={`Edit ${record.name}`} onClick={() => openEditModal(record)} />
        </Tooltip>
      )}
      {canDeleteRole && (
        <Popconfirm title="Delete this role?" onConfirm={() => handleDeleteRole(record.id)}>
          <Button type="text" icon={<DeleteOutlined />} aria-label={`Delete ${record.name}`} danger />
        </Popconfirm>
      )}
    </Space>
  );

  const filteredRoles = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return roles.filter((role) => {
      if (statusFilter === 'active' && !role.isActive) return false;
      if (statusFilter === 'inactive' && role.isActive) return false;
      if (!query) return true;
      return [role.name, role.displayName, role.description, role.permissions, role.tenantName, role.tenantCode]
        .some((field) => String(field || '').toLowerCase().includes(query));
    });
  }, [roles, searchText, statusFilter]);

  const filterControls = (
    <>
      <Input
        prefix={<SearchOutlined />}
        placeholder="Search role name or permission..."
        value={searchText}
        onChange={(e) => setSearchText(e.target.value)}
        style={{ width: 260 }}
        allowClear
      />
      <Select
        value={statusFilter}
        onChange={setStatusFilter}
        style={{ width: 140 }}
        options={[
          { label: 'All statuses', value: 'all' },
          { label: 'Active', value: 'active' },
          { label: 'Inactive', value: 'inactive' },
        ]}
      />
    </>
  );

  const columns = [
    {
      title: 'Scope',
      key: 'scope',
      render: (_: unknown, record: Role) => renderScope(record),
    },
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      render: (value: string) => <Tag color="geekblue">{value}</Tag>,
    },
    {
      title: 'Display Name',
      dataIndex: 'displayName',
      key: 'displayName',
    },
    {
      title: 'Permissions',
      dataIndex: 'permissions',
      key: 'permissions',
      render: renderPermissionSummary,
    },
    {
      title: 'Status',
      dataIndex: 'isActive',
      key: 'isActive',
      render: (value: boolean) => (
        <StatusBadge label={value ? 'Active' : 'Inactive'} tone={value ? 'success' : 'danger'} />
      ),
    },
    {
      title: 'Created At',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (value: string) => new Date(value).toLocaleString(),
    },
    {
      title: 'Actions',
      key: 'actions',
      fixed: 'right' as const,
      width: 110,
      render: (_: unknown, record: Role) => renderRoleActions(record),
    },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="People & Access"
        title="Roles"
        description="Build roles from business modules and inspect effective permissions."
        actions={(
          canCreateRole && (
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreateModal}>
              Create Role
            </Button>
          )
        )}
      />
      <FilterToolbar
        controls={filterControls}
        mobileControls={filterControls}
        actions={<Button icon={<ReloadOutlined />} onClick={loadRoles} loading={loading}>Refresh</Button>}
      />
      <DataTableFrame
        rowKey="id"
        columns={columns}
        dataSource={filteredRoles}
        loading={loading}
        pagination={false}
        mobileCard={(record: Role) => {
          const permissionCount = parseRolePermissions(record.permissions).length;
          return (
            <>
              <strong>{record.displayName || record.name}</strong>
              <Tag color="geekblue">{record.name}</Tag>
              <div>{renderScope(record)}</div>
              <div>Permissions: {permissionCount}</div>
              <StatusBadge label={record.isActive ? 'Active' : 'Inactive'} tone={record.isActive ? 'success' : 'danger'} />
              {renderRoleActions(record)}
            </>
          );
        }}
      />
      <div className="portal-pagination-footer">
        <span>Showing {roles.length ? ((pagination.page - 1) * pagination.pageSize) + 1 : 0}-{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total} roles</span>
        <Pagination
          current={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          responsive
          showSizeChanger
          showQuickJumper
          showTotal={(total) => `Total ${total} roles`}
          onChange={(page, pageSize) => setPagination((previous) => ({ ...previous, page, pageSize: pageSize || 20 }))}
        />
      </div>

      {canCreateRole && (
        <Modal
          title="Create Role"
          open={createModalVisible}
          onCancel={() => {
            setCreateModalVisible(false);
            createForm.resetFields();
          }}
          onOk={() => createForm.submit()}
          width={860}
          style={{ top: 20 }}
        >
          <Form form={createForm} layout="vertical" onFinish={handleCreateRole}>
            {isSuperAdmin && (
              <Form.Item name="tenantId" label="Tenant Scope">
                <Select allowClear options={tenantOptions} placeholder="Leave empty for global role" />
              </Form.Item>
            )}
            <Row gutter={16}>
              <Col xs={24} md={12}>
                <Form.Item name="name" label="Role Name" rules={[{ required: true, message: 'Please enter role name' }]}>
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="displayName" label="Display Name" rules={[{ required: true, message: 'Please enter display name' }]}>
                  <Input />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item name="description" label="Description">
              <Input.TextArea rows={3} />
            </Form.Item>
            <Divider>Permissions</Divider>
            {renderPermissionSelector(createForm)}
            <Form.Item name="isActive" label="Active" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Form>
        </Modal>
      )}

      {canUpdateRole && (
        <Modal
          title="Edit Role"
          open={editModalVisible}
          onCancel={() => {
            setEditModalVisible(false);
            setSelectedRole(null);
            editForm.resetFields();
          }}
          onOk={() => editForm.submit()}
          width={860}
          style={{ top: 20 }}
        >
          <Form form={editForm} layout="vertical" onFinish={handleUpdateRole}>
            {isSuperAdmin && (
              <Form.Item name="tenantId" label="Tenant Scope">
                <Select allowClear options={tenantOptions} placeholder="Leave empty for global role" />
              </Form.Item>
            )}
            <Row gutter={16}>
              <Col xs={24} md={12}>
                <Form.Item name="name" label="Role Name" rules={[{ required: true, message: 'Please enter role name' }]}>
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="displayName" label="Display Name" rules={[{ required: true, message: 'Please enter display name' }]}>
                  <Input />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item name="description" label="Description">
              <Input.TextArea rows={3} />
            </Form.Item>
            <Divider>Permissions</Divider>
            {renderPermissionSelector(editForm)}
            <Form.Item name="isActive" label="Active" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Form>
        </Modal>
      )}
    </div>
  );
};

export default RoleManagement;
