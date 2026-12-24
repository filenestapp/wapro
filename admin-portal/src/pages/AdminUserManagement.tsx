import React, { useEffect, useMemo, useState } from 'react';
import { App, Button, Descriptions, Form, Input, Modal, Select, Switch } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import { loadAll } from '../services/loadAll';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import { useErrorText } from '../i18n/errorText';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import InspectorDrawer from '../components/portal/InspectorDrawer';
import ListPagination from '../components/portal/ListPagination';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';
import TenantSelect from '../components/portal/TenantSelect';
import { useRecordList } from '../components/portal/useRecordList';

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

interface AdminRole {
  tenantId?: number;
  name: string;
  displayName: string;
}

interface AdminUserFormValues {
  isSuperAdmin?: boolean;
  tenantId?: string;
  username: string;
  email: string;
  password?: string;
  displayName?: string;
  role?: string;
  isActive?: boolean;
}

const nameOf = (admin: AdminUser) => admin.displayName || admin.username;

const AdminUserManagement: React.FC = () => {
  const { hasPermission, isSuperAdmin, tenantScopeId } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const format = useFormat();
  const { message } = App.useApp();
  const list = useRecordList<AdminUser>(({ page, pageSize }) => apiService.getAdminUsers(page, pageSize));
  const [roles, setRoles] = useState<AdminRole[]>([]);
  // null: closed, 'new': create, otherwise the admin being edited.
  const [editing, setEditing] = useState<AdminUser | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<AdminUser | null>(null);
  const [form] = Form.useForm<AdminUserFormValues>();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const platformAdmin = Form.useWatch('isSuperAdmin', form) ?? false;
  const chosenTenant = Form.useWatch('tenantId', form);

  const canReadRoles = hasPermission('roles:list');
  useEffect(() => {
    if (!canReadRoles) return;
    loadAll<AdminRole>((page, pageSize) => apiService.getRoles(page, pageSize))
      .then(setRoles)
      .catch(() => message.error(t('roles.loadFailed')));
  }, [canReadRoles, message, t]);

  const roleNames = useMemo<Record<string, string>>(() => ({
    admin: t('admins.role.admin'),
    viewer: t('admins.role.viewer'),
    super_admin: t('admins.platformAdmin'),
  }), [t]);
  const roleName = (admin: AdminUser) => (admin.isSuperAdmin
    ? t('admins.platformAdmin')
    : roles.find(role => role.name === admin.role && (!role.tenantId || role.tenantId === admin.tenantId))?.displayName
      || roleNames[admin.role] || admin.role);

  const formTenant = isSuperAdmin ? Number(chosenTenant) || undefined : tenantScopeId;
  const roleOptions = useMemo(() => {
    const options = new Map([['admin', roleNames.admin], ['viewer', roleNames.viewer]]);
    roles
      .filter(role => !role.tenantId || role.tenantId === formTenant)
      .forEach(role => options.set(role.name, role.displayName || role.name));
    return Array.from(options, ([value, label]) => ({ value, label }));
  }, [formTenant, roleNames, roles]);

  const openEditor = (admin: AdminUser | 'new') => {
    form.resetFields();
    if (admin !== 'new') {
      form.setFieldsValue({
        username: admin.username,
        email: admin.email,
        displayName: admin.displayName,
        role: admin.role === 'super_admin' ? 'admin' : admin.role,
        tenantId: admin.tenantId ? String(admin.tenantId) : undefined,
        isSuperAdmin: admin.isSuperAdmin,
        isActive: admin.isActive,
      });
    }
    setEditing(admin);
  };

  const handleSave = async (values: AdminUserFormValues) => {
    if (!editing || saving) return;
    setSaving(true);
    const superAdmin = isSuperAdmin && values.isSuperAdmin === true;
    const data = {
      username: values.username,
      email: values.email,
      displayName: values.displayName || '',
      role: superAdmin ? 'super_admin' : values.role,
      // The server refuses this field from a workspace admin.
      ...(isSuperAdmin ? { isSuperAdmin: superAdmin } : {}),
    };
    const tenantId = isSuperAdmin ? Number(values.tenantId) : tenantScopeId;
    try {
      if (editing === 'new') {
        await apiService.createAdminUser({ ...data, password: values.password || '', tenantId: superAdmin ? undefined : tenantId });
      } else {
        await apiService.updateAdminUser(String(editing.id), {
          ...data,
          isActive: values.isActive,
          tenantId: superAdmin ? null : tenantId,
          ...(values.password?.trim() ? { password: values.password } : {}),
        });
      }
      message.success(t('common.saved'));
      setEditing(null);
      list.reload();
    } catch (error) {
      message.error(errorText(error, 'common.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (admin: AdminUser) => {
    try {
      await apiService.deleteAdminUser(String(admin.id));
      message.success(t('common.deleted'));
      list.reload();
    } catch (error) {
      message.error(errorText(error, 'common.deleteFailed'));
    }
  };

  // The route has no search, so these filters work on the page shown.
  const query = search.trim().toLowerCase();
  const rows = list.rows.filter(admin => (status === 'all' || admin.isActive === (status === 'active'))
    && [admin.username, admin.email, admin.displayName, admin.role, admin.tenantName, admin.tenantCode]
      .some(field => (field || '').toLowerCase().includes(query)));

  const workspaceOf = (admin: AdminUser) => (admin.isSuperAdmin
    ? t('app.platform')
    : admin.tenantName || admin.tenantCode || (admin.tenantId ? `#${admin.tenantId}` : '-'));

  const renderName = (admin: AdminUser) => (
    <span className="portal-record__text">
      <button type="button" className="portal-record__title" onClick={() => setViewing(admin)}>{nameOf(admin)}</button>
      <span className="portal-record__meta">{admin.email}</span>
    </span>
  );

  const renderStatus = (admin: AdminUser) => (
    <StatusBadge label={t(admin.isActive ? 'common.active' : 'common.inactive')} tone={admin.isActive ? 'success' : 'default'} />
  );

  const renderActions = (admin: AdminUser) => (
    <RowActions
      name={nameOf(admin)}
      actions={[
        hasPermission('admin_users:update') && { key: 'edit', label: t('common.edit'), onClick: () => openEditor(admin) },
        { key: 'view', label: t('common.details'), onClick: () => setViewing(admin) },
        hasPermission('admin_users:delete') && {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('common.deleteTitle', { name: nameOf(admin) }), description: t('common.cannotUndo') },
          onClick: () => handleDelete(admin),
        },
      ]}
    />
  );

  const lastLogin = (admin: AdminUser) => (admin.lastLoginAt ? format.dateTime(admin.lastLoginAt) : t('common.never'));

  const columns: ColumnsType<AdminUser> = [
    { title: t('admins.admin'), key: 'name', render: (_, admin) => renderName(admin) },
    { title: t('admins.role'), key: 'role', render: (_, admin) => roleName(admin) },
    ...(isSuperAdmin ? [{ title: t('common.workspace'), key: 'workspace', render: (_: unknown, admin: AdminUser) => workspaceOf(admin) }] : []),
    { title: t('admins.lastLogin'), key: 'lastLogin', render: (_, admin) => lastLogin(admin) },
    { title: t('common.status'), key: 'status', render: (_, admin) => renderStatus(admin) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 140, render: (_, admin) => renderActions(admin) },
  ];

  const isNew = editing === 'new';
  const edited = editing !== null && editing !== 'new' ? editing : null;

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.admin')}
        description={t('admins.help')}
        actions={hasPermission('admin_users:create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor('new')}>{t('admins.create')}</Button>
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
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              allowClear
            />
            <Select
              className="portal-filter-toolbar__select"
              value={status}
              onChange={setStatus}
              aria-label={t('common.status')}
              options={[
                { label: t('common.allStatuses'), value: 'all' },
                { label: t('common.active'), value: 'active' },
                { label: t('common.inactive'), value: 'inactive' },
              ]}
            />
          </>
        )}
        actions={<RefreshButton onClick={list.reload} loading={list.loading} />}
      />
      <DataTableFrame
        rowKey="id"
        columns={columns}
        dataSource={rows}
        loading={list.loading}
        failed={list.failed}
        pagination={false}
        mobileCard={(admin: AdminUser) => (
          <>
            <div className="portal-card-row">{renderName(admin)}{renderStatus(admin)}</div>
            <div className="portal-card-row">
              <span className="portal-record__meta">{isSuperAdmin && !admin.isSuperAdmin ? `${roleName(admin)} · ${workspaceOf(admin)}` : roleName(admin)}</span>
              {renderActions(admin)}
            </div>
          </>
        )}
      />
      <ListPagination page={list.page} pageSize={list.pageSize} total={list.total} onChange={list.setPaging} />

      <Modal
        title={t(isNew ? 'admins.create' : 'admins.edit')}
        open={editing !== null}
        onCancel={() => { if (!saving) setEditing(null); }}
        onOk={() => form.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        cancelButtonProps={{ disabled: saving }}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ role: 'admin', isSuperAdmin: false, isActive: true }}>
          <Form.Item name="displayName" label={t('common.name')}>
            <Input />
          </Form.Item>
          <Form.Item name="username" label={t('admins.username')} rules={[{ required: true, message: t('common.required') }]}>
            <Input autoComplete="off" />
          </Form.Item>
          <Form.Item name="email" label={t('common.email')} rules={[{ required: true, type: 'email', message: t('common.emailInvalid') }]}>
            <Input autoComplete="off" />
          </Form.Item>
          <Form.Item
            name="password"
            label={t('auth.password')}
            extra={isNew ? undefined : t('admins.password.keep')}
            rules={isNew ? [{ required: true, min: 6, message: t('admins.password.min') }] : []}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          {isSuperAdmin && (
            <Form.Item name="isSuperAdmin" label={t('admins.platformAdmin')} extra={t('admins.platformAdmin.help')} valuePropName="checked">
              <Switch />
            </Form.Item>
          )}
          {isSuperAdmin && !platformAdmin && (
            <Form.Item name="tenantId" label={t('common.workspace')} rules={[{ required: true, message: t('common.required') }]}>
              <TenantSelect
                placeholder={t('common.chooseWorkspace')}
                known={edited?.tenantId ? { value: String(edited.tenantId), label: workspaceOf(edited) } : undefined}
              />
            </Form.Item>
          )}
          {!platformAdmin && (
            <Form.Item name="role" label={t('admins.role')} rules={[{ required: true, message: t('common.required') }]}>
              <Select options={roleOptions} />
            </Form.Item>
          )}
          {!isNew && (
            <Form.Item name="isActive" label={t('common.status')}>
              <Select options={[{ value: true, label: t('common.active') }, { value: false, label: t('common.inactive') }]} />
            </Form.Item>
          )}
        </Form>
      </Modal>

      <InspectorDrawer title={viewing ? nameOf(viewing) : ''} open={viewing !== null} onClose={() => setViewing(null)}>
        {viewing && (
          <Descriptions
            column={1}
            size="small"
            className="portal-details"
            items={[
              { key: 'status', label: t('common.status'), children: renderStatus(viewing) },
              { key: 'username', label: t('admins.username'), children: viewing.username },
              { key: 'email', label: t('common.email'), children: viewing.email },
              { key: 'role', label: t('admins.role'), children: roleName(viewing) },
              { key: 'workspace', label: t('common.workspace'), children: workspaceOf(viewing) },
              { key: 'login', label: t('admins.lastLogin'), children: lastLogin(viewing) },
              { key: 'created', label: t('common.createdAt'), children: format.dateTime(viewing.createdAt) },
            ]}
          />
        )}
      </InspectorDrawer>
    </div>
  );
};

export default AdminUserManagement;
