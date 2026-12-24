import React, { useState, useEffect, useMemo, useRef } from 'react';
import { App, Button, Checkbox, Col, Descriptions, Form, Input, Modal, Row, Select, Switch, Tabs, Tag } from 'antd';
import type { FormInstance } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { defaultExtensionOperations, defaultExtensionPages } from '../config/extensionPermissionCatalog';
import { localeName, localeOptions } from '../config/locales';
import { useFormat, useT } from '../i18n/useT';
import { useErrorText, useServerText } from '../i18n/errorText';
import { loadRoleForm, mergeRoleChanges, type RoleSnapshot, type RoleValues } from './tenantRoleConfig';
import apiService from '../services/api';
import { loadAll } from '../services/loadAll';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import InspectorDrawer from '../components/portal/InspectorDrawer';
import ListPagination from '../components/portal/ListPagination';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';

const featureFields = ['smartReply', 'translate', 'screenshot', 'quickReply', 'messageFunctions'] as const;
const pageFields = ['page_dashboard', 'page_contacts', 'page_bulkMessage', 'page_knowledgeBase', 'page_todolist', 'page_settings'] as const;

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

const TenantForm: React.FC<{ form: FormInstance; adminUsers: AdminUser[]; isNew: boolean; onFinish: (values: any) => void }> = ({
  form, adminUsers, isNew, onFinish,
}) => {
  const t = useT();
  const required = [{ required: true, message: t('common.required') }];
  return (
    <Form form={form} layout="vertical" onFinish={onFinish} initialValues={isNew ? { locale: 'en', isActive: true } : undefined}>
      <Form.Item name="name" label={t('common.name')} rules={required}><Input /></Form.Item>
      {isNew && (
        <Form.Item name="externalId" label={t('common.externalId')} extra={t('tenants.externalId.help')} rules={required}>
          <Input />
        </Form.Item>
      )}
      <Form.Item name="adminUserId" label={t('tenants.admin')}>
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder={t('tenants.admin.choose')}
          options={adminUsers.map(user => ({ value: user.id, label: `${user.displayName || user.username} (${user.username})` }))}
        />
      </Form.Item>
      <Form.Item
        name="billingEmail"
        label={t('tenants.billingEmail')}
        rules={[...required, { type: 'email', message: t('common.emailInvalid') }]}
      >
        <Input />
      </Form.Item>
      <Form.Item name="locale" label={t('common.language')}><Select options={localeOptions} /></Form.Item>
      <Form.Item name="isActive" label={t('common.status')}>
        <Select options={[{ value: true, label: t('common.active') }, { value: false, label: t('common.inactive') }]} />
      </Form.Item>
    </Form>
  );
};

const RoleForm: React.FC<{ form: FormInstance; onFinish: (values: any) => void }> = ({ form, onFinish }) => {
  const t = useT();
  return (
    <Form form={form} layout="vertical" onFinish={onFinish}>
      <Form.Item name="name" label={t('common.name')} rules={[{ required: true, message: t('common.required') }]}><Input /></Form.Item>
      <Form.Item name="description" label={t('common.description')}><Input.TextArea rows={3} /></Form.Item>
      <Form.Item name="isDefault" label={t('roles.default')} extra={t('roles.default.help')} valuePropName="checked"><Switch /></Form.Item>
    </Form>
  );
};

const SwitchFields: React.FC<{ title: string; names: readonly string[] }> = ({ title, names }) => {
  const t = useT();
  return (
    <>
      <h3 className="portal-form-section">{title}</h3>
      <Row gutter={[16, 0]}>
        {names.map(name => (
          <Col span={8} key={name}>
            <Form.Item name={name} label={t(`roles.field.${name}`)} valuePropName="checked"><Switch /></Form.Item>
          </Col>
        ))}
      </Row>
    </>
  );
};

