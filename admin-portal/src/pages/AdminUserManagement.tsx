import React, { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Form,
  Input,
  Modal,
  Pagination,
  Popconfirm,
  Select,
  Space,
  Switch,
  Tag,
  message,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';

import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';

interface AdminUser {
  id: number;
  tenantId?: number;
  tenantCode?: string;
  tenantName?: string;
  username: string;
  email: string;
  displayName: string;
  role: string;
  isSuperAdmin: boolean;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
}

interface TenantOption {
  id: number;
  name: string;
  code: string;
}

interface AdminRoleOption {
  id: number;
  tenantId?: number;
  name: string;
  displayName: string;
}

const AdminUserManagement: React.FC = () => {
  const { isSuperAdmin, tenantScopeId, user } = useAuth();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [roles, setRoles] = useState<AdminRoleOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'tenant'>('all');
  const createIsSuperAdmin = Form.useWatch('isSuperAdmin', createForm) ?? false;
  const editIsSuperAdmin = Form.useWatch('isSuperAdmin', editForm) ?? false;
  const createTenantId = Form.useWatch('tenantId', createForm);
  const editTenantId = Form.useWatch('tenantId', editForm);

  useEffect(() => {
    loadUsers();
  }, [pagination.page, pagination.pageSize]);

  useEffect(() => {
    if (isSuperAdmin) {
      loadTenants();
    }
    loadRoles();
  }, [isSuperAdmin]);

  const tenantOptions = useMemo(() => tenants.map((tenant) => ({
    label: `${tenant.name || tenant.code} (${tenant.code})`,
    value: tenant.id,
  })), [tenants]);

  const buildRoleOptions = (targetTenantId?: number) => {
    const builtInRoles = [
      { label: 'Admin', value: 'admin' },
      { label: 'Viewer', value: 'viewer' },
    ];

    const scopedRoles = roles
      .filter((role) => !targetTenantId || role.tenantId === targetTenantId || role.tenantId === undefined)
      .map((role) => ({
        label: role.tenantId ? `${role.displayName} (${role.name})` : `${role.displayName} (${role.name}, Global)`,
        value: role.name,
      }));

    const unique = new Map<string, { label: string; value: string }>();
    [...builtInRoles, ...scopedRoles].forEach((item) => unique.set(item.value, item));
    return Array.from(unique.values());
  };

  const createRoleOptions = useMemo(() => {
    const targetTenantId = isSuperAdmin
      ? (createIsSuperAdmin ? undefined : createTenantId)
      : tenantScopeId;
    return buildRoleOptions(targetTenantId);
  }, [roles, isSuperAdmin, tenantScopeId, createIsSuperAdmin, createTenantId]);

  const editRoleOptions = useMemo(() => {
    const targetTenantId = isSuperAdmin
      ? (editIsSuperAdmin ? undefined : editTenantId)
      : tenantScopeId;
    return buildRoleOptions(targetTenantId);
  }, [roles, isSuperAdmin, tenantScopeId, editIsSuperAdmin, editTenantId]);

  const loadTenants = async () => {
    try {
      const response = await apiService.getTenants(1, 100);
      setTenants(response.data || []);
    } catch (error: any) {
      message.error(error.message || 'Failed to load tenants');
    }
  };

  const loadRoles = async () => {
    try {
      const response = await apiService.getRoles(1, 200);
      setRoles(response.data || []);
    } catch (error: any) {
      message.error(error.message || 'Failed to load admin roles');
    }
  };

  const loadUsers = async () => {
    setLoading(true);
    try {
      const response = await apiService.getAdminUsers(pagination.page, pagination.pageSize);
      setUsers(response.data || []);
      setPagination(prev => ({ ...prev, total: response.pagination.total }));
    } catch (error: any) {
      message.error(error.message || 'Failed to load admin users');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateUser = async (values: any) => {
    const payload = {
      ...values,
      tenantId: values.isSuperAdmin ? undefined : (isSuperAdmin ? values.tenantId : tenantScopeId),
      role: values.isSuperAdmin ? 'super_admin' : values.role,
    };

    try {
      await apiService.createAdminUser(payload);
      message.success('Admin user created');
      setCreateModalVisible(false);
      createForm.resetFields();
      loadUsers();
      loadRoles();
    } catch (error: any) {
      message.error(error.message || 'Failed to create admin user');
    }
  };

  const handleUpdateUser = async (values: any) => {
    if (!selectedUser) return;

    const { password, ...restValues } = values;
    const payload = {
      ...restValues,
      tenantId: values.isSuperAdmin ? null : (isSuperAdmin ? values.tenantId : tenantScopeId),
      role: values.isSuperAdmin ? 'super_admin' : values.role,
    };
    if (typeof password === 'string' ? password.trim() : password) {
      (payload as typeof payload & { password: string }).password = password;
    }

    try {
      await apiService.updateAdminUser(String(selectedUser.id), payload);
      message.success('Admin user updated');
      setEditModalVisible(false);
      setSelectedUser(null);
      editForm.resetFields();
      loadUsers();
      loadRoles();
    } catch (error: any) {
      message.error(error.message || 'Failed to update admin user');
    }
  };

  const handleDeleteUser = async (userId: number) => {
    try {
      await apiService.deleteAdminUser(String(userId));
      message.success('Admin user deleted');
      loadUsers();
    } catch (error: any) {
      message.error(error.message || 'Failed to delete admin user');
    }
  };

  const openCreateModal = () => {
    createForm.resetFields();
    createForm.setFieldsValue({
      role: 'admin',
      isSuperAdmin: false,
      tenantId: isSuperAdmin ? undefined : tenantScopeId,
    });
    setCreateModalVisible(true);
  };

  const openEditModal = (record: AdminUser) => {
    setSelectedUser(record);
    editForm.setFieldsValue({
      username: record.username,
      email: record.email,
      displayName: record.displayName,
      role: record.role === 'super_admin' ? 'admin' : record.role,
      tenantId: record.tenantId,
      isSuperAdmin: record.isSuperAdmin,
      isActive: record.isActive,
      password: '',
    });
    setEditModalVisible(true);
  };

  const renderScope = (record: AdminUser) => (
    record.isSuperAdmin
      ? <Tag color="gold">Global</Tag>
      : <Tag color="blue">{record.tenantCode || record.tenantName || `Tenant #${record.tenantId}`}</Tag>
  );

  const renderStatus = (isActive: boolean) => (
    <StatusBadge label={isActive ? 'Active' : 'Inactive'} tone={isActive ? 'success' : 'danger'} />
  );

  const renderUserActions = (record: AdminUser) => (
    <Space>
      <Button type="text" icon={<EditOutlined />} aria-label={`Edit ${record.username}`} onClick={() => openEditModal(record)} />
      <Popconfirm
        title="Delete this admin user?"
        onConfirm={() => handleDeleteUser(record.id)}
      >
        <Button type="text" icon={<DeleteOutlined />} aria-label={`Delete ${record.username}`} danger />
      </Popconfirm>
    </Space>
  );

  const filteredUsers = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return users.filter((record) => {
      if (statusFilter === 'active' && !record.isActive) return false;
      if (statusFilter === 'inactive' && record.isActive) return false;
      if (scopeFilter === 'global' && !record.isSuperAdmin) return false;
      if (scopeFilter === 'tenant' && record.isSuperAdmin) return false;
      if (!query) return true;
      return [record.username, record.email, record.displayName, record.role, record.tenantName, record.tenantCode]
        .some((field) => String(field || '').toLowerCase().includes(query));
    });
  }, [users, searchText, statusFilter, scopeFilter]);

  const filterControls = (
    <>
      <Input
        prefix={<SearchOutlined />}
        placeholder="Search username, email, or name..."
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
      {isSuperAdmin && (
        <Select
          value={scopeFilter}
          onChange={setScopeFilter}
          style={{ width: 150 }}
          options={[
            { label: 'All scopes', value: 'all' },
            { label: 'Super Admin', value: 'global' },
            { label: 'Tenant Scoped', value: 'tenant' },
          ]}
        />
      )}
    </>
  );

  const columns = [
    {
      title: 'Scope',
      key: 'scope',
      render: (_: unknown, record: AdminUser) => renderScope(record),
    },
    {
      title: 'Username',
      dataIndex: 'username',
      key: 'username',
    },
    {
      title: 'Email',
      dataIndex: 'email',
      key: 'email',
    },
    {
      title: 'Display Name',
      dataIndex: 'displayName',
      key: 'displayName',
    },
    {
      title: 'Role',
      key: 'role',
      render: (_: unknown, record: AdminUser) => (
        <Tag color={record.isSuperAdmin ? 'gold' : 'geekblue'}>
          {record.isSuperAdmin ? 'Super Admin' : record.role}
        </Tag>
      ),
    },
    {
      title: 'Status',
      dataIndex: 'isActive',
      key: 'isActive',
      render: renderStatus,
    },
    {
      title: 'Last Login',
      dataIndex: 'lastLoginAt',
      key: 'lastLoginAt',
      render: (value: string | undefined) => value ? new Date(value).toLocaleString() : 'Never',
    },
    {
      title: 'Created',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (value: string) => new Date(value).toLocaleString(),
    },
    {
      title: 'Actions',
      key: 'actions',
      fixed: 'right' as const,
      width: 110,
      render: (_: unknown, record: AdminUser) => renderUserActions(record),
    },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="People & Access"
        title="Admin Users"
        description="Create administrators, assign tenant scope, and keep access status current."
        scopeLabel={isSuperAdmin ? 'Global + tenant-scoped admins' : `Current tenant: ${user?.tenantName || user?.tenantCode}`}
        actions={(
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreateModal}>
            Create
          </Button>
        )}
      />
      <FilterToolbar
        controls={filterControls}
        mobileControls={filterControls}
        actions={<Button icon={<ReloadOutlined />} onClick={loadUsers} loading={loading}>Refresh</Button>}
      />
      <DataTableFrame
        rowKey="id"
        columns={columns}
        dataSource={filteredUsers}
        loading={loading}
        pagination={false}
        mobileCard={(record: AdminUser) => (
          <>
            <strong>{record.displayName || record.username}</strong>
            <div style={{ color: 'var(--portal-muted)' }}>@{record.username}</div>
            <div>{record.email}</div>
            <div>{renderScope(record)}</div>
            <div>
              Role: <Tag color={record.isSuperAdmin ? 'gold' : 'geekblue'}>
                {record.isSuperAdmin ? 'Super Admin' : record.role}
              </Tag>
            </div>
            <div>Last login: {record.lastLoginAt ? new Date(record.lastLoginAt).toLocaleString() : 'Never'}</div>
            {renderStatus(record.isActive)}
            {renderUserActions(record)}
          </>
        )}
      />
      <div className="portal-pagination-footer">
        <span>Showing {users.length ? ((pagination.page - 1) * pagination.pageSize) + 1 : 0}-{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total} admin users</span>
        <Pagination
          current={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          responsive
          showSizeChanger
          showQuickJumper
          showTotal={(total) => `Total ${total} admin users`}
          onChange={(page, pageSize) => setPagination(prev => ({ ...prev, page, pageSize: pageSize || 20 }))}
        />
      </div>

      <Modal
        title="Create Admin User"
        open={createModalVisible}
        onCancel={() => {
          setCreateModalVisible(false);
          createForm.resetFields();
        }}
        onOk={() => createForm.submit()}
        width={620}
      >
        <Form form={createForm} layout="vertical" onFinish={handleCreateUser}>
          {isSuperAdmin && (
            <Form.Item name="isSuperAdmin" label="Super Admin" valuePropName="checked">
              <Switch />
            </Form.Item>
          )}
          {isSuperAdmin && !createIsSuperAdmin && (
            <Form.Item name="tenantId" label="Tenant" rules={[{ required: true, message: 'Please select tenant' }]}>
              <Select options={tenantOptions} />
            </Form.Item>
          )}
          <Form.Item name="username" label="Username" rules={[{ required: true, message: 'Please enter username' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Please enter a valid email' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="password" label="Password" rules={[{ required: true, min: 6, message: 'Password must be at least 6 characters' }]}>
            <Input.Password />
          </Form.Item>
          <Form.Item name="displayName" label="Display Name">
            <Input />
          </Form.Item>
          <Form.Item name="role" label="Role" initialValue="admin">
            <Select options={createRoleOptions} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="Edit Admin User"
        open={editModalVisible}
        onCancel={() => setEditModalVisible(false)}
        onOk={() => editForm.submit()}
        width={620}
      >
        <Form form={editForm} layout="vertical" onFinish={handleUpdateUser}>
          {isSuperAdmin && (
            <Form.Item name="isSuperAdmin" label="Super Admin" valuePropName="checked">
              <Switch />
            </Form.Item>
          )}
          {isSuperAdmin && !editIsSuperAdmin && (
            <Form.Item name="tenantId" label="Tenant" rules={[{ required: true, message: 'Please select tenant' }]}>
              <Select options={tenantOptions} />
            </Form.Item>
          )}
          <Form.Item name="username" label="Username" rules={[{ required: true, message: 'Please enter username' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Please enter a valid email' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="password" label="Password">
            <Input.Password placeholder="Leave empty to keep current password" />
          </Form.Item>
          <Form.Item name="displayName" label="Display Name">
            <Input />
          </Form.Item>
          <Form.Item name="role" label="Role">
            <Select options={editRoleOptions} />
          </Form.Item>
          <Form.Item name="isActive" label="Active" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default AdminUserManagement;
