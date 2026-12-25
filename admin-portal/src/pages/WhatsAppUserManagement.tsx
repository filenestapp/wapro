import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Avatar, Button, Collapse, Descriptions, Form, Input, Modal, Select } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import apiService, { ApiError } from '../services/api';
import { loadAll } from '../services/loadAll';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import { useErrorText } from '../i18n/errorText';
import { localeName, localeOptions } from '../config/locales';
import PageHeader from '../components/portal/PageHeader';
import OpenInvitations from '../components/OpenInvitations';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import InspectorDrawer from '../components/portal/InspectorDrawer';
import ListPagination from '../components/portal/ListPagination';
import type { PagedOption } from '../components/portal/PagedSelect';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';
import TenantSelect from '../components/portal/TenantSelect';
import { useRecordList } from '../components/portal/useRecordList';
import { showsOpenInvitations } from '../config/planAccess';
import { roleField } from '../utils/roleField';

interface WhatsAppRole {
  id: number;
  name: string;
  isDefault: boolean;
}

interface WhatsAppUser {
  id: number;
  tenantId: number;
  externalId: string;
  email: string;
  displayName: string;
  phone: string;
  role: string;
  whatsappRoleId?: number | null;
  status: string;
  locale: string;
  permissions: string;
  lastLoginAt?: string | null;
  profileImage: string;
  whatsappExtensionOnline?: boolean;
  createdAt: string;
}

interface UserFormValues {
  tenantId?: string;
  number?: string;
  email?: string;
  password?: string;
  displayName?: string;
  phone?: string;
  whatsappRoleId?: number;
  status?: string;
  locale?: string;
  permissions?: string;
  profileImage?: string;
}

// The owner's own account has no WhatsApp role and keeps all rights of the plan.
const isAccountOwner = (user: WhatsAppUser | null) => user?.role === 'owner' && Boolean(user.email);

/** The phone number in a WhatsApp ID. Empty for an account that has no WhatsApp yet. */
const numberOf = (user: WhatsAppUser) => {
  const [, digits] = /^(\d+)(?:@(?:c\.us|s\.whatsapp\.net))?$/.exec(user.externalId) || [];
  return digits ? `+${digits}` : '';
};
const nameOf = (user: WhatsAppUser) => user.displayName || numberOf(user) || user.email || `#${user.id}`;

const statusTones = { active: 'success', pending: 'warning' } as const;

const isPermissionJson = (value: string) => {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      && Object.values(parsed).every(item => typeof item === 'boolean');
  } catch {
    return false;
  }
};

