import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Switch } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import { useErrorText } from '../i18n/errorText';
import DataTableFrame from '../components/portal/DataTableFrame';
import EmptyState from '../components/portal/EmptyState';
import FilterToolbar from '../components/portal/FilterToolbar';
import PageHeader from '../components/portal/PageHeader';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';

interface UserWorkflow {
  id: string;
  name: string;
  action: string;
  checked: number;
  icon?: string;
  label?: string;
  description?: string;
  priority?: number;
  dataUpdatedAt?: string;
}

interface WorkflowFormValues {
  id: string;
  name: string;
  label?: string;
  icon?: string;
  description?: string;
  enabled: boolean;
  priority?: number;
  action?: string;
}

const nameOf = (workflow: UserWorkflow) => workflow.label || workflow.name;

const formatJSON = (value: string) => {
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
};

const isJSONObject = (value: string) => {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
};

const WorkflowManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const t = useT();
  const errorText = useErrorText();
  const format = useFormat();
  const { message } = App.useApp();
  const { hasPermission } = useAuth();
  const [form] = Form.useForm<WorkflowFormValues>();
  const [workflows, setWorkflows] = useState<UserWorkflow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  // null: closed, 'new': create, otherwise the workflow being edited.
  const [editing, setEditing] = useState<UserWorkflow | 'new' | null>(null);
  const latestLoad = useRef(0);
  // Which opening of the editor is on screen. An older save must not close or unlock it.
  const editorRun = useRef(0);

  const loadWorkflows = useCallback(async () => {
    const current = ++latestLoad.current;
    if (!filterUserId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await apiService.getUserWorkflows(filterUserId);
      if (current === latestLoad.current) setWorkflows(data || []);
    } catch (error) {
      if (current === latestLoad.current) message.error(errorText(error, 'common.loadFailed'));
    } finally {
      if (current === latestLoad.current) setLoading(false);
    }
  }, [errorText, filterUserId, message]);

  useEffect(() => {
    // Do not show the workflows of the user before.
    setWorkflows([]);
    editorRun.current += 1;
    setSaving(false);
    setEditing(null);
  }, [filterUserId]);

  useEffect(() => {
    loadWorkflows();
    return () => { latestLoad.current += 1; };
  }, [loadWorkflows]);

  // After a save or delete, read the user that is chosen then.
  const reloadWorkflows = useRef(loadWorkflows);
  reloadWorkflows.current = loadWorkflows;

  const openEditor = (workflow: UserWorkflow | 'new') => {
    editorRun.current += 1;
    setSaving(false);
    form.resetFields();
    if (workflow !== 'new') {
      form.setFieldsValue({
        id: workflow.id,
        name: workflow.name,
        label: workflow.label,
        icon: workflow.icon,
        description: workflow.description,
        enabled: Boolean(workflow.checked),
        priority: workflow.priority || 0,
        action: formatJSON(workflow.action || ''),
      });
    }
    setEditing(workflow);
  };

  const handleSave = async (values: WorkflowFormValues) => {
    if (!filterUserId || !editing || saving) return;
    const run = editorRun.current;
    setSaving(true);
    const data = {
      id: values.id,
      name: values.name,
      label: values.label || '',
      icon: values.icon || '',
      description: values.description || '',
      checked: values.enabled ? 1 : 0,
      priority: values.priority ?? 0,
      action: values.action || '',
    };
    try {
      if (editing === 'new') await apiService.createUserWorkflow(filterUserId, data);
      else await apiService.updateUserWorkflow(filterUserId, editing.id, data);
      message.success(t('common.saved'));
      if (run === editorRun.current) setEditing(null);
      reloadWorkflows.current();
    } catch (error) {
      message.error(errorText(error, 'common.saveFailed'));
    } finally {
      if (run === editorRun.current) setSaving(false);
    }
  };

  const handleDelete = async (workflow: UserWorkflow) => {
    if (!filterUserId) return;
    try {
      await apiService.deleteUserWorkflow(filterUserId, workflow.id);
      message.success(t('common.deleted'));
      reloadWorkflows.current();
    } catch (error) {
      message.error(errorText(error, 'common.deleteFailed'));
    }
  };

  const renderName = (workflow: UserWorkflow) => (
    <span className="portal-record__text">
      <span className="portal-record__title portal-clamp">{nameOf(workflow)}</span>
      <span className="portal-record__meta portal-clamp">{workflow.description || workflow.id}</span>
    </span>
  );

  const renderStatus = (workflow: UserWorkflow) => (
    <StatusBadge label={t(workflow.checked ? 'common.active' : 'common.inactive')} tone={workflow.checked ? 'success' : 'default'} />
  );

  const renderActions = (workflow: UserWorkflow) => (
    <RowActions
      name={nameOf(workflow)}
      actions={[
        hasPermission('cloud_actions:update') && { key: 'edit', label: t('common.edit'), onClick: () => openEditor(workflow) },
        hasPermission('cloud_actions:delete') && {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('common.deleteTitle', { name: nameOf(workflow) }), description: t('common.cannotUndo') },
          onClick: () => handleDelete(workflow),
        },
      ]}
    />
  );

  const columns: ColumnsType<UserWorkflow> = [
    { title: t('common.name'), key: 'name', render: (_, record) => renderName(record) },
    { title: t('common.status'), key: 'status', render: (_, record) => renderStatus(record) },
    {
      title: t('workflows.priority'),
      key: 'priority',
      align: 'right',
      sorter: (a, b) => (a.priority || 0) - (b.priority || 0),
      render: (_, record) => format.number(record.priority),
    },
    { title: t('common.updatedAt'), key: 'updatedAt', render: (_, record) => format.dateTime(record.dataUpdatedAt) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 120, render: (_, record) => renderActions(record) },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.user-workflows')}
        description={t('workflows.help')}
        actions={filterUserId && hasPermission('cloud_actions:create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor('new')}>{t('workflows.create')}</Button>
        )}
      />
      <FilterToolbar actions={filterUserId && <RefreshButton onClick={loadWorkflows} loading={loading} />} />
      {filterUserId ? (
        <DataTableFrame
          columns={columns}
          dataSource={workflows}
          rowKey="id"
          loading={loading}
          pagination={false}
          emptyDescription={t('workflows.empty')}
          mobileCard={(record) => (
            <>
              <div className="portal-card-row">{renderName(record)}{renderStatus(record)}</div>
              <div className="portal-card-row">
                <span className="portal-record__meta">{format.dateTime(record.dataUpdatedAt)}</span>
                {renderActions(record)}
              </div>
            </>
          )}
        />
      ) : (
        <EmptyState title={t('userFilter.choose')} description={t('workflows.chooseUser')} />
      )}

      <Modal
        title={t(editing === 'new' ? 'workflows.create' : 'workflows.edit')}
        open={editing !== null}
        onCancel={() => setEditing(null)}
        onOk={() => form.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        width={720}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ enabled: true, priority: 0 }}>
          <Form.Item name="name" label={t('common.name')} rules={[{ required: true, message: t('common.required') }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="id"
            label={t('workflows.id')}
            extra={editing === 'new' ? t('workflows.id.help') : undefined}
            rules={[{ required: true, message: t('common.required') }]}
          >
            <Input disabled={editing !== 'new'} placeholder="lead-follow-up" />
          </Form.Item>
          <Form.Item name="description" label={t('common.description')}>
            <Input />
          </Form.Item>
          <div className="portal-form-columns">
            <Form.Item name="label" label={t('workflows.label')}>
              <Input />
            </Form.Item>
            <Form.Item name="icon" label={t('workflows.icon')}>
              <Input placeholder="Zap" />
            </Form.Item>
            <Form.Item name="priority" label={t('workflows.priority')}>
              <InputNumber />
            </Form.Item>
          </div>
          <Form.Item name="enabled" label={t('common.active')} valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item
            name="action"
            label={t('workflows.config')}
            rules={[{
              validator: async (_, value?: string) => {
                if (value?.trim() && !isJSONObject(value)) throw new Error(t('workflows.config.invalid'));
              },
            }]}
          >
            <Input.TextArea className="portal-code" rows={10} spellCheck={false} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default WorkflowManagement;
