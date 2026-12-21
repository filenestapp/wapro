import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Table,
  Button,
  Tag,
  Modal,
  Pagination,
  Form,
  message,
  Space,
  Input,
  Select,
  Tooltip,
  Popconfirm,
  Tabs,
  Checkbox,
  Switch,
  Row,
  Col,
  Divider,
  Descriptions,
} from 'antd';
import { EditOutlined, EyeOutlined, DeleteOutlined, PlusOutlined, SafetyOutlined, AppstoreOutlined, UserOutlined, SettingOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import { defaultExtensionOperations, defaultExtensionPages } from '../config/extensionPermissionCatalog';
import { loadRoleForm, mergeRoleChanges, type RoleSnapshot, type RoleValues } from './tenantRoleConfig';
import apiService from '../services/api';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';
import InspectorDrawer from '../components/portal/InspectorDrawer';

const { Option } = Select;

interface Tenant {
  id: number;
  adminUserId?: number;
  externalId: string;
  name: string;
  locale: string;
  isActive: boolean;
  billingEmail: string;
  createdAt: string;
  updatedAt: string;
  code: string;
  userCount?: number;
}

interface AdminUser {
  id: number;
  username: string;
  displayName: string;
  email: string;
  role: string;
  isActive: boolean;
}

interface WhatsAppRole {
  id: number;
  tenantId: number;
  name: string;
  description?: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

interface Action {
  id: number;
  actionId: string;
  name: string;
  description: string;
  isActive: boolean;
  priority: number;
}

async function readRole(tenantId: number, roleId: number): Promise<RoleSnapshot> {
  const [permissions, assignments] = await Promise.all([
    apiService.getRolePermissions(tenantId, roleId),
    apiService.getRoleActions(tenantId, roleId),
  ]);
  return loadRoleForm(permissions.permissions, assignments.actions, defaultExtensionPages, defaultExtensionOperations);
}

const TenantManagement: React.FC = () => {
  const intl = useIntl();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [selectedTenant, setSelectedTenant] = useState<Tenant | null>(null);
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // WhatsApp Role states
  const [rolesModalVisible, setRolesModalVisible] = useState(false);
  const [roles, setRoles] = useState<WhatsAppRole[]>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [createRoleModalVisible, setCreateRoleModalVisible] = useState(false);
  const [editRoleModalVisible, setEditRoleModalVisible] = useState(false);
  const [configModalVisible, setConfigModalVisible] = useState(false);
  const [selectedRole, setSelectedRole] = useState<WhatsAppRole | null>(null);
  const [createRoleForm] = Form.useForm();
  const [editRoleForm] = Form.useForm();
  const [configForm] = Form.useForm();
  const [actions, setActions] = useState<Action[]>([]);
  const [snapshot, setSnapshot] = useState<RoleSnapshot | null>(null);
  const [savingRole, setSavingRole] = useState(false);
  const saving = useRef(false);
  const configRequest = useRef(0);
  const activeTenant = useRef<number | null>(null);
  useEffect(() => () => { configRequest.current++; activeTenant.current = null; }, []);

  useEffect(() => {
    loadAdminUsers();
    loadTenants();
  }, [pagination.page, pagination.pageSize]);

  const loadAdminUsers = async () => {
    try {
      const response = await apiService.getAdminUsers(1, 100); // Load all admin users
      setAdminUsers(response.data || []);
    } catch (error: any) {
      console.error('❌ Failed to load admin users:', error);
      message.error(error.message || 'Failed to load admin users');
    }
  };

  const loadTenants = async () => {
    setLoading(true);
    try {
      const response = await apiService.getTenants(pagination.page, pagination.pageSize);
      setTenants(response.data || []);
      setPagination(prev => ({ ...prev, total: response.pagination.total }));
    } catch (error: any) {
      message.error(error.message || 'Failed to load tenants');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateTenant = async (values: any) => {
    try {
      await apiService.createTenant(values);
      message.success('Tenant created successfully');
      setCreateModalVisible(false);
      createForm.resetFields();
      loadTenants();
    } catch (error: any) {
      message.error(error.message || 'Failed to create tenant');
    }
  };

  const handleUpdateTenant = async (values: any) => {
    if (!selectedTenant) return;

    try {
      await apiService.updateTenant(selectedTenant.id.toString(), values);
      message.success('Tenant updated successfully');
      setEditModalVisible(false);
      setSelectedTenant(null);
      editForm.resetFields();
      loadTenants();
    } catch (error: any) {
      message.error(error.message || 'Failed to update tenant');
    }
  };

  const handleDeleteTenant = async (tenantId: number) => {
    try {
      await apiService.deleteTenant(tenantId.toString());
      message.success('Tenant deleted successfully');
      loadTenants();
    } catch (error: any) {
      message.error(error.message || 'Failed to delete tenant');
    }
  };

  const openEditModal = (tenant: Tenant) => {
    setSelectedTenant(tenant);
    editForm.setFieldsValue({
      adminUserId: tenant.adminUserId,
      name: tenant.name,
      locale: tenant.locale,
      isActive: tenant.isActive,
      billingEmail: tenant.billingEmail,
    });
    setEditModalVisible(true);
  };

  const getAdminUserName = (adminUserId?: number) => {
    if (!adminUserId) return '-';
    const adminUser = adminUsers.find(u => u.id === adminUserId);
    return adminUser ? `${adminUser.displayName} (${adminUser.username})` : `Admin ${adminUserId}`;
  };

  const openViewModal = (tenant: Tenant) => {
    setSelectedTenant(tenant);
    setViewModalVisible(true);
  };

  const renderTenantStatus = (isActive: boolean) => (
    <StatusBadge label={isActive ? 'Active' : 'Inactive'} tone={isActive ? 'success' : 'danger'} />
  );

  // WhatsApp Role Management Functions
  const openRolesModal = async (tenant: Tenant) => {
    setSelectedTenant(tenant);
    activeTenant.current = tenant.id;
    configRequest.current++;
    setRoles([]);
    setRolesModalVisible(true);
    await loadRoles(tenant.id);
  };

  const loadRoles = async (tenantId: number) => {
    setRolesLoading(true);
    try {
      const response = await apiService.getWhatsAppRoles(tenantId);
      if (activeTenant.current === tenantId) setRoles(response.roles || []);
    } catch (error: any) {
      message.error(error.message || 'Failed to load roles');
    } finally {
      if (activeTenant.current === tenantId) setRolesLoading(false);
    }
  };

  const handleCreateRole = async (values: any) => {
    if (!selectedTenant) return;
    try {
      await apiService.createWhatsAppRole(selectedTenant.id, values);
      message.success('Role created successfully');
      setCreateRoleModalVisible(false);
      createRoleForm.resetFields();
      loadRoles(selectedTenant.id);
    } catch (error: any) {
      message.error(error.message || 'Failed to create role');
    }
  };

  const handleUpdateRole = async (values: any) => {
    if (!selectedTenant || !selectedRole) return;
    try {
      await apiService.updateWhatsAppRole(selectedTenant.id, selectedRole.id, values);
      message.success('Role updated successfully');
      setEditRoleModalVisible(false);
      setSelectedRole(null);
      editRoleForm.resetFields();
      loadRoles(selectedTenant.id);
    } catch (error: any) {
      message.error(error.message || 'Failed to update role');
    }
  };

  const handleDeleteRole = async (roleId: number) => {
    if (!selectedTenant) return;
    try {
      await apiService.deleteWhatsAppRole(selectedTenant.id, roleId);
      message.success('Role deleted successfully');
      loadRoles(selectedTenant.id);
    } catch (error: any) {
      message.error(error.message || 'Failed to delete role');
    }
  };

  const openEditRoleModal = (role: WhatsAppRole) => {
    configRequest.current++;
    setSelectedRole(role);
    editRoleForm.setFieldsValue({
      name: role.name,
      description: role.description,
      isDefault: role.isDefault,
    });
    setEditRoleModalVisible(true);
  };

  const closeConfigModal = () => {
    configRequest.current++;
    setConfigModalVisible(false);
    setSelectedRole(null);
    setSnapshot(null);
    setActions([]);
    configForm.resetFields();
  };

  const openConfigModal = async (role: WhatsAppRole) => {
    if (!selectedTenant) return;
    const tenantId = selectedTenant.id;
    const request = ++configRequest.current;
    try {
      const [roleData, catalog] = await Promise.all([
        readRole(tenantId, role.id),
        apiService.getActions(tenantId, 1, 100),
      ]);
      if (request !== configRequest.current || activeTenant.current !== tenantId) return;
      if (!Array.isArray(catalog.data)) throw new Error('Missing action catalog');
      setActions(catalog.data);
      setSnapshot(roleData);
      setSelectedRole(role);
      configForm.setFieldsValue(roleData.values);
      setConfigModalVisible(true);
    } catch {
      if (request === configRequest.current) {
        message.error(intl.locale === 'zh'
          ? '暂时无法读取角色权限。请重新点击配置按钮重试。'
          : 'Role permissions are unavailable. Select Configure again to retry.');
      }
    }
  };

  const handleUpdateRoleConfig = async (values: RoleValues) => {
    if (!selectedTenant || !selectedRole || !snapshot || saving.current) return;
    saving.current = true;
    const { id: tenantId } = selectedTenant;
    const { id: roleId } = selectedRole;
    const request = configRequest.current;
    setSavingRole(true);
    try {
      // Re-read immediately before saving. This editor displays only part of the catalog.
      const current = await readRole(tenantId, roleId);
      if (request !== configRequest.current || activeTenant.current !== tenantId) return;
      const changes = mergeRoleChanges(snapshot, current, values, actions.map(action => action.id));
      if (changes.permissions) await apiService.updateRolePermissions(tenantId, roleId, changes.permissions);
      if (request !== configRequest.current || activeTenant.current !== tenantId) return;
      if (changes.actions) await apiService.updateRoleActions(tenantId, roleId, changes.actions);
      message.success('Role configuration updated successfully');
      closeConfigModal();
      loadRoles(tenantId);
    } catch {
      message.error(intl.locale === 'zh'
        ? '无法确认角色配置已保存。请重新打开配置，核对权限后重试。'
        : 'Could not confirm the role settings. Reopen Configure and check the permissions before retrying.');
    } finally {
      saving.current = false;
      setSavingRole(false);
    }
  };

  const renderTenantActions = (record: Tenant) => (
    <Space>
      <Tooltip title="View Details">
        <Button
          type="text"
          icon={<EyeOutlined />}
          aria-label={`View ${record.name}`}
          onClick={() => openViewModal(record)}
        />
      </Tooltip>
      <Tooltip title="Manage WhatsApp Roles">
        <Button
          type="text"
          icon={<UserOutlined />}
          aria-label={`Manage WhatsApp roles for ${record.name}`}
          onClick={() => openRolesModal(record)}
        />
      </Tooltip>
      <Tooltip title="Edit Tenant">
        <Button
          type="text"
          icon={<EditOutlined />}
          aria-label={`Edit ${record.name}`}
          onClick={() => openEditModal(record)}
        />
      </Tooltip>
      <Popconfirm
        title="Are you sure you want to delete this tenant?"
        onConfirm={() => handleDeleteTenant(record.id)}
        okText="Yes"
        cancelText="No"
      >
        <Tooltip title="Delete Tenant">
          <Button
            type="text"
            icon={<DeleteOutlined />}
            aria-label={`Delete ${record.name}`}
            danger
          />
        </Tooltip>
      </Popconfirm>
    </Space>
  );

  const filteredTenants = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return tenants.filter((tenant) => {
      if (statusFilter === 'active' && !tenant.isActive) return false;
      if (statusFilter === 'inactive' && tenant.isActive) return false;
      if (!query) return true;
      return [tenant.name, tenant.code, tenant.externalId, tenant.billingEmail]
        .some((field) => String(field || '').toLowerCase().includes(query));
    });
  }, [tenants, searchText, statusFilter]);

  const filterControls = (
    <>
      <Input
        prefix={<SearchOutlined />}
        placeholder="Search name, code, or billing email..."
        value={searchText}
        onChange={(e) => setSearchText(e.target.value)}
        style={{ width: 280 }}
        allowClear
      />
      <Select
        value={statusFilter}
        onChange={setStatusFilter}
        style={{ width: 150 }}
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
      title: 'ID',
      dataIndex: 'id',
      key: 'id',
      width: 80,
    },
    {
      title: 'Admin User',
      dataIndex: 'adminUserId',
      key: 'adminUserId',
      render: (adminUserId: number) => getAdminUserName(adminUserId),
    },
    {
      title: 'External ID',
      dataIndex: 'externalId',
      key: 'externalId',
    },
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
    },
    {
      title: 'Code',
      dataIndex: 'code',
      key: 'code',
    },
    {
      title: 'Locale',
      dataIndex: 'locale',
      key: 'locale',
      render: (locale: string) => (
        <Tag color={locale === 'en' ? 'purple' : 'green'}>
          {locale.toUpperCase()}
        </Tag>
      ),
    },
    {
      title: 'Status',
      dataIndex: 'isActive',
      key: 'isActive',
      render: renderTenantStatus,
    },
    {
      title: 'Users',
      dataIndex: 'userCount',
      key: 'userCount',
      render: (userCount?: number) => userCount ?? 0,
    },
    {
      title: 'Billing Email',
      dataIndex: 'billingEmail',
      key: 'billingEmail',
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
      width: 165,
      render: renderTenantActions,
    },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="Platform Control"
        title="Tenants"
        description="Manage tenant records, billing contacts, locale, and WhatsApp role configuration."
        actions={(
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setCreateModalVisible(true)}
          >
            Create Tenant
          </Button>
        )}
      />
      <FilterToolbar
        controls={filterControls}
        mobileControls={filterControls}
        actions={<Button icon={<ReloadOutlined />} onClick={loadTenants} loading={loading}>Refresh</Button>}
      />
      <DataTableFrame
        columns={columns}
        dataSource={filteredTenants}
        rowKey="id"
        loading={loading}
        pagination={false}
        mobileCard={(record: Tenant) => (
          <>
            <strong>{record.name}</strong>
            <div className="portal-code">{record.code}</div>
            {renderTenantStatus(record.isActive)}
            <div>Users: {record.userCount ?? 0}</div>
            <Button type="link" icon={<UserOutlined />} onClick={() => openRolesModal(record)}>
              Manage Roles
            </Button>
            {renderTenantActions(record)}
          </>
        )}
      />
      <div className="portal-pagination-footer">
        <span>Showing {tenants.length ? ((pagination.page - 1) * pagination.pageSize) + 1 : 0}-{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total} tenants</span>
        <Pagination
          current={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          responsive
          showSizeChanger
          showQuickJumper
          showTotal={(total) => `Total ${total} tenants`}
          onChange={(page, pageSize) => {
            setPagination(prev => ({ ...prev, page, pageSize: pageSize || 20 }));
          }}
        />
      </div>

      {/* Create Tenant Modal */}
      <Modal
        title="Create Tenant"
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
          onFinish={handleCreateTenant}
        >
          <Form.Item
            name="adminUserId"
            label="Admin User"
          >
            <Select placeholder="Select admin user" allowClear>
              {adminUsers.map(user => (
                <Option key={user.id} value={user.id}>
                  {user.displayName} ({user.username})
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item
            name="externalId"
            label="External ID"
            rules={[{ required: true, message: 'Please enter external ID' }]}
          >
            <Input placeholder="Enter external ID" />
          </Form.Item>
          <Form.Item
            name="name"
            label="Name"
            rules={[{ required: true, message: 'Please enter tenant name' }]}
          >
            <Input placeholder="Enter tenant name" />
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
            name="billingEmail"
            label="Billing Email"
            rules={[
              { required: true, message: 'Please enter billing email' },
              { type: 'email', message: 'Please enter a valid email' }
            ]}
          >
            <Input placeholder="Enter billing email" />
          </Form.Item>
          <Form.Item
            name="isActive"
            label="Status"
            initialValue={true}
          >
            <Select>
              <Option value={true}>Active</Option>
              <Option value={false}>Inactive</Option>
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      {/* Edit Tenant Modal */}
      <Modal
        title="Edit Tenant"
        open={editModalVisible}
        onCancel={() => {
          setEditModalVisible(false);
          setSelectedTenant(null);
          editForm.resetFields();
        }}
        onOk={() => editForm.submit()}
        width={600}
      >
        <Form
          form={editForm}
          layout="vertical"
          onFinish={handleUpdateTenant}
        >
          <Form.Item
            name="adminUserId"
            label="Admin User"
          >
            <Select placeholder="Select admin user" allowClear>
              {adminUsers.map(user => (
                <Option key={user.id} value={user.id}>
                  {user.displayName} ({user.username})
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item
            name="name"
            label="Name"
            rules={[{ required: true, message: 'Please enter tenant name' }]}
          >
            <Input placeholder="Enter tenant name" />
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
            name="billingEmail"
            label="Billing Email"
            rules={[
              { required: true, message: 'Please enter billing email' },
              { type: 'email', message: 'Please enter a valid email' }
            ]}
          >
            <Input placeholder="Enter billing email" />
          </Form.Item>
          <Form.Item
            name="isActive"
            label="Status"
          >
            <Select>
              <Option value={true}>Active</Option>
              <Option value={false}>Inactive</Option>
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      {/* View Tenant Drawer */}
      <InspectorDrawer
        title="Tenant Details"
        open={viewModalVisible}
        onClose={() => {
          setViewModalVisible(false);
          setSelectedTenant(null);
        }}
      >
        {selectedTenant && (
          <Descriptions column={1} bordered size="small">
            <Descriptions.Item label="ID">{selectedTenant.id}</Descriptions.Item>
            <Descriptions.Item label="Admin User">{getAdminUserName(selectedTenant.adminUserId)}</Descriptions.Item>
            <Descriptions.Item label="External ID"><span className="portal-code">{selectedTenant.externalId}</span></Descriptions.Item>
            <Descriptions.Item label="Name">{selectedTenant.name}</Descriptions.Item>
            <Descriptions.Item label="Code"><span className="portal-code">{selectedTenant.code}</span></Descriptions.Item>
            <Descriptions.Item label="Locale">
              <Tag color={selectedTenant.locale === 'en' ? 'purple' : 'green'}>
                {selectedTenant.locale.toUpperCase()}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="Status">
              {renderTenantStatus(selectedTenant.isActive)}
            </Descriptions.Item>
            <Descriptions.Item label="Billing Email">{selectedTenant.billingEmail}</Descriptions.Item>
            <Descriptions.Item label="Created At">{new Date(selectedTenant.createdAt).toLocaleString()}</Descriptions.Item>
            <Descriptions.Item label="Updated At">{new Date(selectedTenant.updatedAt).toLocaleString()}</Descriptions.Item>
          </Descriptions>
        )}
      </InspectorDrawer>

      {/* WhatsApp Roles Management Modal */}
      <Modal
        title={`WhatsApp Roles - ${selectedTenant?.name || ''}`}
        open={rolesModalVisible}
        onCancel={() => {
          activeTenant.current = null;
          configRequest.current++;
          setRolesModalVisible(false);
          setSelectedTenant(null);
          setRoles([]);
        }}
        footer={null}
        width={1200}
      >
        <div style={{ marginBottom: 16 }}>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setCreateRoleModalVisible(true)}
          >
            Create Role
          </Button>
        </div>

        <Table
          dataSource={roles}
          loading={rolesLoading}
          rowKey="id"
          pagination={false}
          columns={[
            {
              title: 'ID',
              dataIndex: 'id',
              key: 'id',
              width: 80,
            },
            {
              title: 'Name',
              dataIndex: 'name',
              key: 'name',
            },
            {
              title: 'Description',
              dataIndex: 'description',
              key: 'description',
            },
            {
              title: 'Default',
              dataIndex: 'isDefault',
              key: 'isDefault',
              render: (isDefault: boolean) => (
                <Tag color={isDefault ? 'blue' : 'default'}>
                  {isDefault ? 'Yes' : 'No'}
                </Tag>
              ),
            },
            {
              title: 'Created At',
              dataIndex: 'createdAt',
              key: 'createdAt',
              render: (date: string) => new Date(date).toLocaleString(),
            },
            {
              title: 'Actions',
              key: 'actions',
              render: (record: WhatsAppRole) => (
                <Space>
                  <Tooltip title="Configure Permissions & Actions">
                    <Button
                      type="text"
                      icon={<SettingOutlined />}
                      onClick={() => openConfigModal(record)}
                    />
                  </Tooltip>
                  <Tooltip title="Edit Role">
                    <Button
                      type="text"
                      icon={<EditOutlined />}
                      onClick={() => openEditRoleModal(record)}
                    />
                  </Tooltip>
                  <Popconfirm
                    title="Are you sure you want to delete this role?"
                    onConfirm={() => handleDeleteRole(record.id)}
                    okText="Yes"
                    cancelText="No"
                  >
                    <Tooltip title="Delete Role">
                      <Button
                        type="text"
                        danger
                        icon={<DeleteOutlined />}
                      />
                    </Tooltip>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Modal>

      {/* Create Role Modal */}
      <Modal
        title="Create WhatsApp Role"
        open={createRoleModalVisible}
        onCancel={() => {
          setCreateRoleModalVisible(false);
          createRoleForm.resetFields();
        }}
        onOk={() => createRoleForm.submit()}
      >
        <Form
          form={createRoleForm}
          layout="vertical"
          onFinish={handleCreateRole}
        >
          <Form.Item
            name="name"
            label="Role Name"
            rules={[{ required: true, message: 'Please enter role name' }]}
          >
            <Input placeholder="Enter role name" />
          </Form.Item>
          <Form.Item
            name="description"
            label="Description"
          >
            <Input.TextArea placeholder="Enter role description" rows={3} />
          </Form.Item>
          <Form.Item
            name="isDefault"
            label="Default Role"
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      {/* Edit Role Modal */}
      <Modal
        title="Edit WhatsApp Role"
        open={editRoleModalVisible}
        onCancel={() => {
          setEditRoleModalVisible(false);
          setSelectedRole(null);
          editRoleForm.resetFields();
        }}
        onOk={() => editRoleForm.submit()}
      >
        <Form
          form={editRoleForm}
          layout="vertical"
          onFinish={handleUpdateRole}
        >
          <Form.Item
            name="name"
            label="Role Name"
            rules={[{ required: true, message: 'Please enter role name' }]}
          >
            <Input placeholder="Enter role name" />
          </Form.Item>
          <Form.Item
            name="description"
            label="Description"
          >
            <Input.TextArea placeholder="Enter role description" rows={3} />
          </Form.Item>
          <Form.Item
            name="isDefault"
            label="Default Role"
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      {/* Configure Permissions & Actions Modal */}
      <Modal
        title={`Configure Permissions & Actions - ${selectedRole?.name}`}
        open={configModalVisible}
        confirmLoading={savingRole}
        cancelButtonProps={{ disabled: savingRole }}
        onCancel={() => { if (!saving.current) closeConfigModal(); }}
        onOk={() => configForm.submit()}
        width={900}
      >
        <Form
          form={configForm}
          layout="vertical"
          onFinish={handleUpdateRoleConfig}
        >
          <Tabs
            items={[
              {
                key: 'permissions',
                label: (
                  <span>
                    <SafetyOutlined /> Permissions
                  </span>
                ),
                children: (
                  <div>
                    <Divider orientation="left">Feature Permissions</Divider>
                    <Row gutter={[16, 16]}>
                      <Col span={8}>
                        <Form.Item
                          name="smartReply"
                          label="Smart Reply"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name="translate"
                          label="Translate"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name="screenshot"
                          label="Screenshot"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name="quickReply"
                          label="Quick Reply"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name="messageFunctions"
                          label="Message Functions"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                    </Row>

                    <Divider orientation="left">Page Permissions</Divider>
                    <Row gutter={[16, 16]}>
                      <Col span={8}>
                        <Form.Item
                          name="page_dashboard"
                          label="Dashboard"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name="page_contacts"
                          label="Contacts"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name="page_bulkMessage"
                          label="Bulk Message"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name="page_knowledgeBase"
                          label="Knowledge Base"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name="page_todolist"
                          label="Todo List"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name="page_settings"
                          label="Settings"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                      </Col>
                    </Row>
                  </div>
                ),
              },
              {
                key: 'actions',
                label: (
                  <span>
                    <AppstoreOutlined /> Actions
                  </span>
                ),
                children: (
                  <Form.Item
                    name="actionIds"
                    label="Available Actions"
                  >
                    <Checkbox.Group style={{ width: '100%' }}>
                      <Row gutter={[16, 8]}>
                        {actions.map(action => (
                          <Col span={12} key={action.id}>
                            <Checkbox value={action.id}>
                              <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  <Tag color={action.isActive ? 'green' : 'red'}>
                                    {action.isActive ? 'Active' : 'Inactive'}
                                  </Tag>
                                  <span style={{ fontWeight: 500 }}>{action.name}</span>
                                </div>
                                {action.description && (
                                  <div style={{ fontSize: '12px', color: '#666', marginTop: 2 }}>
                                    {action.description}
                                  </div>
                                )}
                              </div>
                            </Checkbox>
                          </Col>
                        ))}
                      </Row>
                    </Checkbox.Group>
                  </Form.Item>
                ),
              },
            ]}
          />
        </Form>
      </Modal>
    </div>
  );
};

export default TenantManagement;
