import React, { useState, useEffect, useRef } from 'react';
import { Button, Form, Input, Modal, Pagination, Popconfirm, Select, Space, message } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import PermissionMatrix, { type MatrixPermission } from '../components/portal/PermissionMatrix';

interface Permission {
  id: number;
  name: string;
  displayName: string;
  resource: string;
  action: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

const PermissionManagement: React.FC = () => {
  const { isSuperAdmin, hasPermission } = useAuth();
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [loading, setLoading] = useState(false);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [selectedPermission, setSelectedPermission] = useState<MatrixPermission | null>(null);
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [resourceFilter, setResourceFilter] = useState<string>();
  const [search, setSearch] = useState('');
  const loadRequestSeq = useRef(0);
  const canCreatePermission = isSuperAdmin && hasPermission('permissions:create');
  const canUpdatePermission = isSuperAdmin && hasPermission('permissions:update');
  const canDeletePermission = isSuperAdmin && hasPermission('permissions:delete');

  useEffect(() => {
    loadPermissions();
  }, [pagination.page, pagination.pageSize, resourceFilter, search]);

  const loadPermissions = async () => {
    const requestSeq = ++loadRequestSeq.current;
    setLoading(true);
    try {
      const response = await apiService.getPermissions(pagination.page, pagination.pageSize, {
        resource: resourceFilter,
        search: search.trim() || undefined,
      });
      if (requestSeq !== loadRequestSeq.current) return;
      setPermissions(response.data || []);
      setPagination(prev => ({ ...prev, total: response.pagination.total }));
    } catch (error: any) {
      if (requestSeq === loadRequestSeq.current) {
        message.error(error.message || 'Failed to load permissions');
        console.error('Load permissions error:', error);
      }
    } finally {
      if (requestSeq === loadRequestSeq.current) {
        setLoading(false);
      }
    }
  };

  const moduleOptions = [
    { label: 'Admin Users', value: 'admin_users' },
    { label: 'Analytics', value: 'analytics' },
    { label: 'API Keys', value: 'api_keys' },
    { label: 'Workspace Actions', value: 'actions' },
    { label: 'Call Logs', value: 'call_logs' },
    { label: 'Campaigns', value: 'campaigns' },
    { label: 'Chat Messages', value: 'chat_messages' },
    { label: 'Contacts', value: 'contacts' },
    { label: 'Custom Tags', value: 'custom_tags' },
    { label: 'Knowledge', value: 'knowledge' },
    { label: 'Logs', value: 'logs' },
    { label: 'Media', value: 'media' },
    { label: 'Media Tags', value: 'media_tags' },
    { label: 'Message Templates', value: 'messages' },
    { label: 'Permissions', value: 'permissions' },
    { label: 'Roles', value: 'roles' },
    { label: 'Sessions', value: 'sessions' },
    { label: 'Settings', value: 'settings' },
    { label: 'Swagger', value: 'swagger' },
    { label: 'Tenant Public Configs', value: 'tenant_public_configs' },
    { label: 'Billing', value: 'billing' },
    { label: 'Tenants', value: 'tenants' },
    { label: 'Time Rules', value: 'time_based_replies' },
    { label: 'Todos', value: 'todos' },
    { label: 'WhatsApp Roles', value: 'whatsapp_roles' },
    { label: 'WhatsApp Users', value: 'users' },
  ];

  const resetToFirstPage = () => {
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  const handleCreatePermission = async (values: any) => {
    try {
      await apiService.createPermission(values);
      message.success('Permission created successfully');
      setCreateModalVisible(false);
      createForm.resetFields();
      loadPermissions();
    } catch (error: any) {
      message.error(error.message || 'Failed to create permission');
    }
  };

  const handleUpdatePermission = async (values: any) => {
    if (!selectedPermission) return;

    try {
      await apiService.updatePermission(selectedPermission.id.toString(), values);
      message.success('Permission updated successfully');
      setEditModalVisible(false);
      setSelectedPermission(null);
      editForm.resetFields();
      loadPermissions();
    } catch (error: any) {
      message.error(error.message || 'Failed to update permission');
    }
  };

  const handleDeletePermission = async (permissionId: number) => {
    try {
      await apiService.deletePermission(permissionId.toString());
      message.success('Permission deleted successfully');
      const isLastItemOnPage = permissions.length === 1 && pagination.page > 1;
      if (isLastItemOnPage) {
        setPagination(prev => ({ ...prev, page: prev.page - 1 }));
      } else {
        loadPermissions();
      }
    } catch (error: any) {
      message.error(error.message || 'Failed to delete permission');
    }
  };

  const rangeStart = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1;
  const rangeEnd = Math.min(pagination.page * pagination.pageSize, pagination.total);

  const openEditModal = (permission: MatrixPermission) => {
    setSelectedPermission(permission);
    editForm.setFieldsValue({
      name: permission.name,
      displayName: permission.displayName,
      resource: permission.resource,
      action: permission.action,
      description: permission.description,
    });
    setEditModalVisible(true);
  };

  const renderFilters = () => (
    <>
      <Input
        allowClear
        prefix={<SearchOutlined />}
        placeholder="Search permission, action, or endpoint"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          resetToFirstPage();
        }}
        style={{ minWidth: 260 }}
      />
      <Select
        allowClear
        showSearch
        placeholder="Filter module"
        value={resourceFilter}
        options={moduleOptions}
        onChange={(value) => {
          setResourceFilter(value);
          resetToFirstPage();
        }}
        optionFilterProp="label"
        style={{ minWidth: 220 }}
      />
    </>
  );

