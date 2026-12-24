import React, { useState } from 'react';
import { Alert, App, Button, DatePicker, Descriptions, Form, Input, Modal, Select, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { PlusOutlined } from '@ant-design/icons';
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

interface APIKey {
  id: number;
  tenantId?: number;
  tenantName?: string;
  tenantCode?: string;
  adminUsername?: string;
  name: string;
  keyPrefix: string;
  permissions: string[] | null;
  isActive: boolean;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  createdAt: string;
}

interface APIKeyFormValues {
  tenantId?: string;
  name: string;
  expiresAt?: Dayjs | null;
  permissions?: string[];
  isActive?: boolean;
}

const APIKeyManagement: React.FC = () => {
  const { hasPermission, isSuperAdmin } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const format = useFormat();
  const { message } = App.useApp();
  const list = useRecordList<APIKey>(({ page, pageSize }) => apiService.getAPIKeys(page, pageSize));
  // null: closed, 'new': create, otherwise the key being edited.
  const [editing, setEditing] = useState<APIKey | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<APIKey | null>(null);
  const [createdKey, setCreatedKey] = useState('');
  const [form] = Form.useForm<APIKeyFormValues>();

  const openEditor = (key: APIKey | 'new') => {
    form.resetFields();
    if (key !== 'new') {
      form.setFieldsValue({
        name: key.name,
        permissions: key.permissions || [],
        isActive: key.isActive,
        expiresAt: key.expiresAt ? dayjs(key.expiresAt) : null,
      });
    }
    setEditing(key);
  };

  const handleSave = async (values: APIKeyFormValues) => {
    if (!editing || saving) return;
    setSaving(true);
    const data = {
      name: values.name,
      permissions: values.permissions || [],
      expiresAt: values.expiresAt?.toISOString(),
    };
    try {
      if (editing === 'new') {
        const result = await apiService.createAPIKey({
          ...data, tenantId: isSuperAdmin && values.tenantId ? Number(values.tenantId) : undefined,
        });
        setCreatedKey(result.key);
      } else {
        await apiService.updateAPIKey(String(editing.id), {
          ...data, isActive: values.isActive, clearExpiresAt: Boolean(editing.expiresAt && !values.expiresAt),
        });
        message.success(t('common.saved'));
      }
      setEditing(null);
      list.reload();
    } catch (error) {
      message.error(errorText(error, 'common.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async (key: APIKey) => {
    try {
      await apiService.deleteAPIKey(String(key.id));
      message.success(t('apiKeys.revoked'));
      list.reload();
    } catch (error) {
      message.error(errorText(error, 'common.deleteFailed'));
    }
  };

  const workspaceOf = (key: APIKey) => (key.tenantId
    ? key.tenantName || key.tenantCode || `#${key.tenantId}`
    : t('common.allWorkspaces'));
  const lastUsed = (key: APIKey) => (key.lastUsedAt ? format.dateTime(key.lastUsedAt) : t('common.never'));
  const expires = (key: APIKey) => (key.expiresAt ? format.dateTime(key.expiresAt) : t('apiKeys.noExpiry'));

  const renderName = (key: APIKey) => (
    <span className="portal-record__text">
      <button type="button" className="portal-record__title" onClick={() => setViewing(key)}>{key.name}</button>
      <span className="portal-code">{key.keyPrefix}…</span>
    </span>
  );

  const renderStatus = (key: APIKey) => {
    if (!key.isActive) return <StatusBadge label={t('common.inactive')} />;
    return key.expiresAt && new Date(key.expiresAt).getTime() < Date.now()
      ? <StatusBadge label={t('sessions.expired')} tone="warning" />
      : <StatusBadge label={t('common.active')} tone="success" />;
  };

  const renderActions = (key: APIKey) => (
    <RowActions
      name={key.name}
      actions={[
        hasPermission('api_keys:update') && { key: 'edit', label: t('common.edit'), onClick: () => openEditor(key) },
        { key: 'view', label: t('common.details'), onClick: () => setViewing(key) },
        hasPermission('api_keys:delete') && {
          key: 'revoke',
          label: t('apiKeys.revoke'),
          danger: true,
          confirm: { title: t('apiKeys.revoke.title', { name: key.name }), description: t('apiKeys.revoke.help') },
          onClick: () => handleRevoke(key),
        },
      ]}
    />
  );

  const columns: ColumnsType<APIKey> = [
    { title: t('common.name'), key: 'name', render: (_, key) => renderName(key) },
    ...(isSuperAdmin ? [{ title: t('common.workspace'), key: 'workspace', render: (_: unknown, key: APIKey) => workspaceOf(key) }] : []),
    { title: t('roles.tab.permissions'), key: 'permissions', render: (_, key) => t('permissions.count', { count: key.permissions?.length || 0 }) },
    { title: t('apiKeys.lastUsed'), key: 'lastUsed', render: (_, key) => lastUsed(key) },
    { title: t('sessions.expiresAt'), key: 'expires', render: (_, key) => expires(key) },
    { title: t('common.status'), key: 'status', render: (_, key) => renderStatus(key) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 140, render: (_, key) => renderActions(key) },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.api-keys')}
        description={t('apiKeys.help')}
        actions={hasPermission('api_keys:create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor('new')}>{t('apiKeys.create')}</Button>
        )}
      />
      <FilterToolbar actions={<RefreshButton onClick={list.reload} loading={list.loading} />} />
      <DataTableFrame
        rowKey="id"
        columns={columns}
        dataSource={list.rows}
        loading={list.loading}
        failed={list.failed}
        pagination={false}
        mobileCard={(key: APIKey) => (
          <>
            <div className="portal-card-row">{renderName(key)}{renderStatus(key)}</div>
            <div className="portal-card-row">
              <span className="portal-record__meta">{t('apiKeys.lastUsed')}: {lastUsed(key)}</span>
              {renderActions(key)}
            </div>
          </>
        )}
      />
      <ListPagination page={list.page} pageSize={list.pageSize} total={list.total} onChange={list.setPaging} />

      <Modal
        title={t(editing === 'new' ? 'apiKeys.create' : 'apiKeys.edit')}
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
        <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ permissions: [], isActive: true }}>
          <div className="portal-form-columns">
            <Form.Item name="name" label={t('common.name')} rules={[{ required: true, message: t('common.required') }]}>
              <Input />
            </Form.Item>
            <Form.Item name="expiresAt" label={t('sessions.expiresAt')}>
              <DatePicker
                showTime={{ format: 'HH:mm' }}
                format="YYYY-MM-DD HH:mm"
                placeholder={t('apiKeys.noExpiry')}
                disabledDate={date => date.isBefore(dayjs().startOf('day'))}
                style={{ width: '100%' }}
              />
            </Form.Item>
          </div>
          {editing === 'new' && isSuperAdmin && (
            <Form.Item name="tenantId" label={t('common.workspace')} extra={t('apiKeys.workspace.help')}>
              <TenantSelect />
            </Form.Item>
          )}
          {editing !== 'new' && (
            <Form.Item name="isActive" label={t('common.status')}>
              <Select options={[{ value: true, label: t('common.active') }, { value: false, label: t('common.inactive') }]} />
            </Form.Item>
          )}
          {editing !== null && (
            <Form.Item
              name="permissions"
              label={t('roles.tab.permissions')}
              rules={[{ required: true, type: 'array', min: 1, message: t('permissions.required') }]}
            >
              <PermissionPicker />
            </Form.Item>
          )}
        </Form>
      </Modal>

      <Modal
        title={t('apiKeys.created')}
        open={createdKey !== ''}
        // The key is shown only once, so only the button closes this dialog.
        closable={false}
        keyboard={false}
        maskClosable={false}
        footer={<Button type="primary" onClick={() => setCreatedKey('')}>{t('apiKeys.copied')}</Button>}
      >
        <Alert type="warning" showIcon message={t('apiKeys.created.help')} />
        <Typography.Paragraph className="portal-secret" copyable={{ text: createdKey }}>{createdKey}</Typography.Paragraph>
      </Modal>

      <InspectorDrawer title={viewing?.name || ''} open={viewing !== null} onClose={() => setViewing(null)}>
        {viewing && (
          <Descriptions
            column={1}
            size="small"
            className="portal-details"
            items={[
              { key: 'status', label: t('common.status'), children: renderStatus(viewing) },
              { key: 'prefix', label: t('apiKeys.prefix'), children: <span className="portal-code">{viewing.keyPrefix}…</span> },
              { key: 'workspace', label: t('common.workspace'), children: workspaceOf(viewing) },
              { key: 'admin', label: t('apiKeys.owner'), children: viewing.adminUsername || '-' },
              { key: 'used', label: t('apiKeys.lastUsed'), children: lastUsed(viewing) },
              { key: 'expires', label: t('sessions.expiresAt'), children: expires(viewing) },
              { key: 'created', label: t('common.createdAt'), children: format.dateTime(viewing.createdAt) },
              { key: 'permissions', label: t('roles.tab.permissions'), children: <PermissionSummary names={viewing.permissions || []} /> },
            ]}
          />
        )}
      </InspectorDrawer>
    </div>
  );
};

export default APIKeyManagement;
