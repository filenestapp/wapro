import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App, Button, Checkbox, Form, Input, Modal, Select, Switch, Tabs, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import { loadAll } from '../services/loadAll';
import { useAuth } from '../contexts/AuthContext';
import { useT } from '../i18n/useT';
import { useErrorText, useServerText } from '../i18n/errorText';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import EmptyState from '../components/portal/EmptyState';
import type { PagedOption } from '../components/portal/PagedSelect';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';
import TenantSelect from '../components/portal/TenantSelect';
import {
  defaultExtensionOperations,
  defaultExtensionPages,
  extensionPermissionModules,
  optInExtensionOperationKeys,
  optInExtensionPageKeys,
  resolveRolePermissionMap,
} from '../config/extensionPermissionCatalog';

type Flags = Record<string, boolean>;

interface RolePermissions {
  smartReply?: boolean;
  translate?: boolean;
  screenshot?: boolean;
  quickReply?: boolean;
  messageFunctions?: boolean;
  pages: Flags;
  operations: Flags;
  roleUnavailable?: boolean;
}

interface Action {
  id: number;
  name: string;
  description?: string;
  isActive: boolean;
}

interface WhatsAppRole {
  id: number;
  name: string;
  description?: string;
  isActive: boolean;
  isDefault: boolean;
}

interface RoleFormValues {
  name: string;
  description?: string;
  isActive: boolean;
  isDefault: boolean;
}

interface ConfigValues {
  pages: Flags;
  operations: Flags;
  actionIds?: number[];
}

/** What the admin may change. The rest is not read, not shown and not saved. */
interface RoleConfig {
  role: WhatsAppRole;
  permissions?: RolePermissions;
  /** assigned: IDs of the AI actions the role has now. */
  actions?: { all: Action[]; assigned: number[] };
}

const validMap = (map: unknown): map is Flags => !!map && typeof map === 'object' && !Array.isArray(map)
  && Object.keys(map).length > 0 && Object.values(map).every(value => typeof value === 'boolean');

const readPermissions = async (tenantId: number, roleId: number): Promise<RolePermissions> => {
  const permissions: RolePermissions | undefined = (await apiService.getRolePermissions(tenantId, roleId))?.permissions;
  if (!permissions || permissions.roleUnavailable || !validMap(permissions.pages) || !validMap(permissions.operations)) {
    throw new Error('Incomplete role permissions');
  }
  return permissions;
};

const readActions = async (tenantId: number, roleId: number) => {
  const [result, all] = await Promise.all([
    apiService.getRoleActions(tenantId, roleId),
    loadAll<Action>((page, pageSize) => apiService.getActions(tenantId, page, pageSize)),
  ]);
  const assignments: { actionId: number; checked: number }[] | undefined = result?.actions;
  if (!Array.isArray(assignments)) throw new Error('Incomplete role actions');
  return { all, assigned: assignments.filter(item => item.checked === 1).map(item => item.actionId) };
};

