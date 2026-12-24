import React, { useState } from 'react';
import { App, Button, Form, Input, Modal, Select } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useT } from '../i18n/useT';
import { useErrorText } from '../i18n/errorText';
import { usePermissionTexts, type PortalPermission } from '../i18n/usePermissionTexts';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import ListPagination from '../components/portal/ListPagination';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import { useRecordList } from '../components/portal/useRecordList';

type PermissionFormValues = Omit<PortalPermission, 'id'>;

const PermissionManagement: React.FC = () => {
  const { isSuperAdmin, hasPermission } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const { moduleName, actionName, modules } = usePermissionTexts();
  const { message } = App.useApp();
  const [resource, setResource] = useState<string>();
  const list = useRecordList<PortalPermission>(
    ({ page, pageSize, search }) => apiService.getPermissions(page, pageSize, { resource, search }),
    resource,
  );
  // null: closed, 'new': create, otherwise the permission being edited.
  const [editing, setEditing] = useState<PortalPermission | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<PermissionFormValues>();
  const canChange = (action: string) => isSuperAdmin && hasPermission(`permissions:${action}`);

  const openEditor = (permission: PortalPermission | 'new') => {
    form.resetFields();
    if (permission !== 'new') form.setFieldsValue(permission);
    setEditing(permission);
  };

  const handleSave = async (values: PermissionFormValues) => {
    if (!editing || saving) return;
    setSaving(true);
    try {
      if (editing === 'new') await apiService.createPermission(values);
      else await apiService.updatePermission(String(editing.id), values);
      message.success(t('common.saved'));
      setEditing(null);
      list.reload();
    } catch (error) {
      message.error(errorText(error, 'common.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (permission: PortalPermission) => {
    try {
      await apiService.deletePermission(String(permission.id));
      message.success(t('common.deleted'));
      list.reload();
    } catch (error) {
      message.error(errorText(error, 'common.deleteFailed'));
    }
  };

  const renderActions = (permission: PortalPermission) => (
    <RowActions
      name={permission.name}
      actions={[
        canChange('update') && { key: 'edit', label: t('common.edit'), onClick: () => openEditor(permission) },
        canChange('delete') && {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('common.deleteTitle', { name: permission.name }), description: t('common.cannotUndo') },
          onClick: () => handleDelete(permission),
        },
      ]}
    />
  );

  const columns: ColumnsType<PortalPermission> = [
    { title: t('permissions.module'), key: 'module', render: (_, permission) => moduleName(permission.resource) },
    { title: t('permissions.permission'), key: 'permission', render: (_, permission) => actionName(permission) },
    { title: t('permissions.code'), key: 'code', render: (_, permission) => <span className="portal-code">{permission.name}</span> },
    ...(canChange('update') || canChange('delete')
      ? [{ title: t('common.actions'), key: 'actions', fixed: 'right' as const, width: 140, render: (_: unknown, permission: PortalPermission) => renderActions(permission) }]
      : []),
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.permissions')}
        description={t('permissions.help')}
        actions={canChange('create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor('new')}>{t('permissions.create')}</Button>
        )}
      />
      <FilterToolbar
        controls={(
          <>
            <Input
              className="portal-filter-toolbar__search"
              prefix={<SearchOutlined />}
              placeholder={t('permissions.searchCode')}
              aria-label={t('permissions.searchCode')}
              value={list.searchTerm}
              onChange={(event) => list.setSearchTerm(event.target.value)}
              onPressEnter={list.searchNow}
              allowClear
            />
            <Select
              className="portal-paged-select"
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={t('permissions.allModules')}
              aria-label={t('permissions.module')}
              value={resource}
              options={modules}
              onChange={setResource}
            />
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
        mobileCard={(permission: PortalPermission) => (
          <div className="portal-card-row">
            <span className="portal-record__text">
              <span>{moduleName(permission.resource)} · {actionName(permission)}</span>
              <span className="portal-code">{permission.name}</span>
            </span>
            {renderActions(permission)}
          </div>
        )}
      />
      <ListPagination page={list.page} pageSize={list.pageSize} total={list.total} onChange={list.setPaging} />

      <Modal
        title={t(editing === 'new' ? 'permissions.create' : 'permissions.edit')}
        open={editing !== null}
        onCancel={() => { if (!saving) setEditing(null); }}
        onOk={() => form.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        cancelButtonProps={{ disabled: saving }}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={handleSave}>
          <Form.Item name="displayName" label={t('common.name')} rules={[{ required: true, message: t('common.required') }]}>
            <Input />
          </Form.Item>
          <Form.Item name="name" label={t('permissions.code')} rules={[{ required: true, message: t('common.required') }]}>
            <Input placeholder="contacts:list" />
          </Form.Item>
          <div className="portal-form-columns">
            <Form.Item name="resource" label={t('permissions.moduleCode')} rules={[{ required: true, message: t('common.required') }]}>
              <Input placeholder="contacts" />
            </Form.Item>
            <Form.Item name="action" label={t('permissions.actionCode')} rules={[{ required: true, message: t('common.required') }]}>
              <Input placeholder="list" />
            </Form.Item>
          </div>
          <Form.Item name="description" label={t('common.description')}>
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default PermissionManagement;