const TenantManagement: React.FC = () => {
  const { message } = App.useApp();
  const t = useT();
  const errorText = useErrorText();
  const serverText = useServerText();
  const format = useFormat();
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
  const [submitting, setSubmitting] = useState(false);
  const saving = useRef(false);
  const [failed, setFailed] = useState(false);
  const latestLoad = useRef(0);
  const configRequest = useRef(0);
  const activeTenant = useRef<number | null>(null);
  useEffect(() => () => { latestLoad.current++; configRequest.current++; activeTenant.current = null; }, []);

  useEffect(() => {
    loadAdminUsers();
    loadTenants();
  }, [pagination.page, pagination.pageSize]);

  const loadAdminUsers = async () => {
    try {
      setAdminUsers(await loadAll<AdminUser>((page, pageSize) => apiService.getAdminUsers(page, pageSize)));
    } catch (error: any) {
      message.error(errorText(error, 'admins.loadFailed'));
    }
  };

  const loadTenants = async () => {
    const current = ++latestLoad.current;
    setLoading(true);
    try {
      const response = await apiService.getTenants(pagination.page, pagination.pageSize);
      if (current !== latestLoad.current) return;
      const found = response.data || [];
      const { total } = response.pagination;
      const { page, pageSize } = pagination;
      setFailed(false);
      if (found.length === 0 && total > 0 && page > 1) {
        // The page has become empty, for example after a delete.
        setPagination(prev => ({ ...prev, total, page: Math.min(page - 1, Math.ceil(total / pageSize)) }));
        return;
      }
      setTenants(found);
      setPagination(prev => ({ ...prev, total }));
    } catch (error: any) {
      if (current !== latestLoad.current) return;
      // The workspaces of the page before must not stay under another page number.
      setTenants([]);
      setPagination(prev => ({ ...prev, total: 0 }));
      setFailed(true);
      message.error(errorText(error, 'tenants.loadFailed'));
    } finally {
      if (current === latestLoad.current) setLoading(false);
    }
  };

  // After a save or delete, read the page that is open then.
  const reloadTenants = useRef(loadTenants);
  reloadTenants.current = loadTenants;

  // One request at a time, also when a form is sent twice in a row.
  const submitOnce = async (send: () => Promise<void>) => {
    if (saving.current) return;
    saving.current = true;
    setSubmitting(true);
    try {
      await send();
    } catch (error: any) {
      message.error(errorText(error, 'common.saveFailed'));
    } finally {
      saving.current = false;
      setSubmitting(false);
    }
  };

  const handleCreateTenant = async (values: any) => {
    await submitOnce(async () => {
      await apiService.createTenant(values);
      message.success(t('common.saved'));
      setCreateModalVisible(false);
      createForm.resetFields();
      reloadTenants.current();
    });
  };

  const handleUpdateTenant = async (values: any) => {
    if (!selectedTenant) return;

    await submitOnce(async () => {
      await apiService.updateTenant(selectedTenant.id.toString(), values);
      message.success(t('common.saved'));
      setEditModalVisible(false);
      setSelectedTenant(null);
      editForm.resetFields();
      reloadTenants.current();
    });
  };

  const handleDeleteTenant = async (tenantId: number) => {
    try {
      await apiService.deleteTenant(tenantId.toString());
      message.success(t('common.deleted'));
      reloadTenants.current();
    } catch (error: any) {
      message.error(errorText(error, 'common.deleteFailed'));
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
    return adminUser ? adminUser.displayName || adminUser.username : `#${adminUserId}`;
  };

  const openViewModal = (tenant: Tenant) => {
    setSelectedTenant(tenant);
    setViewModalVisible(true);
  };

  const renderTenantStatus = (tenant: Tenant) => (
    <StatusBadge label={t(tenant.isActive ? 'common.active' : 'common.inactive')} tone={tenant.isActive ? 'success' : 'default'} />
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
      message.error(errorText(error, 'roles.loadFailed'));
    } finally {
      if (activeTenant.current === tenantId) setRolesLoading(false);
    }
  };

  const handleCreateRole = async (values: any) => {
    if (!selectedTenant) return;
    await submitOnce(async () => {
      await apiService.createWhatsAppRole(selectedTenant.id, values);
      message.success(t('common.saved'));
      setCreateRoleModalVisible(false);
      createRoleForm.resetFields();
      loadRoles(selectedTenant.id);
    });
  };

  const handleUpdateRole = async (values: any) => {
    if (!selectedTenant || !selectedRole) return;
    await submitOnce(async () => {
      await apiService.updateWhatsAppRole(selectedTenant.id, selectedRole.id, values);
      message.success(t('common.saved'));
      setEditRoleModalVisible(false);
      setSelectedRole(null);
      editRoleForm.resetFields();
      loadRoles(selectedTenant.id);
    });
  };

  const handleDeleteRole = async (roleId: number) => {
    if (!selectedTenant) return;
    try {
      await apiService.deleteWhatsAppRole(selectedTenant.id, roleId);
      message.success(t('common.deleted'));
      loadRoles(selectedTenant.id);
    } catch (error: any) {
      message.error(errorText(error, 'common.deleteFailed'));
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
        message.error(t('roles.readFailed'));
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
      message.success(t('common.saved'));
      closeConfigModal();
      loadRoles(tenantId);
    } catch {
      message.error(t('roles.saveUnconfirmed'));
    } finally {
      saving.current = false;
      setSavingRole(false);
    }
  };

  const renderTenant = (tenant: Tenant) => (
    <span className="portal-record__text">
      <button type="button" className="portal-record__title" onClick={() => openViewModal(tenant)}>{tenant.name}</button>
      <span className="portal-record__meta">{tenant.code}</span>
    </span>
  );

  const renderTenantActions = (tenant: Tenant) => (
    <RowActions
      name={tenant.name}
      visible={2}
      actions={[
        { key: 'edit', label: t('common.edit'), onClick: () => openEditModal(tenant) },
        { key: 'roles', label: t('nav.whatsapp-roles'), onClick: () => openRolesModal(tenant) },
        { key: 'view', label: t('common.details'), onClick: () => openViewModal(tenant) },
        {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('tenants.delete.title', { name: tenant.name }), description: t('common.cannotUndo') },
          onClick: () => handleDeleteTenant(tenant.id),
        },
      ]}
    />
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

  const columns: ColumnsType<Tenant> = [
    { title: t('common.workspace'), key: 'name', render: (_, tenant) => renderTenant(tenant) },
    { title: t('tenants.admin'), key: 'admin', render: (_, tenant) => getAdminUserName(tenant.adminUserId) },
    { title: t('dashboard.users'), key: 'users', align: 'right', render: (_, tenant) => format.number(tenant.userCount) },
    { title: t('tenants.billingEmail'), dataIndex: 'billingEmail', key: 'billingEmail' },
    { title: t('common.status'), key: 'status', render: (_, tenant) => renderTenantStatus(tenant) },
    { title: t('common.createdAt'), key: 'createdAt', render: (_, tenant) => format.date(tenant.createdAt) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 200, render: (_, tenant) => renderTenantActions(tenant) },
  ];

  const roleColumns: ColumnsType<WhatsAppRole> = [
    {
      title: t('common.name'),
      key: 'name',
      render: (_, role) => (
        <span className="portal-record__text">
          <span className="portal-record__title">
            {role.name} {role.isDefault && <StatusBadge label={t('roles.default')} tone="info" />}
          </span>
          {role.description && <span className="portal-record__meta">{serverText(role.description)}</span>}
        </span>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 200,
      render: (_, role) => (
        <RowActions
          name={role.name}
          visible={2}
          actions={[
            { key: 'configure', label: t('roles.configure'), onClick: () => openConfigModal(role) },
            { key: 'edit', label: t('common.edit'), onClick: () => openEditRoleModal(role) },
            // The server keeps the default role.
            !role.isDefault && {
              key: 'delete',
              label: t('common.delete'),
              danger: true,
              confirm: { title: t('roles.delete.title', { name: role.name }), description: t('roles.delete.extension') },
              onClick: () => handleDeleteRole(role.id),
            },
          ]}
        />
      ),
    },
  ];

  const closeRoles = () => {
    activeTenant.current = null;
    configRequest.current++;
    setRolesModalVisible(false);
    setSelectedTenant(null);
    setRoles([]);
  };

  const modalTexts = { okText: t('common.save'), cancelText: t('common.cancel') };
  // A dialog stays open until its save has an answer.
  const formModal = { ...modalTexts, confirmLoading: submitting, cancelButtonProps: { disabled: submitting } };

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.tenant')}
        description={t('tenants.help')}
        actions={(
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateModalVisible(true)}>{t('tenants.create')}</Button>
        )}
      />
      <FilterToolbar
        controls={(
          <>
            <Input
              className="portal-filter-toolbar__search"
              prefix={<SearchOutlined />}
              placeholder={t('common.searchPage')}
              aria-label={t('common.searchPage')}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              allowClear
            />
            <Select
              value={statusFilter}
              onChange={setStatusFilter}
              aria-label={t('common.status')}
              style={{ width: 140 }}
              options={[
                { label: t('common.allStatuses'), value: 'all' },
                { label: t('common.active'), value: 'active' },
                { label: t('common.inactive'), value: 'inactive' },
              ]}
            />
          </>
        )}
        actions={<RefreshButton onClick={loadTenants} loading={loading} />}
      />
      <DataTableFrame
        columns={columns}
        dataSource={filteredTenants}
        rowKey="id"
        loading={loading}
        failed={failed}
        pagination={false}
        mobileCard={(tenant: Tenant) => (
          <>
            <div className="portal-card-row">{renderTenant(tenant)}{renderTenantStatus(tenant)}</div>
            <div className="portal-card-row">
              <span className="portal-record__meta">{t('tenants.userCount', { count: format.number(tenant.userCount) })}</span>
              {renderTenantActions(tenant)}
            </div>
          </>
        )}
      />
      <ListPagination
        page={pagination.page}
        pageSize={pagination.pageSize}
        total={pagination.total}
        onChange={(page, pageSize) => setPagination(prev => ({ ...prev, page, pageSize }))}
      />

      <Modal
        title={t('tenants.create')}
        open={createModalVisible}
        onCancel={() => {
          if (saving.current) return;
          setCreateModalVisible(false);
          createForm.resetFields();
        }}
        onOk={() => createForm.submit()}
        {...formModal}
      >
        <TenantForm form={createForm} adminUsers={adminUsers} isNew onFinish={handleCreateTenant} />
      </Modal>

      <Modal
        title={t('tenants.edit')}
        open={editModalVisible}
        onCancel={() => {
          if (saving.current) return;
          setEditModalVisible(false);
          setSelectedTenant(null);
          editForm.resetFields();
        }}
        onOk={() => editForm.submit()}
        forceRender
        {...formModal}
      >
        <TenantForm form={editForm} adminUsers={adminUsers} isNew={false} onFinish={handleUpdateTenant} />
      </Modal>

      <InspectorDrawer
        title={selectedTenant?.name || ''}
        open={viewModalVisible}
        onClose={() => {
          setViewModalVisible(false);
          setSelectedTenant(null);
        }}
      >
        {selectedTenant && (
          <Descriptions
            column={1}
            size="small"
            className="portal-details"
            items={[
              { key: 'status', label: t('common.status'), children: renderTenantStatus(selectedTenant) },
              { key: 'admin', label: t('tenants.admin'), children: getAdminUserName(selectedTenant.adminUserId) },
              { key: 'billingEmail', label: t('tenants.billingEmail'), children: selectedTenant.billingEmail || '-' },
              { key: 'locale', label: t('common.language'), children: localeName(selectedTenant.locale) },
              { key: 'users', label: t('dashboard.users'), children: format.number(selectedTenant.userCount) },
              { key: 'created', label: t('common.createdAt'), children: format.dateTime(selectedTenant.createdAt) },
              { key: 'updated', label: t('common.updatedAt'), children: format.dateTime(selectedTenant.updatedAt) },
              { key: 'code', label: t('tenants.code'), children: <span className="portal-code">{selectedTenant.code}</span> },
              { key: 'externalId', label: t('common.externalId'), children: <span className="portal-code">{selectedTenant.externalId}</span> },
              { key: 'id', label: 'ID', children: selectedTenant.id },
            ]}
          />
        )}
      </InspectorDrawer>

      <InspectorDrawer
        title={t('roles.of', { name: selectedTenant?.name || '' })}
        open={rolesModalVisible}
        width={640}
        onClose={closeRoles}
        extra={(
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateRoleModalVisible(true)}>{t('roles.create')}</Button>
        )}
      >
        <DataTableFrame
          dataSource={roles}
          loading={rolesLoading}
          rowKey="id"
          pagination={false}
          sticky={false}
          columns={roleColumns}
        />

        {/* Inside the drawer, so these dialogs open above it. */}
        <Modal
          title={t('roles.create')}
          open={createRoleModalVisible}
          onCancel={() => {
            if (saving.current) return;
            setCreateRoleModalVisible(false);
            createRoleForm.resetFields();
          }}
          onOk={() => createRoleForm.submit()}
          {...formModal}
        >
          <RoleForm form={createRoleForm} onFinish={handleCreateRole} />
        </Modal>

        <Modal
          title={t('roles.edit')}
          open={editRoleModalVisible}
          onCancel={() => {
            if (saving.current) return;
            setEditRoleModalVisible(false);
            setSelectedRole(null);
            editRoleForm.resetFields();
          }}
          onOk={() => editRoleForm.submit()}
          {...formModal}
        >
          <RoleForm form={editRoleForm} onFinish={handleUpdateRole} />
        </Modal>

        <Modal
          title={t('roles.configureOf', { name: selectedRole?.name || '' })}
          open={configModalVisible}
          confirmLoading={savingRole}
          cancelButtonProps={{ disabled: savingRole }}
          onCancel={() => { if (!saving.current) closeConfigModal(); }}
          onOk={() => configForm.submit()}
          width={720}
          {...modalTexts}
        >
          <Form form={configForm} layout="vertical" onFinish={handleUpdateRoleConfig}>
            <Tabs
              items={[
                {
                  key: 'permissions',
                  label: t('roles.tab.permissions'),
                  children: (
                    <>
                      <SwitchFields title={t('roles.features')} names={featureFields} />
                      <SwitchFields title={t('roles.pages')} names={pageFields} />
                    </>
                  ),
                },
                {
                  key: 'actions',
                  label: t('roles.tab.actions'),
                  children: (
                    <Form.Item name="actionIds">
                      <Checkbox.Group style={{ width: '100%' }}>
                        <Row gutter={[16, 12]}>
                          {actions.map(action => (
                            <Col span={12} key={action.id}>
                              <Checkbox value={action.id}>
                                <span className="portal-record__text">
                                  <span>{serverText(action.name)} {!action.isActive && <Tag>{t('common.inactive')}</Tag>}</span>
                                  {action.description && <span className="portal-record__meta">{serverText(action.description)}</span>}
                                </span>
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
      </InspectorDrawer>
    </div>
  );
};

export default TenantManagement;
