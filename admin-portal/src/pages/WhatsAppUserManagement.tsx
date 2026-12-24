import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Table,
  Card,
  Button,
  Tag,
  Modal,
  Form,
  message,
  Space,
  Input,
  Select,
  Tooltip,
  Popconfirm,
  Switch,
} from 'antd';
import { EditOutlined, DeleteOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import PageHeader from '../components/portal/PageHeader';
import { useAuth } from '../contexts/AuthContext';

const { Option } = Select;

interface WhatsAppRole {
  id: number;
  tenantId: number;
  name: string;
  description: string;
  isActive: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

interface WhatsAppUser {
  id: number;
  tenantId: number;
  externalId: string;
  email: string;
  displayName: string;
  phone: string;
  role: string;
  whatsappRoleId?: number;
  status: string;
  locale: string;
  permissions: string;
  lastLoginAt?: string;
  profileImage: string;
  createdAt: string;
  updatedAt: string;
}

interface Tenant {
  id: number;
  externalId: string;
  name: string;
  isActive: boolean;
}

// The owner's own account has no WhatsApp role and keeps all rights of the plan.
const isAccountOwner = (user: WhatsAppUser | null) => user?.role === 'owner' && Boolean(user.email);

const WhatsAppUserManagement: React.FC = () => {
  const { user: adminUser, isSuperAdmin, tenantScopeId, hasPermission } = useAuth();
  const canListTenants = isSuperAdmin && hasPermission('tenants:list');
  const [users, setUsers] = useState<WhatsAppUser[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  // Roles are tenant-scoped: keep one list per tenant so concurrent loads never overwrite each other.
  const [rolesByTenant, setRolesByTenant] = useState<Record<number, WhatsAppRole[]>>({});
  const requestedRoleTenants = useRef(new Set<number>());
  const [loading, setLoading] = useState(false);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [selectedUser, setSelectedUser] = useState<WhatsAppUser | null>(null);
  const [selectedTenant, setSelectedTenant] = useState<number | undefined>(undefined);
  const [phoneFilter, setPhoneFilter] = useState('');
  const [debouncedPhoneFilter, setDebouncedPhoneFilter] = useState('');
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const createTenantId: number | undefined = Form.useWatch('tenantId', createForm);
  const editTenantId: number | undefined = Form.useWatch('tenantId', editForm);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });

  // Tenant admins are always scoped to their own tenant; only super admins may pick one.
  const effectiveTenantFilter = isSuperAdmin ? selectedTenant : tenantScopeId;

  const loadRoles = useCallback(async (tenantId: number | undefined, force = false) => {
    if (!tenantId) return;
    if (!force && requestedRoleTenants.current.has(tenantId)) return;
    requestedRoleTenants.current.add(tenantId);
    try {
      const response = await apiService.getWhatsAppRoles(tenantId);
      setRolesByTenant(prev => ({ ...prev, [tenantId]: response.roles || [] }));
    } catch (error: any) {
      requestedRoleTenants.current.delete(tenantId);
      message.error(error.message || 'Failed to load roles');
      console.error('Load roles error:', error);
    }
  }, []);

  const rolesFor = (tenantId?: number) => (tenantId ? rolesByTenant[tenantId] || [] : []);

  useEffect(() => {
    if (!canListTenants) return;
    apiService
      .getTenants(1, 100)
      .then(response => setTenants(response.data || []))
      .catch((error: any) => {
        message.error(error.message || 'Failed to load tenants');
        console.error('Load tenants error:', error);
      });
  }, [canListTenants]);

  useEffect(() => {
    loadUsers();
  }, [pagination.page, pagination.pageSize, effectiveTenantFilter, debouncedPhoneFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedPhoneFilter(phoneFilter.trim());
      setPagination(prev => prev.page === 1 ? prev : { ...prev, page: 1 });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [phoneFilter]);

  // Load roles for every tenant visible in the current page (and the admin's own tenant).
  useEffect(() => {
    if (!isSuperAdmin) loadRoles(tenantScopeId);
    new Set(users.map(u => u.tenantId)).forEach(tenantId => loadRoles(tenantId));
  }, [users, isSuperAdmin, tenantScopeId, loadRoles]);

  const loadUsers = async () => {
    setLoading(true);
    try {
      const response = await apiService.getUsers(
        pagination.page,
        pagination.pageSize,
        effectiveTenantFilter?.toString(),
        debouncedPhoneFilter,
      );
      setUsers(response.data || []);
      setPagination(prev => ({ ...prev, total: response.pagination.total }));
    } catch (error: any) {
      message.error(error.message || 'Failed to load WhatsApp users');
      console.error('Load WhatsApp users error:', error);
    } finally {
      setLoading(false);
    }
  };

  const defaultRoleId = (tenantId?: number) => rolesFor(tenantId).find(role => role.isDefault)?.id;

  // Pre-select the tenant's default role in the create form once that tenant's roles arrive.
  useEffect(() => {
    if (!createModalVisible || !createTenantId) return;
    if (createForm.getFieldValue('whatsappRoleId') !== undefined) return;
    const fallback = defaultRoleId(createTenantId);
    if (fallback !== undefined) createForm.setFieldsValue({ whatsappRoleId: fallback });
  }, [createModalVisible, createTenantId, rolesByTenant]);

  const openCreateModal = () => {
    const tenantId = isSuperAdmin ? selectedTenant : tenantScopeId;
    createForm.resetFields();
    createForm.setFieldsValue({ tenantId, whatsappRoleId: defaultRoleId(tenantId) });
    loadRoles(tenantId);
    setCreateModalVisible(true);
  };

  // Switching tenant invalidates the chosen role (role IDs belong to one tenant).
  const handleFormTenantChange = (form: typeof createForm) => (changed: Record<string, any>) => {
    if (!('tenantId' in changed)) return;
    form.setFieldsValue({ whatsappRoleId: defaultRoleId(changed.tenantId) });
    loadRoles(changed.tenantId);
  };

  const handleCreateUser = async (values: any) => {
    try {
      const payload = { ...values, tenantId: isSuperAdmin ? values.tenantId : tenantScopeId };
      // JSON drops undefined: say that the role was cleared. Before the roles have loaded nobody
      // could choose one, so the server picks the default.
      if (payload.whatsappRoleId === undefined && rolesByTenant[payload.tenantId]) payload.whatsappRoleId = null;
      await apiService.createUser(payload);
      message.success('WhatsApp user created successfully');
      setCreateModalVisible(false);
      createForm.resetFields();
      loadUsers();
    } catch (error: any) {
      message.error(error.message || 'Failed to create WhatsApp user');
    }
  };

  const handleUpdateUser = async (values: any) => {
    if (!selectedUser) return;

    const payload = { ...values };
    if (!payload.password) delete payload.password;
    // JSON drops undefined: say that the role was cleared. After a move the server picks the
    // default role of the new tenant instead.
    if (values.whatsappRoleId === undefined && (!isSuperAdmin || values.tenantId === selectedUser.tenantId)) {
      payload.whatsappRoleId = null;
    }
    if (isAccountOwner(selectedUser)) delete payload.whatsappRoleId;
    if (!isSuperAdmin) delete payload.tenantId;

    try {
      await apiService.updateUser(selectedUser.id.toString(), payload);
      message.success('WhatsApp user updated successfully');
      setEditModalVisible(false);
      setSelectedUser(null);
      editForm.resetFields();
      loadUsers();
    } catch (error: any) {
      message.error(error.message || 'Failed to update WhatsApp user');
    }
  };

  const handleDeleteUser = async (userId: number) => {
    try {
      await apiService.deleteUser(userId.toString());
      message.success('WhatsApp user deleted successfully');
      loadUsers();
    } catch (error: any) {
      message.error(error.message || 'Failed to delete WhatsApp user');
    }
  };

  const openEditModal = (user: WhatsAppUser) => {
    setSelectedUser(user);
    loadRoles(user.tenantId);
    editForm.resetFields();
    editForm.setFieldsValue({
      tenantId: user.tenantId,
      externalId: user.externalId,
      email: user.email,
      displayName: user.displayName,
      phone: user.phone,
      whatsappRoleId: user.whatsappRoleId,
      status: user.status,
      locale: user.locale,
      permissions: user.permissions,
      profileImage: user.profileImage,
    });
    setEditModalVisible(true);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active':
        return 'green';
      case 'inactive':
        return 'red';
      case 'pending':
        return 'orange';
      default:
        return 'default';
    }
  };


  const getTenantName = (tenantId: number) => {
    const tenant = tenants.find(t => t.id === tenantId);
    if (tenant) return tenant.name;
    if (tenantId === tenantScopeId && adminUser?.tenantName) return adminUser.tenantName;
    return `Tenant ${tenantId}`;
  };

  const handleTenantChange = (tenantId?: number) => {
    setSelectedTenant(tenantId);
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  const columns = [
    {
      title: 'ID',
      dataIndex: 'id',
      key: 'id',
      width: 80,
    },
    ...(isSuperAdmin
      ? [{
        title: 'Tenant',
        dataIndex: 'tenantId',
        key: 'tenantId',
        render: (tenantId: number) => getTenantName(tenantId),
      }]
      : []),
    {
      title: 'WhatsApp ID',
      dataIndex: 'externalId',
      key: 'externalId',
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
      title: 'Phone',
      dataIndex: 'phone',
      key: 'phone',
    },
    {
      title: 'WhatsApp Role',
      dataIndex: 'whatsappRoleId',
      key: 'whatsappRoleId',
      render: (whatsappRoleId: number | undefined, record: WhatsAppUser) => {
        const role = rolesFor(record.tenantId).find(r => r.id === whatsappRoleId);
        if (!role) return <Tag color="default">No Role</Tag>;
        return (
          <Tag color={role.isDefault ? 'blue' : 'green'}>
            {role.name} {role.isDefault && '(Default)'}
          </Tag>
        );
      },
    },
    {
      title: 'Status',
      dataIndex: 'status',
      key: 'status',
      render: (status: string) => (
        <Tag color={getStatusColor(status)}>
          {status?.toUpperCase()}
        </Tag>
      ),
    },
    {
      title: 'Locale',
      dataIndex: 'locale',
      key: 'locale',
    },
    {
      title: 'Last Login',
      dataIndex: 'lastLoginAt',
      key: 'lastLoginAt',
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
      width: 110,
      render: (record: WhatsAppUser) => (
        <Space>
          <Tooltip title="Edit WhatsApp User">
            <Button
              type="text"
              icon={<EditOutlined />}
              onClick={() => openEditModal(record)}
            />
          </Tooltip>
          <Popconfirm
            title="Are you sure you want to delete this WhatsApp user?"
            onConfirm={() => handleDeleteUser(record.id)}
            okText="Yes"
            cancelText="No"
          >
            <Tooltip title="Delete WhatsApp User">
              <Button
                type="text"
                icon={<DeleteOutlined />}
                danger
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="People & Access"
        title="WhatsApp Users"
        description="Manage WhatsApp user identities, roles, status, and tenant assignment."
        actions={
          <Space wrap>
            <Input
              allowClear
              placeholder="Filter by phone"
              style={{ width: 220 }}
              value={phoneFilter}
              onChange={event => setPhoneFilter(event.target.value)}
            />
            {canListTenants && (
              <Select
                placeholder="Filter by Tenant"
                allowClear
                style={{ width: 200 }}
                value={selectedTenant}
                onChange={handleTenantChange}
              >
                {tenants.map(tenant => (
                  <Option key={tenant.id} value={tenant.id}>
                    {tenant.name}
                  </Option>
                ))}
              </Select>
            )}
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={openCreateModal}
            >
              Create WhatsApp User
            </Button>
            <Button icon={<ReloadOutlined />} onClick={loadUsers} loading={loading}>
              Refresh
            </Button>
          </Space>
        }
      />

      <Card className="portal-card">
        <Table
          columns={columns}
          dataSource={users}
          rowKey="id"
          loading={loading}
          scroll={{ x: 'max-content' }}
          sticky
          pagination={{
            current: pagination.page,
            pageSize: pagination.pageSize,
            total: pagination.total,
            showSizeChanger: true,
            showQuickJumper: true,
            showTotal: (total) => `Total ${total} WhatsApp users`,
            onChange: (page, pageSize) => {
              setPagination(prev => ({ ...prev, page, pageSize: pageSize || 20 }));
            },
          }}
        />
      </Card>

      {/* Create WhatsApp User Modal */}
      <Modal
        title="Create WhatsApp User"
        open={createModalVisible}
        forceRender
        onCancel={() => {
          setCreateModalVisible(false);
          createForm.resetFields();
        }}
        onOk={() => createForm.submit()}
        width={600}
      >
        <Form
          form={createForm}
          layout="vertical"
          onFinish={handleCreateUser}
          onValuesChange={handleFormTenantChange(createForm)}
        >
          <Form.Item
            name="tenantId"
            label="Tenant"
            hidden={!isSuperAdmin}
            rules={[{ required: true, message: 'Please select tenant' }]}
          >
            <Select placeholder="Select tenant">
              {tenants.map(tenant => (
                <Option key={tenant.id} value={tenant.id}>
                  {tenant.name}
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item
            name="externalId"
            label="WhatsApp number"
            rules={[{ required: true, message: 'Please enter the WhatsApp number' }]}
          >
            <Input placeholder="With country code, for example +65 8000 1111" />
          </Form.Item>
          <Form.Item
            name="email"
            label="Email"
            rules={[
              { required: true, message: 'Please enter email' },
              { type: 'email', message: 'Please enter a valid email' }
            ]}
          >
            <Input placeholder="Enter email" />
          </Form.Item>
          <Form.Item
            name="password"
            label="Password"
            rules={[
              { required: true, message: 'Please enter password' },
              { min: 6, message: 'Password must be at least 6 characters' }
            ]}
          >
            <Input.Password placeholder="Enter password" />
          </Form.Item>
          <Form.Item
            name="displayName"
            label="Display Name"
          >
            <Input placeholder="Enter display name" />
          </Form.Item>
          <Form.Item
            name="phone"
            label="Phone"
          >
            <Input placeholder="Enter phone number" />
          </Form.Item>
          <Form.Item
            name="whatsappRoleId"
            label="WhatsApp Role"
            tooltip="Assign a WhatsApp role to control permissions and actions"
          >
            <Select placeholder={createTenantId ? 'Select WhatsApp role' : 'Select a tenant first'} disabled={!createTenantId} allowClear>
              {rolesFor(createTenantId).map(role => (
                <Option key={role.id} value={role.id}>
                  {role.name} {role.isDefault && '(Default)'}
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item
            name="status"
            label="Status"
            initialValue="active"
          >
            <Select>
              <Option value="active">Active</Option>
              <Option value="inactive">Inactive</Option>
              <Option value="pending">Pending</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="locale"
            label="Locale"
            initialValue="en"
          >
            <Select>
              <Option value="en">English</Option>
              <Option value="zh">中文</Option>
              <Option value="es">Español</Option>
              <Option value="fr">Français</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="permissions"
            label="Permissions"
          >
            <Input.TextArea placeholder="Enter permissions (JSON format)" />
          </Form.Item>
          <Form.Item
            name="profileImage"
            label="Profile Image URL"
          >
            <Input placeholder="Enter profile image URL" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Edit WhatsApp User Modal */}
      <Modal
        title="Edit WhatsApp User"
        open={editModalVisible}
        forceRender
        onCancel={() => {
          setEditModalVisible(false);
          setSelectedUser(null);
          editForm.resetFields();
        }}
        onOk={() => editForm.submit()}
        width={600}
      >
        <Form
          form={editForm}
          layout="vertical"
          onFinish={handleUpdateUser}
          onValuesChange={handleFormTenantChange(editForm)}
        >
          <Form.Item
            name="tenantId"
            label="Tenant"
            hidden={!isSuperAdmin}
            rules={[{ required: true, message: 'Please select tenant' }]}
          >
            <Select placeholder="Select tenant">
              {tenants.map(tenant => (
                <Option key={tenant.id} value={tenant.id}>
                  {tenant.name}
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item
            name="externalId"
            label="WhatsApp number"
            rules={[{ required: true, message: 'Please enter the WhatsApp number' }]}
          >
            <Input placeholder="With country code, for example +65 8000 1111" />
          </Form.Item>
          <Form.Item
            name="email"
            label="Email"
            rules={[
              { required: true, message: 'Please enter email' },
              { type: 'email', message: 'Please enter a valid email' }
            ]}
          >
            <Input placeholder="Enter email" />
          </Form.Item>
          <Form.Item
            name="password"
            label="Password (leave empty to keep current)"
            rules={[
              { min: 6, message: 'Password must be at least 6 characters' }
            ]}
          >
            <Input.Password placeholder="Enter new password (optional)" />
          </Form.Item>
          <Form.Item
            name="displayName"
            label="Display Name"
          >
            <Input placeholder="Enter display name" />
          </Form.Item>
          <Form.Item
            name="phone"
            label="Phone"
          >
            <Input placeholder="Enter phone number" />
          </Form.Item>
          <Form.Item
            name="whatsappRoleId"
            label="WhatsApp Role"
            hidden={isAccountOwner(selectedUser)}
            tooltip="Assign a WhatsApp role to control permissions and actions"
          >
            <Select placeholder="Select WhatsApp role" allowClear>
              {rolesFor(editTenantId).map(role => (
                <Option key={role.id} value={role.id}>
                  {role.name} {role.isDefault && '(Default)'}
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item
            name="status"
            label="Status"
          >
            <Select>
              <Option value="active">Active</Option>
              <Option value="inactive">Inactive</Option>
              <Option value="pending">Pending</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="locale"
            label="Locale"
          >
            <Select>
              <Option value="en">English</Option>
              <Option value="zh">中文</Option>
              <Option value="es">Español</Option>
              <Option value="fr">Français</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="permissions"
            label="Permissions"
          >
            <Input.TextArea placeholder="Enter permissions (JSON format)" />
          </Form.Item>
          <Form.Item
            name="profileImage"
            label="Profile Image URL"
          >
            <Input placeholder="Enter profile image URL" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default WhatsAppUserManagement;
