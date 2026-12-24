import React, { useState, useEffect, useRef } from 'react';
import { useIntl } from 'react-intl';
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
  Checkbox,
  Row,
  Col,
  Divider,
  Tabs,
} from 'antd';
import { EditOutlined, DeleteOutlined, PlusOutlined, AppstoreOutlined, SafetyOutlined, SettingOutlined, ReloadOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import {
  defaultExtensionOperations,
  defaultExtensionPages,
  extensionPermissionModules,
  optInExtensionOperationKeys,
  optInExtensionPageKeys,
  resolveRolePermissionMap,
} from '../config/extensionPermissionCatalog';

interface RolePermission {
  smartReply: boolean;
  translate: boolean;
  screenshot: boolean;
  quickReply: boolean;
  messageFunctions: boolean;
  pages: Record<string, boolean>;
  operations: Record<string, boolean>;
}

interface Action {
  id: number;
  actionId: string;
  name: string;
  description: string;
  isActive: boolean;
  priority: number;
}

interface WhatsAppRole {
  id: number;
  tenantId: number;
  name: string;
  description: string;
  isActive: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  actions?: Action[];
}

interface RoleActionAssignment {
  actionId: number;
  actionCode?: string;
  name?: string;
  icon?: string;
  label?: string;
  description?: string;
  checked: number;
}

interface TenantOption {
  id: number;
  name: string;
  code?: string;
}

const WhatsAppRoleManagement: React.FC = () => {
  const { isSuperAdmin, tenantScopeId, user } = useAuth();
  const [roles, setRoles] = useState<WhatsAppRole[]>([]);
  const configRequest = useRef(0);
  const { locale } = useIntl();
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [actions, setActions] = useState<Action[]>([]);
  const [loading, setLoading] = useState(false);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [configModalVisible, setConfigModalVisible] = useState(false);
  const [selectedRole, setSelectedRole] = useState<WhatsAppRole | null>(null);
  const [selectedRoleActions, setSelectedRoleActions] = useState<RoleActionAssignment[]>([]);
  const [selectedRolePermissions, setSelectedRolePermissions] = useState<RolePermission | null>(null);
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [configForm] = Form.useForm();
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [tenantId, setTenantId] = useState<number | undefined>(tenantScopeId);

  useEffect(() => {
    setConfigModalVisible(false);
    setSelectedRolePermissions(null);
    return () => { configRequest.current += 1; };
  }, [tenantId]);

  useEffect(() => {
    if (isSuperAdmin) {
      loadTenants();
    } else if (tenantScopeId) {
      setTenantId(tenantScopeId);
    }
  }, [isSuperAdmin, tenantScopeId]);

  useEffect(() => {
    if (!tenantId) return;
    loadRoles();
    loadActions();
  }, [pagination.page, pagination.pageSize, tenantId]);

  const loadTenants = async () => {
    try {
      const response = await apiService.getTenants(1, 100);
      const tenantList = response.data || [];
      setTenants(tenantList);
      if (!tenantId && tenantList.length > 0) {
        setTenantId(tenantList[0].id);
      }
    } catch (error: any) {
      message.error(error.message || 'Failed to load tenants');
    }
  };

  const loadRoles = async () => {
    if (!tenantId) return;
    setLoading(true);
    try {
      const response = await apiService.getWhatsAppRoles(tenantId);
      const rolesData = response.roles || [];
      setRoles(rolesData);
      setPagination(prev => ({ ...prev, total: rolesData.length }));
    } catch (error: any) {
      message.error(error.message || 'Failed to load WhatsApp roles');
    } finally {
      setLoading(false);
    }
  };

  const loadActions = async () => {
    if (!tenantId) return;
    try {
      const response = await apiService.getActions(tenantId, 1, 100);
      setActions(response.data || response);
    } catch (error: any) {
      message.error(error.message || 'Failed to load actions');
      console.error('Load actions error:', error);
    }
  };

  const loadRoleActions = async (roleId: number) => {
    if (!tenantId) return;
    try {
      const response = await apiService.getRoleActions(tenantId, roleId);
      setSelectedRoleActions(response.actions || []);
    } catch (error: any) {
      message.error(error.message || 'Failed to load role actions');
      console.error('Load role actions error:', error);
    }
  };

  const loadRolePermissions = async (roleId: number) => {
    if (!tenantId) return;
    try {
      const response = await apiService.getRolePermissions(tenantId, roleId);
      setSelectedRolePermissions(response.permissions);
    } catch (error: any) {
      message.error(error.message || 'Failed to load role permissions');
      console.error('Load role permissions error:', error);
    }
  };

  const handleCreateRole = async (values: any) => {
    if (!tenantId) return;
    try {
      await apiService.createWhatsAppRole(tenantId, values);
      message.success('WhatsApp role created successfully');
      setCreateModalVisible(false);
      createForm.resetFields();
      loadRoles();
    } catch (error: any) {
      message.error(error.message || 'Failed to create WhatsApp role');
    }
  };

  const handleUpdateRole = async (values: any) => {
    if (!selectedRole || !tenantId) return;

    try {
      await apiService.updateWhatsAppRole(tenantId, selectedRole.id, values);
      message.success('WhatsApp role updated successfully');
      setEditModalVisible(false);
      setSelectedRole(null);
      editForm.resetFields();
      loadRoles();
    } catch (error: any) {
      message.error(error.message || 'Failed to update WhatsApp role');
    }
  };

  const handleDeleteRole = async (roleId: number) => {
    if (!tenantId) return;
    try {
      await apiService.deleteWhatsAppRole(tenantId, roleId);
      message.success('WhatsApp role deleted successfully');
      loadRoles();
    } catch (error: any) {
      message.error(error.message || 'Failed to delete WhatsApp role');
    }
  };

  const handleUpdateRoleConfig = async (values: any) => {
    if (!selectedRole || !tenantId || !selectedRolePermissions || !configModalVisible) return;

    try {
      const operations = resolveRolePermissionMap(values.operations, defaultExtensionOperations, optInExtensionOperationKeys);
      // Update permissions
      const permissionsData = {
        smartReply: !!operations.smartReply,
        translate: !!operations.translate,
        screenshot: !!operations.screenshot,
        quickReply: !!operations.quickReply,
        messageFunctions: !!operations.messageFunctions,
        pages: resolveRolePermissionMap(values.pages, defaultExtensionPages, optInExtensionPageKeys),
        operations,
      };
      await apiService.updateRolePermissions(tenantId, selectedRole.id, permissionsData);

      // Update actions
      const actionIds = values.actionIds || [];
      const checked = actionIds.map(() => 1);
      await apiService.updateRoleActions(tenantId, selectedRole.id, {
        actionIds,
        checked,
      });

      message.success('Role configuration updated successfully');
      setConfigModalVisible(false);
      setSelectedRole(null);
      setSelectedRoleActions([]);
      setSelectedRolePermissions(null);
      configForm.resetFields();
      loadRoles();
    } catch (error: any) {
      message.error(error.message || 'Failed to update role configuration');
    }
  };

  const openEditModal = (role: WhatsAppRole) => {
    configRequest.current += 1;
    setSelectedRole(role);
    editForm.setFieldsValue({
      name: role.name,
      description: role.description,
      isActive: role.isActive,
      isDefault: role.isDefault,
    });
    setEditModalVisible(true);
  };

  const openConfigModal = async (role: WhatsAppRole) => {
    if (!tenantId) return;
    const request = ++configRequest.current;
    const result = await Promise.all([
      apiService.getRoleActions(tenantId, role.id),
      apiService.getRolePermissions(tenantId, role.id),
    ]).catch(() => null);
    if (request !== configRequest.current) return;

    const roleActionsData = result?.[0]?.actions;
    const permissionsData = result?.[1]?.permissions;
    const validMap = (map: unknown) => map && typeof map === 'object' && !Array.isArray(map)
      && Object.keys(map).length > 0 && Object.values(map).every(value => typeof value === 'boolean');
    if (!Array.isArray(roleActionsData) || permissionsData?.roleUnavailable
        || !validMap(permissionsData?.pages) || !validMap(permissionsData?.operations)) {
      message.error(locale === 'zh'
        ? '暂时无法读取角色权限。请重新点击配置按钮重试。'
        : 'Role permissions are unavailable. Select Configure again to retry.');
      return;
    }

    setSelectedRole(role);
    setSelectedRoleActions(roleActionsData);
    setSelectedRolePermissions(permissionsData);

    // Get checked action IDs directly from the response
    // Note: ra.actionId is the Action table's ID, ra.action.id is also the Action's ID
    // The checkbox uses action.id (Action's ID), so we need to map to that
    const checkedActionIds = roleActionsData
      .filter(ra => ra.checked === 1)
      .map(ra => ra.actionId);

    // Set form values immediately with the loaded data
    configForm.setFieldsValue({
      pages: resolveRolePermissionMap(permissionsData.pages, defaultExtensionPages, optInExtensionPageKeys),
      operations: {
        ...resolveRolePermissionMap(permissionsData.operations, defaultExtensionOperations, optInExtensionOperationKeys),
        smartReply: permissionsData.smartReply ?? true,
        translate: permissionsData.translate ?? true,
        screenshot: permissionsData.screenshot ?? true,
        quickReply: permissionsData.quickReply ?? true,
        messageFunctions: permissionsData.messageFunctions ?? true,
        ...(permissionsData.operations || {}),
      },
      // Actions
      actionIds: checkedActionIds,
    });

    setConfigModalVisible(true);
  };

  const columns = [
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
      render: (name: string) => (
        <Tag color="blue">{name}</Tag>
      ),
    },
    {
      title: 'Description',
      dataIndex: 'description',
      key: 'description',
      ellipsis: {
        showTitle: false,
      },
      render: (description: string) => (
        <Tooltip placement="topLeft" title={description}>
          {description}
        </Tooltip>
      ),
    },
    {
      title: 'Status',
      dataIndex: 'isActive',
      key: 'isActive',
      render: (isActive: boolean, record: WhatsAppRole) => (
        <Space>
          <Tag color={isActive ? 'green' : 'red'}>
            {isActive ? 'Active' : 'Inactive'}
          </Tag>
          {record.isDefault && (
            <Tag color="gold">Default</Tag>
          )}
        </Space>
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
      title: 'Operations',
      key: 'operations',
      fixed: 'right' as const,
      width: 140,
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
              onClick={() => openEditModal(record)}
            />
          </Tooltip>
          <Popconfirm
            title="Delete this WhatsApp role?"
            description="Its users get the default role and sign in again."
            onConfirm={() => handleDeleteRole(record.id)}
            okText="Yes"
            cancelText="No"
          >
            <Tooltip title="Delete Role">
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
        eyebrow="Extension Access"
        title="WhatsApp Roles"
        description="Configure which extension pages and in-page operations each WhatsApp user role can access."
        scopeLabel={tenantId ? (isSuperAdmin ? `Tenant #${tenantId}` : user?.tenantName || user?.tenantCode || `Tenant #${tenantId}`) : 'Select tenant'}
        actions={
          <Space wrap>
            {isSuperAdmin && (
              <Select
                placeholder="Select tenant"
                style={{ width: 220 }}
                value={tenantId}
                onChange={setTenantId}
                options={tenants.map((tenant) => ({
                  label: tenant.code ? `${tenant.name} (${tenant.code})` : tenant.name,
                  value: tenant.id,
                }))}
              />
            )}
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={!tenantId}
              onClick={() => setCreateModalVisible(true)}
            >
              Create WhatsApp Role
            </Button>
            <Button icon={<ReloadOutlined />} onClick={loadRoles} loading={loading} disabled={!tenantId}>
              Refresh
            </Button>
          </Space>
        }
      />

      <Card className="portal-card">
        <Table
          columns={columns}
          dataSource={roles}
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
            showTotal: (total) => `Total ${total} roles`,
            onChange: (page, pageSize) => {
              setPagination(prev => ({ ...prev, page, pageSize: pageSize || 20 }));
            },
          }}
        />
      </Card>

      {/* Create Role Modal */}
      <Modal
        title="Create WhatsApp Role"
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
          onFinish={handleCreateRole}
        >
          <Form.Item
            name="name"
            label="Role Name"
            rules={[{ required: true, message: 'Please enter role name' }]}
          >
            <Input placeholder="e.g., admin, user, moderator" />
          </Form.Item>

          <Form.Item
            name="description"
            label="Description"
          >
            <Input.TextArea placeholder="Description of this role" rows={3} />
          </Form.Item>

          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="isActive"
                label="Active"
                valuePropName="checked"
                initialValue={true}
              >
                <Switch />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="isDefault"
                label="Default Role"
                valuePropName="checked"
                initialValue={false}
              >
                <Switch />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* Edit Role Modal */}
      <Modal
        title="Edit WhatsApp Role"
        open={editModalVisible}
        onCancel={() => {
          setEditModalVisible(false);
          setSelectedRole(null);
          editForm.resetFields();
        }}
        onOk={() => editForm.submit()}
        width={600}
      >
        <Form
          form={editForm}
          layout="vertical"
          onFinish={handleUpdateRole}
        >
          <Form.Item
            name="name"
            label="Role Name"
            rules={[{ required: true, message: 'Please enter role name' }]}
          >
            <Input placeholder="e.g., admin, user, moderator" />
          </Form.Item>

          <Form.Item
            name="description"
            label="Description"
          >
            <Input.TextArea placeholder="Description of this role" rows={3} />
          </Form.Item>

          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="isActive"
                label="Active"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="isDefault"
                label="Default Role"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* Configure Permissions & Actions Modal */}
      <Modal
        title={`Configure Permissions & Actions - ${selectedRole?.name}`}
        open={configModalVisible}
        onCancel={() => {
          setConfigModalVisible(false);
          setSelectedRole(null);
          setSelectedRoleActions([]);
          setSelectedRolePermissions(null);
          configForm.resetFields();
        }}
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
                    {extensionPermissionModules.map(module => (
                      <div key={module.key}>
                        <Divider orientation="left">{module.label}</Divider>
                        {module.pages.length > 0 && (
                          <>
                            <div style={{ marginBottom: 8, fontWeight: 600 }}>Pages</div>
                            <Row gutter={[16, 8]}>
                              {module.pages.map(page => (
                                <Col xs={24} md={12} lg={8} key={page.key}>
                                  <Form.Item
                                    name={['pages', page.key]}
                                    label={<Tooltip title={page.description}>{page.label}</Tooltip>}
                                    valuePropName="checked"
                                  >
                                    <Switch />
                                  </Form.Item>
                                </Col>
                              ))}
                            </Row>
                          </>
                        )}
                        {module.operations.length > 0 && (
                          <>
                            <div style={{ margin: '8px 0', fontWeight: 600 }}>Operations</div>
                            <Row gutter={[16, 8]}>
                              {module.operations.map(operation => (
                                <Col xs={24} md={12} lg={8} key={operation.key}>
                                  <Form.Item
                                    name={['operations', operation.key]}
                                    label={<Tooltip title={operation.description}>{operation.label}</Tooltip>}
                                    valuePropName="checked"
                                  >
                                    <Switch />
                                  </Form.Item>
                                </Col>
                              ))}
                            </Row>
                          </>
                        )}
                      </div>
                    ))}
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

export default WhatsAppRoleManagement;