  return (
    <div>
      <PageHeader
        eyebrow="People & Access"
        title="Permissions"
        description="Search admin portal permissions by module, action, endpoint name, or description."
        scopeLabel={isSuperAdmin ? 'All tenants' : 'Tenant scoped'}
        actions={
          canCreatePermission && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateModalVisible(true)}>
              Create Permission
            </Button>
          )
        }
      />

      <FilterToolbar
        controls={renderFilters()}
        mobileControls={renderFilters()}
        actions={<Button onClick={loadPermissions} loading={loading}>Refresh</Button>}
      />

      <PermissionMatrix
        permissions={permissions}
        renderActions={(record) => (
          <Space>
            {canUpdatePermission && (
              <Button
                aria-label="Edit permission"
                size="small"
                icon={<EditOutlined />}
                onClick={() => openEditModal(record)}
              />
            )}
            {canDeletePermission && (
              <Popconfirm title="Delete this permission?" onConfirm={() => handleDeletePermission(record.id)} okText="Yes" cancelText="No">
                <Button aria-label="Delete permission" size="small" icon={<DeleteOutlined />} danger />
              </Popconfirm>
            )}
          </Space>
        )}
      />
      <div className="portal-pagination-footer">
        <span>Showing {rangeStart}-{rangeEnd} of {pagination.total} permissions</span>
        <Pagination
          current={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          responsive
          showSizeChanger
          showQuickJumper
          showTotal={(total) => `Total ${total} permissions`}
          onChange={(page, pageSize) => setPagination(prev => ({ ...prev, page, pageSize: pageSize || 20 }))}
        />
      </div>

      {canCreatePermission && (
        <Modal
          title="Create Permission"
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
            onFinish={handleCreatePermission}
          >
            <Form.Item
              name="name"
              label="Permission Name"
              rules={[{ required: true, message: 'Please enter permission name' }]}
            >
              <Input placeholder="e.g., users:list" />
            </Form.Item>
            <Form.Item
              name="displayName"
              label="Display Name"
              rules={[{ required: true, message: 'Please enter display name' }]}
            >
              <Input placeholder="e.g., Read Users" />
            </Form.Item>
            <Form.Item
              name="resource"
              label="Resource"
              rules={[{ required: true, message: 'Please enter resource' }]}
            >
              <Input placeholder="e.g., users" />
            </Form.Item>
            <Form.Item
              name="action"
              label="Action"
              rules={[{ required: true, message: 'Please enter action' }]}
            >
              <Input placeholder="e.g., read" />
            </Form.Item>
            <Form.Item
              name="description"
              label="Description"
            >
              <Input.TextArea placeholder="Description of this permission" rows={3} />
            </Form.Item>
          </Form>
        </Modal>
      )}

      {canUpdatePermission && (
        <Modal
          title="Edit Permission"
          open={editModalVisible}
          onCancel={() => {
            setEditModalVisible(false);
            setSelectedPermission(null);
            editForm.resetFields();
          }}
          onOk={() => editForm.submit()}
          width={600}
        >
          <Form
            form={editForm}
            layout="vertical"
            onFinish={handleUpdatePermission}
          >
            <Form.Item
              name="name"
              label="Permission Name"
              rules={[{ required: true, message: 'Please enter permission name' }]}
            >
              <Input placeholder="e.g., users:list" />
            </Form.Item>
            <Form.Item
              name="displayName"
              label="Display Name"
              rules={[{ required: true, message: 'Please enter display name' }]}
            >
              <Input placeholder="e.g., Read Users" />
            </Form.Item>
            <Form.Item
              name="resource"
              label="Resource"
              rules={[{ required: true, message: 'Please enter resource' }]}
            >
              <Input placeholder="e.g., users" />
            </Form.Item>
            <Form.Item
              name="action"
              label="Action"
              rules={[{ required: true, message: 'Please enter action' }]}
            >
              <Input placeholder="e.g., read" />
            </Form.Item>
            <Form.Item
              name="description"
              label="Description"
            >
              <Input.TextArea placeholder="Description of this permission" rows={3} />
            </Form.Item>
          </Form>
        </Modal>
      )}
    </div>
  );
};

export default PermissionManagement;