const WhatsAppRoleManagement: React.FC = () => {
  const { hasPermission, isSuperAdmin, tenantScopeId } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const serverText = useServerText();
  const { message } = App.useApp();
  const canSetPermissions = hasPermission('whatsapp_roles:get_permissions') && hasPermission('whatsapp_roles:update_permissions');
  // A save replaces the whole list of actions, so the admin must be able to read all of them.
  const canSetActions = hasPermission('whatsapp_roles:get_actions') && hasPermission('whatsapp_roles:update_actions')
    && hasPermission('actions:list');
  const [workspace, setWorkspace] = useState<PagedOption | null>(null);
  const tenantId = isSuperAdmin ? Number(workspace?.value) || undefined : tenantScopeId;
  const [roles, setRoles] = useState<WhatsAppRole[]>([]);
  const [loading, setLoading] = useState(false);
  // null: closed, 'new': create, otherwise the role being edited.
  const [editing, setEditing] = useState<WhatsAppRole | 'new' | null>(null);
  const [config, setConfig] = useState<RoleConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<RoleFormValues>();
  const [configForm] = Form.useForm<ConfigValues>();
  const latestLoad = useRef(0);
  const configRequest = useRef(0);

  const showError = useCallback((error: unknown, fallback: string) => {
    message.error(errorText(error, fallback));
  }, [errorText, message]);

  // A platform admin starts with the first workspace, because roles belong to one workspace.
  useEffect(() => {
    if (!isSuperAdmin) return undefined;
    let current = true;
    apiService.getTenants(1, 1)
      .then(({ data }) => {
        const first = data?.[0];
        if (current && first) setWorkspace(chosen => chosen ?? { value: String(first.id), label: first.name || first.code });
      })
      .catch(error => { if (current) showError(error, 'tenants.loadFailed'); });
    return () => { current = false; };
  }, [isSuperAdmin, showError]);

  const loadRoles = useCallback(async () => {
    const current = ++latestLoad.current;
    if (!tenantId) return;
    setLoading(true);
    try {
      const response = await apiService.getWhatsAppRoles(tenantId);
      if (current === latestLoad.current) setRoles(response.roles || []);
    } catch (error) {
      if (current === latestLoad.current) showError(error, 'roles.loadFailed');
    } finally {
      if (current === latestLoad.current) setLoading(false);
    }
  }, [showError, tenantId]);

  useEffect(() => {
    setRoles([]);
    setEditing(null);
    setConfig(null);
    loadRoles();
    return () => {
      latestLoad.current += 1;
      configRequest.current += 1;
    };
  }, [loadRoles]);

  // After a save or delete, read the workspace that is chosen then.
  const reloadRoles = useRef(loadRoles);
  reloadRoles.current = loadRoles;

  const openEditor = (role: WhatsAppRole | 'new') => {
    configRequest.current += 1;
    form.resetFields();
    if (role !== 'new') {
      form.setFieldsValue({
        name: role.name, description: role.description, isActive: role.isActive, isDefault: role.isDefault,
      });
    }
    setEditing(role);
  };

  // The server keeps one default role: another role has to become the default.
  const editsDefault = editing !== null && editing !== 'new' && editing.isDefault;

  const handleSave = async (values: RoleFormValues) => {
    if (!editing || !tenantId || saving) return;
    setSaving(true);
    try {
      if (editing === 'new') await apiService.createWhatsAppRole(tenantId, values);
      else await apiService.updateWhatsAppRole(tenantId, editing.id, values);
      message.success(t('common.saved'));
      setEditing(null);
      reloadRoles.current();
    } catch (error) {
      showError(error, 'common.saveFailed');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (role: WhatsAppRole) => {
    if (!tenantId) return;
    try {
      await apiService.deleteWhatsAppRole(tenantId, role.id);
      message.success(t('common.deleted'));
      reloadRoles.current();
    } catch (error) {
      showError(error, 'common.deleteFailed');
    }
  };

  const openConfig = async (role: WhatsAppRole) => {
    if (!tenantId) return;
    const request = ++configRequest.current;
    const result = await Promise.all([
      canSetPermissions ? readPermissions(tenantId, role.id) : undefined,
      canSetActions ? readActions(tenantId, role.id) : undefined,
    ]).catch(() => null);
    if (request !== configRequest.current) return;
    if (!result) {
      message.error(t('roles.readFailed'));
      return;
    }
    const [permissions, actions] = result;
    configForm.resetFields();
    if (permissions) configForm.setFieldsValue({
      pages: resolveRolePermissionMap(permissions.pages, defaultExtensionPages, optInExtensionPageKeys),
      operations: {
        ...resolveRolePermissionMap(permissions.operations, defaultExtensionOperations, optInExtensionOperationKeys),
        smartReply: permissions.smartReply ?? true,
        translate: permissions.translate ?? true,
        screenshot: permissions.screenshot ?? true,
        quickReply: permissions.quickReply ?? true,
        messageFunctions: permissions.messageFunctions ?? true,
        ...permissions.operations,
      },
    });
    if (actions) configForm.setFieldsValue({ actionIds: actions.assigned });
    setConfig({ role, permissions, actions });
  };

  const handleSaveConfig = async (values: ConfigValues) => {
    if (!config || !tenantId || saving) return;
    setSaving(true);
    const { role, permissions, actions } = config;
    try {
      if (permissions) {
        // Saved keys that this dialog does not show keep their value.
        const operations = {
          ...permissions.operations,
          ...resolveRolePermissionMap(values.operations, defaultExtensionOperations, optInExtensionOperationKeys),
        };
        await apiService.updateRolePermissions(tenantId, role.id, {
          smartReply: !!operations.smartReply,
          translate: !!operations.translate,
          screenshot: !!operations.screenshot,
          quickReply: !!operations.quickReply,
          messageFunctions: !!operations.messageFunctions,
          pages: {
            ...permissions.pages,
            ...resolveRolePermissionMap(values.pages, defaultExtensionPages, optInExtensionPageKeys),
          },
          operations,
        });
      }
      if (actions) {
        // The route replaces the whole list, so assigned actions that are not listed are sent again.
        const hidden = actions.assigned.filter(id => !actions.all.some(action => action.id === id));
        const actionIds = Array.from(new Set([...hidden, ...(values.actionIds || [])]));
        await apiService.updateRoleActions(tenantId, role.id, { actionIds, checked: actionIds.map(() => 1) });
      }
      message.success(t('common.saved'));
    } catch {
      // The permissions may be saved without the actions, so only a new read shows what is stored.
      message.error(t('roles.saveUnconfirmed'));
    } finally {
      setConfig(null);
      reloadRoles.current();
      setSaving(false);
    }
  };

  const renderName = (role: WhatsAppRole) => (
    <span className="portal-record__text">
      <span>{role.name} {role.isDefault && <StatusBadge label={t('roles.default')} tone="info" />}</span>
      {role.description && <span className="portal-record__meta">{serverText(role.description)}</span>}
    </span>
  );

  const renderStatus = (role: WhatsAppRole) => (
    <StatusBadge label={t(role.isActive ? 'common.active' : 'common.inactive')} tone={role.isActive ? 'success' : 'default'} />
  );

  const renderActions = (role: WhatsAppRole) => (
    <RowActions
      name={role.name}
      visible={2}
      actions={[
        (canSetPermissions || canSetActions) && { key: 'configure', label: t('roles.configure'), onClick: () => openConfig(role) },
        hasPermission('whatsapp_roles:update') && { key: 'edit', label: t('common.edit'), onClick: () => openEditor(role) },
        // The server keeps the default role.
        hasPermission('whatsapp_roles:delete') && !role.isDefault && {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('roles.delete.title', { name: role.name }), description: t('roles.delete.extension') },
          onClick: () => handleDelete(role),
        },
      ]}
    />
  );

  const columns: ColumnsType<WhatsAppRole> = [
    { title: t('admins.role'), key: 'name', render: (_, role) => renderName(role) },
    { title: t('common.status'), key: 'status', render: (_, role) => renderStatus(role) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 200, render: (_, role) => renderActions(role) },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.whatsapp-roles')}
        description={t('roles.extension.help')}
        actions={hasPermission('whatsapp_roles:create') && (
          <Button type="primary" icon={<PlusOutlined />} disabled={!tenantId} onClick={() => openEditor('new')}>{t('roles.create')}</Button>
        )}
      />
      <FilterToolbar
        controls={isSuperAdmin && (
          <TenantSelect
            value={workspace?.value}
            known={workspace || undefined}
            allowClear={false}
            placeholder={t('common.chooseWorkspace')}
            onChange={(_, option) => { if (option) setWorkspace(option); }}
          />
        )}
        actions={<RefreshButton onClick={loadRoles} loading={loading} />}
      />
      <DataTableFrame
        rowKey="id"
        columns={columns}
        dataSource={roles}
        loading={loading}
        pagination={false}
        emptyDescription={t('roles.empty')}
        mobileCard={(role: WhatsAppRole) => (
          <>
            <div className="portal-card-row">{renderName(role)}{renderStatus(role)}</div>
            {renderActions(role)}
          </>
        )}
      />

      <Modal
        title={t(editing === 'new' ? 'roles.create' : 'roles.edit')}
        open={editing !== null}
        onCancel={() => { if (!saving) setEditing(null); }}
        onOk={() => form.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        cancelButtonProps={{ disabled: saving }}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ isActive: true, isDefault: false }}>
          <Form.Item name="name" label={t('common.name')} rules={[{ required: true, message: t('common.required') }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label={t('common.description')}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="isActive" label={t('common.status')}>
            <Select options={[{ value: true, label: t('common.active') }, { value: false, label: t('common.inactive') }]} />
          </Form.Item>
          <Form.Item
            name="isDefault"
            label={t('roles.default')}
            extra={t(editsDefault ? 'roles.default.keep' : 'roles.default.help')}
            valuePropName="checked"
          >
            <Switch disabled={editsDefault} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t('roles.configureOf', { name: config?.role.name || '' })}
        open={config !== null}
        onCancel={() => { if (!saving) setConfig(null); }}
        onOk={() => configForm.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        cancelButtonProps={{ disabled: saving }}
        width={760}
        forceRender
      >
        <Form form={configForm} layout="vertical" onFinish={handleSaveConfig}>
          <Tabs
            items={[
              ...(canSetPermissions ? [{
                key: 'permissions',
                label: t('roles.tab.permissions'),
                forceRender: true,
                children: extensionPermissionModules.map(module => (
                  <section key={module.key}>
                    <h3 className="portal-form-section">{t(`extension.module.${module.key}`)}</h3>
                    {([['pages', module.pages], ['operations', module.operations]] as const).map(([group, items]) => items.length > 0 && (
                      <div className="portal-check-group" key={group}>
                        <span className="portal-record__meta">{t(`roles.${group}`)}</span>
                        <div className="portal-check-grid">
                          {items.map(item => (
                            <Form.Item key={item.key} name={[group, item.key]} valuePropName="checked" noStyle>
                              <Checkbox>{t(`extension.${group}.${item.key}`)}</Checkbox>
                            </Form.Item>
                          ))}
                        </div>
                      </div>
                    ))}
                  </section>
                )),
              }] : []),
              ...(canSetActions ? [{
                key: 'actions',
                label: t('roles.tab.actions'),
                forceRender: true,
                children: config?.actions?.all.length === 0 ? (
                  <EmptyState variant="inline" title={t('common.empty')} description={t('roles.actions.empty')} />
                ) : (
                  <Form.Item name="actionIds" noStyle>
                    <Checkbox.Group className="portal-check-grid">
                      {config?.actions?.all.map(action => (
                        <Checkbox key={action.id} value={action.id}>
                          <span className="portal-record__text">
                            <span>{serverText(action.name)} {!action.isActive && <Tag>{t('common.inactive')}</Tag>}</span>
                            {action.description && <span className="portal-record__meta">{serverText(action.description)}</span>}
                          </span>
                        </Checkbox>
                      ))}
                    </Checkbox.Group>
                  </Form.Item>
                ),
              }] : []),
            ]}
          />
        </Form>
      </Modal>
    </div>
  );
};

export default WhatsAppRoleManagement;
