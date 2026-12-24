import React, { useState } from 'react';
import { App, Button, Descriptions, Form, Input, Modal, Select, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import { useErrorText } from '../i18n/errorText';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import InspectorDrawer from '../components/portal/InspectorDrawer';
import ListPagination from '../components/portal/ListPagination';
import PermissionPicker from '../components/portal/PermissionPicker';
import PermissionSummary from '../components/portal/PermissionSummary';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';
import TenantSelect from '../components/portal/TenantSelect';
import { useRecordList } from '../components/portal/useRecordList';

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

interface RoleFormValues {
  tenantId?: string;
  name: string;
  displayName: string;
  description?: string;
  permissions?: string[];
  isActive?: boolean;
}

const parseRolePermissions = (raw: string): string[] => {
  const trimmed = (raw || '').trim();
  if (!trimmed.startsWith('[')) return trimmed.split(',').map(item => item.trim()).filter(Boolean);
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

const nameOf = (role: Role) => role.displayName || role.name;

const RoleManagement: React.FC = () => {
  const { hasPermission, isSuperAdmin, tenantScopeId } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const format = useFormat();
  const { message } = App.useApp();
  const list = useRecordList<Role>(({ page, pageSize }) => apiService.getRoles(page, pageSize));
  // null: closed, 'new': create, otherwise the role being edited.
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<Role | null>(null);
  const [form] = Form.useForm<RoleFormValues>();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all');

  const openEditor = (role: Role | 'new') => {
    form.resetFields();
    if (role !== 'new') {
      form.setFieldsValue({
        tenantId: role.tenantId ? String(role.tenantId) : undefined,
        name: role.name,
        displayName: role.displayName,
        description: role.description,
        permissions: parseRolePermissions(role.permissions),
        isActive: role.isActive,
      });
    }
    setEditing(role);
  };

  const handleSave = async (values: RoleFormValues) => {
    if (!editing || saving) return;
    setSaving(true);
    const chosenTenant = values.tenantId ? Number(values.tenantId) : undefined;
    const ownTenant = editing === 'new' ? tenantScopeId : editing.tenantId;
    const data = {
      name: values.name,
      displayName: values.displayName,
      description: values.description || '',
      isActive: values.isActive !== false,
      permissions: (values.permissions || []).join(','),
      tenantId: isSuperAdmin ? chosenTenant : ownTenant,
    };
    try {
      if (editing === 'new') await apiService.createRole(data);
      else await apiService.updateRole(String(editing.id), data);
      message.success(t('common.saved'));
      setEditing(null);
      list.reload();
    } catch (error) {
      message.error(errorText(error, 'common.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (role: Role) => {
    try {
      await apiService.deleteRole(String(role.id));
      message.success(t('common.deleted'));
      list.reload();
    } catch (error) {
      message.error(errorText(error, 'common.deleteFailed'));
    }
  };

  // The route has no search, so these filters work on the page shown.
  const query = search.trim().toLowerCase();
  const rows = list.rows.filter(role => (status === 'all' || role.isActive === (status === 'active'))
    && [role.name, role.displayName, role.description, role.permissions, role.tenantName, role.tenantCode]
      .some(field => (field || '').toLowerCase().includes(query)));

  const workspaceOf = (role: Role) => (role.tenantId
    ? role.tenantName || role.tenantCode || `#${role.tenantId}`
    : t('common.allWorkspaces'));

  const renderName = (role: Role) => (
    <span className="portal-record__text">
      <button type="button" className="portal-record__title" onClick={() => setViewing(role)}>{nameOf(role)}</button>
      <span className="portal-record__meta">{role.description || role.name}</span>
    </span>
  );

  const renderStatus = (role: Role) => (
    <StatusBadge label={t(role.isActive ? 'common.active' : 'common.inactive')} tone={role.isActive ? 'success' : 'default'} />
  );

  const renderCount = (role: Role) => t('permissions.count', { count: parseRolePermissions(role.permissions).length });

  // A workspace admin sees the shared roles, but only a platform admin changes them.
  const canChange = (role: Role, action: string) => hasPermission(`roles:${action}`) && (isSuperAdmin || !!role.tenantId);

  const renderActions = (role: Role) => (
    <RowActions
      name={nameOf(role)}
      actions={[
        canChange(role, 'update') && { key: 'edit', label: t('common.edit'), onClick: () => openEditor(role) },
        { key: 'view', label: t('common.details'), onClick: () => setViewing(role) },
        canChange(role, 'delete') && {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('roles.delete.title', { name: nameOf(role) }), description: t('common.cannotUndo') },
          onClick: () => handleDelete(role),
        },
      ]}
    />
  );

  const columns: ColumnsType<Role> = [
    { title: t('admins.role'), key: 'name', render: (_, role) => renderName(role) },
    { title: t('roles.tab.permissions'), key: 'permissions', render: (_, role) => renderCount(role) },
    { title: t('roles.usedIn'), key: 'workspace', render: (_, role) => workspaceOf(role) },
    { title: t('common.status'), key: 'status', render: (_, role) => renderStatus(role) },
    { title: t('common.updatedAt'), key: 'updatedAt', render: (_, role) => format.date(role.updatedAt) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 140, render: (_, role) => renderActions(role) },
  ];

  const edited = editing !== null && editing !== 'new' ? editing : null;

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.roles')}
        description={t('roles.portal.help')}
        actions={hasPermission('roles:create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor('new')}>{t('roles.create')}</Button>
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
        mobileCard={(role: Role) => (
          <>
            <div className="portal-card-row">{renderName(role)}{renderStatus(role)}</div>
            <div className="portal-card-row">
              <span className="portal-record__meta">{workspaceOf(role)} · {renderCount(role)}</span>
              {renderActions(role)}
            </div>
          </>
        )}
      />
      <ListPagination page={list.page} pageSize={list.pageSize} total={list.total} onChange={list.setPaging} />

      <Modal
        title={t(editing === 'new' ? 'roles.create' : 'roles.edit')}
        open={editing !== null}
        onCancel={() => { if (!saving) setEditing(null); }}
        onOk={() => form.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        cancelButtonProps={{ disabled: saving }}
        width={720}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ isActive: true, permissions: [] }}>
          <div className="portal-form-columns">
            <Form.Item name="displayName" label={t('common.name')} rules={[{ required: true, message: t('common.required') }]}>
              <Input />
            </Form.Item>
            <Form.Item name="name" label={t('roles.code')} extra={t('roles.code.help')} rules={[{ required: true, message: t('common.required') }]}>
              <Input />
            </Form.Item>
          </div>
          <Form.Item name="description" label={t('common.description')}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <div className="portal-form-columns">
            {isSuperAdmin && (
              <Form.Item name="tenantId" label={t('roles.usedIn')}>
                <TenantSelect known={edited?.tenantId ? { value: String(edited.tenantId), label: workspaceOf(edited) } : undefined} />
              </Form.Item>
            )}
            <Form.Item name="isActive" label={t('common.status')}>
              <Select options={[{ value: true, label: t('common.active') }, { value: false, label: t('common.inactive') }]} />
            </Form.Item>
          </div>
          {editing !== null && (
            <Form.Item
              name="permissions"
              label={t('roles.tab.permissions')}
              // The server ignores an empty list, so it would keep the old permissions.
              rules={[{ required: true, type: 'array', min: 1, message: t('permissions.required') }]}
            >
              <PermissionPicker />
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
              { key: 'code', label: t('roles.code'), children: <Tag className="portal-code">{viewing.name}</Tag> },
              { key: 'description', label: t('common.description'), children: viewing.description || '-' },
              { key: 'workspace', label: t('roles.usedIn'), children: workspaceOf(viewing) },
              { key: 'created', label: t('common.createdAt'), children: format.dateTime(viewing.createdAt) },
              { key: 'updated', label: t('common.updatedAt'), children: format.dateTime(viewing.updatedAt) },
              { key: 'permissions', label: t('roles.tab.permissions'), children: <PermissionSummary names={parseRolePermissions(viewing.permissions)} /> },
            ]}
          />
        )}
      </InspectorDrawer>
    </div>
  );
};

export default RoleManagement;
