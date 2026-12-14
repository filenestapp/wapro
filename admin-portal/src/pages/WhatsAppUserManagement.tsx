import React, { useState, useEffect } from 'react';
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
import { useIntl } from 'react-intl';
import apiService from '../services/api';
import PageHeader from '../components/portal/PageHeader';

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

const WhatsAppUserManagement: React.FC = () => {
  const intl = useIntl();
  const [users, setUsers] = useState<WhatsAppUser[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [roles, setRoles] = useState<WhatsAppRole[]>([]);
  const [loading, setLoading] = useState(false);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [selectedUser, setSelectedUser] = useState<WhatsAppUser | null>(null);
  const [selectedTenant, setSelectedTenant] = useState<number | undefined>(undefined);
  const [phoneFilter, setPhoneFilter] = useState('');
  const [debouncedPhoneFilter, setDebouncedPhoneFilter] = useState('');
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });

  useEffect(() => {
    loadTenants();
    loadUsers();
  }, [pagination.page, pagination.pageSize, selectedTenant, debouncedPhoneFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedPhoneFilter(phoneFilter.trim());
      setPagination(prev => prev.page === 1 ? prev : { ...prev, page: 1 });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [phoneFilter]);

  useEffect(() => {
    // Load roles for all tenants initially
    if (tenants.length > 0) {
      tenants.forEach(tenant => loadRoles(tenant.id));
    }
  }, [tenants]);

  useEffect(() => {
    if (selectedTenant) {
      loadRoles(selectedTenant);
    }
  }, [selectedTenant]);

  const loadTenants = async () => {
    try {
      const response = await apiService.getTenants(1, 100); // Load all tenants
      setTenants(response.data || []);
    } catch (error: any) {
      message.error(error.message || 'Failed to load tenants');
      console.error('Load tenants error:', error);
    }
  };

  const loadRoles = async (tenantId: number) => {
    try {
      const response = await apiService.getWhatsAppRoles(tenantId);
      setRoles(response.roles || []);
    } catch (error: any) {
      message.error(error.message || 'Failed to load roles');
      console.error('Load roles error:', error);
    }
  };

  const loadUsers = async () => {
    setLoading(true);
    try {
      const response = await apiService.getUsers(
        pagination.page,
        pagination.pageSize,
        selectedTenant?.toString(),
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

  const handleCreateUser = async (values: any) => {
    try {
      await apiService.createUser(values);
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

    try {
      await apiService.updateUser(selectedUser.id.toString(), values);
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

  const openEditModal = async (user: WhatsAppUser) => {
    setSelectedUser(user);
    // Load roles for the user's tenant
    await loadRoles(user.tenantId);
    editForm.setFieldsValue({
      tenantId: user.tenantId,
      externalId: user.externalId,
      email: user.email,
      displayName: user.displayName,
      phone: user.phone,
      role: user.role,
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
    return tenant ? tenant.name : `Tenant ${tenantId}`;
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
    {
      title: 'Tenant',
      dataIndex: 'tenantId',
      key: 'tenantId',
      render: (tenantId: number) => getTenantName(tenantId),
    },
    {
      title: 'External ID',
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
      render: (whatsappRoleId: number) => {
        const role = roles.find(r => r.id === whatsappRoleId);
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
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setCreateModalVisible(true)}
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
        >
          <Form.Item
            name="tenantId"
            label="Tenant"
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
            label="External ID"
            rules={[{ required: true, message: 'Please enter external ID' }]}
          >
            <Input placeholder="Enter external ID (WhatsApp phone number)" />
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
            rules={[{ required: true, message: 'Please select a WhatsApp role' }]}
          >
            <Select placeholder="Select WhatsApp role">
              {roles.map(role => (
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
        >
          <Form.Item
            name="tenantId"
            label="Tenant"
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
            label="External ID"
            rules={[{ required: true, message: 'Please enter external ID' }]}
          >
            <Input placeholder="Enter external ID (WhatsApp phone number)" />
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
            tooltip="Assign a WhatsApp role to control permissions and actions"
            rules={[{ required: true, message: 'Please select a WhatsApp role' }]}
          >
            <Select placeholder="Select WhatsApp role">
              {roles.map(role => (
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