const WhatsAppUserManagement: React.FC = () => {
  const { user: admin, isSuperAdmin, tenantScopeId, hasPermission, roleAllows, teamPortal } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const format = useFormat();
  const { message } = App.useApp();
  const canListTenants = isSuperAdmin && hasPermission('tenants:list');
  const canListRoles = hasPermission('whatsapp_roles:list');
  // Workspace admins only ever see their own workspace.
  const list = useRecordList<WhatsAppUser>(({ page, pageSize, search, tenantId }) =>
    apiService.getUsers(page, pageSize, isSuperAdmin ? tenantId : tenantScopeId?.toString(), search));
  const [tenantNames, setTenantNames] = useState<Record<number, string>>({});
  // Roles belong to one workspace. One list for each, so that answers never overwrite each other.
  const [rolesByTenant, setRolesByTenant] = useState<Record<number, WhatsAppRole[]>>({});
  const requestedRoles = useRef(new Set<number>());
  const [filterTenant, setFilterTenant] = useState<PagedOption | null>(null);
  // null: closed, 'new': create, otherwise the user being edited.
  const [editing, setEditing] = useState<WhatsAppUser | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  // The state follows only with the next render, so this stops a second submit before it.
  const submitting = useRef(false);
  const [viewing, setViewing] = useState<WhatsAppUser | null>(null);
  const [form] = Form.useForm<UserFormValues>();
  const chosenTenant = Form.useWatch('tenantId', form);

  useEffect(() => {
    if (!canListTenants) return;
    loadAll<{ id: number; name?: string; code?: string }>((page, pageSize) => apiService.getTenants(page, pageSize))
      .then(tenants => setTenantNames(Object.fromEntries(tenants.map(tenant => [tenant.id, tenant.name || tenant.code || '']))))
      .catch(() => message.error(t('tenants.loadFailed')));
  }, [canListTenants, message, t]);

  const loadRoles = useCallback(async (tenantId?: number) => {
    if (!tenantId || !canListRoles || requestedRoles.current.has(tenantId)) return;
    requestedRoles.current.add(tenantId);
    try {
      const response = await apiService.getWhatsAppRoles(tenantId);
      setRolesByTenant(previous => ({ ...previous, [tenantId]: response.roles || [] }));
    } catch {
      requestedRoles.current.delete(tenantId);
      message.error(t('roles.loadFailed'));
    }
  }, [canListRoles, message, t]);

  useEffect(() => {
    new Set(list.rows.map(user => user.tenantId)).forEach(tenantId => loadRoles(tenantId));
  }, [list.rows, loadRoles]);

  const isNew = editing === 'new';
  const edited = editing !== null && editing !== 'new' ? editing : null;
  const editingOwner = isAccountOwner(edited);
  const formTenant = isSuperAdmin ? Number(chosenTenant) || undefined : tenantScopeId;
  const formRoles = formTenant ? rolesByTenant[formTenant] : undefined;
  const moved = edited !== null && isSuperAdmin && formTenant !== edited.tenantId;

  useEffect(() => {
    if (editing !== null) loadRoles(formTenant);
  }, [editing, formTenant, loadRoles]);

  // A new or moved user starts with the default role of the workspace.
  useEffect(() => {
    if ((!isNew && !moved) || !formRoles || form.isFieldTouched('whatsappRoleId')) return;
    // Not setFieldValue: it also replaces the errors, and rc-field-form then warns about circular references.
    form.setFields([{ name: 'whatsappRoleId', value: formRoles.find(role => role.isDefault)?.id }]);
  }, [form, formRoles, isNew, moved]);

  const workspaceOf = (user: WhatsAppUser) => tenantNames[user.tenantId]
    || (user.tenantId === tenantScopeId && admin?.tenantName) || `#${user.tenantId}`;

  const roleOf = (user: WhatsAppUser) => {
    if (isAccountOwner(user)) return t('users.owner');
    if (!user.whatsappRoleId) return t('users.noRole');
    if (!canListRoles) return t('users.roleSet');
    return rolesByTenant[user.tenantId]?.find(role => role.id === user.whatsappRoleId)?.name || '-';
  };

  const openEditor = (user: WhatsAppUser | 'new') => {
    form.resetFields();
    if (user === 'new') {
      form.setFieldsValue({ tenantId: filterTenant?.value });
    } else {
      form.setFieldsValue({
        tenantId: String(user.tenantId),
        number: numberOf(user),
        email: user.email,
        displayName: user.displayName,
        phone: user.phone,
        whatsappRoleId: user.whatsappRoleId ?? undefined,
        status: user.status,
        locale: user.locale,
        permissions: user.permissions,
        profileImage: user.profileImage,
      });
    }
    setEditing(user);
  };

  // Roles belong to one workspace, so another workspace needs another role.
  const handleValuesChange = (changed: UserFormValues) => {
    if (!('tenantId' in changed)) return;
    const tenantId = Number(changed.tenantId);
    form.setFields([{
      name: 'whatsappRoleId',
      touched: false,
      value: edited && tenantId === edited.tenantId
        ? edited.whatsappRoleId ?? undefined
        : rolesByTenant[tenantId]?.find(role => role.isDefault)?.id,
    }]);
  };

  const handleSave = async (values: UserFormValues) => {
    if (!editing || !formTenant || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    const profile = {
      displayName: values.displayName || '',
      phone: values.phone || '',
      locale: values.locale,
      permissions: values.permissions?.trim() || '',
      profileImage: values.profileImage || '',
    };
    const role = roleField(canListRoles, formRoles, values.whatsappRoleId);
    const number = values.number?.trim() || '';
    try {
      if (editing === 'new') {
        await apiService.createUser({
          ...profile,
          ...role,
          tenantId: formTenant,
          externalId: number,
          email: values.email || '',
          password: values.password || '',
          status: values.status,
        });
      } else {
        await apiService.updateUser(String(editing.id), {
          ...profile,
          ...(number && number !== numberOf(editing) ? { externalId: number } : {}),
          // The server refuses these changes for the workspace owner.
          ...(isAccountOwner(editing) ? {} : {
            ...role,
            ...(isSuperAdmin ? { tenantId: formTenant } : {}),
            ...(values.email ? { email: values.email } : {}),
            ...(values.password ? { password: values.password } : {}),
            status: values.status,
          }),
        });
      }
      message.success(t('common.saved'));
      setEditing(null);
      list.reload();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'SEAT_LIMIT_REACHED') message.error(t('users.seatLimit'));
      else message.error(errorText(error, 'common.saveFailed'));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const handleDelete = async (user: WhatsAppUser) => {
    try {
      await apiService.deleteUser(String(user.id));
      message.success(t('common.deleted'));
      list.reload();
    } catch (error) {
      message.error(errorText(error, 'common.deleteFailed'));
    }
  };

  const statusOptions = useMemo(() => [
    { value: 'active', label: t('common.active') },
    { value: 'inactive', label: t('common.inactive') },
    { value: 'pending', label: t('users.pending') },
  ], [t]);

  const renderStatus = (user: WhatsAppUser) => (
    <StatusBadge
      label={statusOptions.find(option => option.value === user.status)?.label || user.status}
      tone={statusTones[user.status as keyof typeof statusTones] || 'default'}
    />
  );

  const renderName = (user: WhatsAppUser) => (
    <div className="portal-record">
      <Avatar size={36} src={user.profileImage || undefined} className="portal-record__avatar">
        {nameOf(user).replace(/^[+#]/, '').slice(0, 1).toUpperCase()}
      </Avatar>
      <span className="portal-record__text">
        <button type="button" className="portal-record__title" onClick={() => setViewing(user)}>{nameOf(user)}</button>
        <span className="portal-record__meta">{user.email}</span>
      </span>
    </div>
  );

  const renderActions = (user: WhatsAppUser) => (
    <RowActions
      name={nameOf(user)}
      actions={[
        hasPermission('users:update') && { key: 'edit', label: t('common.edit'), onClick: () => openEditor(user) },
        { key: 'view', label: t('common.details'), onClick: () => setViewing(user) },
        hasPermission('users:delete') && !isAccountOwner(user) && {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('common.deleteTitle', { name: nameOf(user) }), description: t('common.cannotUndo') },
          onClick: () => handleDelete(user),
        },
      ]}
    />
  );

  const lastLogin = (user: WhatsAppUser) => (user.lastLoginAt ? format.dateTime(user.lastLoginAt) : t('common.never'));

  const columns: ColumnsType<WhatsAppUser> = [
    { title: t('users.user'), key: 'name', render: (_, user) => renderName(user) },
    { title: t('users.number'), key: 'number', render: (_, user) => numberOf(user) || t('users.noNumber') },
    { title: t('users.role'), key: 'role', render: (_, user) => roleOf(user) },
    ...(isSuperAdmin ? [{ title: t('common.workspace'), key: 'workspace', render: (_: unknown, user: WhatsAppUser) => workspaceOf(user) }] : []),
    { title: t('admins.lastLogin'), key: 'lastLogin', render: (_, user) => lastLogin(user) },
    { title: t('common.status'), key: 'status', render: (_, user) => renderStatus(user) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 140, render: (_, user) => renderActions(user) },
  ];

  const required = { required: true, message: t('common.required') };

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.user-list')}
        description={t('users.help')}
        actions={hasPermission('users:create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor('new')}>{t('users.create')}</Button>
        )}
      />
      {showsOpenInvitations(teamPortal, roleAllows('seats:list')) && (
        <OpenInvitations canWithdraw={roleAllows('seats:manage')} users={list.rows} nameOf={nameOf} />
      )}
      <FilterToolbar
        controls={(
          <>
            <Input
              className="portal-filter-toolbar__search"
              prefix={<SearchOutlined />}
              placeholder={t('users.search')}
              aria-label={t('users.search')}
              value={list.searchTerm}
              onChange={event => list.setSearchTerm(event.target.value)}
              onPressEnter={list.searchNow}
              allowClear
            />
            {canListTenants && (
              <TenantSelect
                value={list.tenantId}
                onChange={(value, option) => { list.setTenantId(value); setFilterTenant(option || null); }}
              />
            )}
          </>
        )}
        actions={<RefreshButton onClick={list.reload} loading={list.loading} />}
      />
      <DataTableFrame
        rowKey="id"
        columns={columns}
        dataSource={list.rows}
        loading={list.loading}
        failed={list.failed}
        pagination={false}
        mobileCard={(user: WhatsAppUser) => (
          <>
            <div className="portal-card-row">{renderName(user)}{renderStatus(user)}</div>
            <div className="portal-card-row">
              <span className="portal-record__meta">{isSuperAdmin ? `${roleOf(user)} · ${workspaceOf(user)}` : roleOf(user)}</span>
              {renderActions(user)}
            </div>
          </>
        )}
      />
      <ListPagination page={list.page} pageSize={list.pageSize} total={list.total} onChange={list.setPaging} />

      <Modal
        title={t(isNew ? 'users.create' : 'users.edit')}
        open={editing !== null}
        onCancel={() => { if (!saving) setEditing(null); }}
        onOk={() => form.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        cancelButtonProps={{ disabled: saving }}
        confirmLoading={saving}
        width={640}
        forceRender
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handleSave}
          onValuesChange={handleValuesChange}
          initialValues={{ status: 'active', locale: 'en' }}
        >
          {editingOwner && <Form.Item><Alert type="info" showIcon message={t('users.owner.help')} /></Form.Item>}
          {isSuperAdmin && (
            <Form.Item name="tenantId" label={t('common.workspace')} rules={[required]} hidden={editingOwner}>
              <TenantSelect
                placeholder={t('common.chooseWorkspace')}
                allowClear={false}
                known={edited ? { value: String(edited.tenantId), label: workspaceOf(edited) } : filterTenant || undefined}
              />
            </Form.Item>
          )}
          {moved && formTenant && <Form.Item><Alert type="warning" showIcon message={t('users.move.help')} /></Form.Item>}
          <div className="portal-form-columns">
            <Form.Item name="displayName" label={t('common.name')}>
              <Input />
            </Form.Item>
            <Form.Item
              name="number"
              label={t('users.number')}
              extra={t('users.number.help')}
              rules={edited && !numberOf(edited) ? [] : [required]}
            >
              <Input placeholder="+65 8000 1111" />
            </Form.Item>
            <Form.Item
              name="email"
              label={t('common.email')}
              hidden={editingOwner}
              // Users who signed in with WhatsApp alone have no address.
              rules={[{ required: isNew || Boolean(edited?.email), type: 'email', message: t('common.emailInvalid') }]}
            >
              <Input autoComplete="off" />
            </Form.Item>
            <Form.Item
              name="password"
              label={t('auth.password')}
              hidden={editingOwner}
              extra={isNew ? undefined : t('admins.password.keep')}
              rules={[{ required: isNew, min: 6, message: t('admins.password.min') }]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
            {canListRoles && (
              <Form.Item name="whatsappRoleId" label={t('users.role')} extra={isNew ? undefined : t('users.role.help')} hidden={editingOwner}>
                <Select
                  allowClear
                  disabled={!formRoles}
                  placeholder={formTenant ? t('users.noRole') : t('common.chooseWorkspace')}
                  options={(formRoles || []).map(role => ({
                    value: role.id,
                    label: role.isDefault ? t('users.role.default', { name: role.name }) : role.name,
                  }))}
                />
              </Form.Item>
            )}
            <Form.Item name="status" label={t('common.status')} hidden={editingOwner}>
              <Select options={statusOptions} />
            </Form.Item>
            <Form.Item name="phone" label={t('users.phone')}>
              <Input />
            </Form.Item>
            <Form.Item name="locale" label={t('common.language')}>
              <Select options={localeOptions} />
            </Form.Item>
          </div>
          <Collapse
            ghost
            size="small"
            items={[{
              key: 'more',
              label: t('users.more'),
              forceRender: true,
              children: (
                <>
                  <Form.Item name="profileImage" label={t('users.image')}>
                    <Input placeholder="https://" />
                  </Form.Item>
                  <Form.Item
                    name="permissions"
                    label={t('users.permissions')}
                    extra={t('users.permissions.help')}
                    rules={[{
                      validator: async (_, value?: string) => {
                        // An old value that nobody touched must not block the other fields.
                        if (value?.trim() && value !== edited?.permissions && !isPermissionJson(value)) throw new Error(t('users.permissions.invalid', { example: '{"translate": true}' }));
                      },
                    }]}
                  >
                    <Input.TextArea rows={3} className="portal-code" />
                  </Form.Item>
                </>
              ),
            }]}
          />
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
              {
                key: 'online',
                label: t('users.extension'),
                children: t(viewing.whatsappExtensionOnline ? 'common.online' : 'common.offline'),
              },
              { key: 'number', label: t('users.number'), children: numberOf(viewing) || t('users.noNumber') },
              { key: 'email', label: t('common.email'), children: viewing.email || '-' },
              { key: 'phone', label: t('users.phone'), children: viewing.phone || '-' },
              { key: 'role', label: t('users.role'), children: roleOf(viewing) },
              { key: 'workspace', label: t('common.workspace'), children: workspaceOf(viewing) },
              { key: 'locale', label: t('common.language'), children: localeName(viewing.locale) },
              { key: 'login', label: t('admins.lastLogin'), children: lastLogin(viewing) },
              { key: 'created', label: t('common.createdAt'), children: format.dateTime(viewing.createdAt) },
              { key: 'id', label: 'ID', children: viewing.id },
              { key: 'externalId', label: 'WhatsApp ID', children: <span className="portal-code">{viewing.externalId}</span> },
            ]}
          />
        )}
      </InspectorDrawer>
    </div>
  );
};

export default WhatsAppUserManagement;
