import React, { useEffect, useState } from 'react';
import {
  Button,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import DataTableFrame from '../components/portal/DataTableFrame';
import FilterToolbar from '../components/portal/FilterToolbar';
import EmptyState from '../components/portal/EmptyState';
import PageHeader from '../components/portal/PageHeader';
import StatusBadge from '../components/portal/StatusBadge';

const { TextArea } = Input;

interface UserWorkflow {
  id: string;
  tenantId: number;
  userId: number;
  name: string;
  action: string;
  checked: number;
  icon?: string;
  label?: string;
  description?: string;
  isDefault?: boolean;
  priority?: number;
  version?: number;
  dataUpdatedAt?: string;
  source?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface WorkflowManagementProps {
  filterUserId?: string | null;
}

const formatJSON = (value: string) => {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return value;
  }
};

const WorkflowManagement: React.FC<WorkflowManagementProps> = ({ filterUserId }) => {
  const { hasPermission } = useAuth();
  const [form] = Form.useForm();
  const [workflows, setWorkflows] = useState<UserWorkflow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingWorkflow, setEditingWorkflow] = useState<UserWorkflow | null>(null);

  const canCreate = hasPermission('cloud_actions:create');
  const canUpdate = hasPermission('cloud_actions:update');
  const canDelete = hasPermission('cloud_actions:delete');

  const loadWorkflows = async () => {
    if (!filterUserId) {
      setWorkflows([]);
      return;
    }

    setLoading(true);
    try {
      const data = await apiService.getUserWorkflows(filterUserId);
      setWorkflows(data || []);
    } catch (error: any) {
      message.error(error.message || 'Failed to load workflows');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkflows();
  }, [filterUserId]);

  const openCreateModal = () => {
    setEditingWorkflow(null);
    form.resetFields();
    form.setFieldsValue({
      checked: 1,
      priority: 0,
      action: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (workflow: UserWorkflow) => {
    setEditingWorkflow(workflow);
    form.setFieldsValue({
      id: workflow.id,
      name: workflow.name,
      label: workflow.label,
      icon: workflow.icon,
      description: workflow.description,
      checked: workflow.checked,
      priority: workflow.priority || 0,
      action: formatJSON(workflow.action),
    });
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!filterUserId) {
      message.warning('Please select a WhatsApp user first');
      return;
    }

    try {
      const values = await form.validateFields();
      const payload = {
        id: values.id,
        name: values.name,
        label: values.label || '',
        icon: values.icon || '',
        description: values.description || '',
        checked: values.checked ?? 0,
        priority: values.priority ?? 0,
        action: values.action || '',
        version: editingWorkflow?.version,
      };

      setSaving(true);
      if (editingWorkflow) {
        await apiService.updateUserWorkflow(filterUserId, editingWorkflow.id, payload);
        message.success('Workflow updated');
      } else {
        await apiService.createUserWorkflow(filterUserId, payload);
        message.success('Workflow created');
      }
      setModalOpen(false);
      await loadWorkflows();
    } catch (error: any) {
      message.error(error.message || 'Failed to save workflow');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (workflow: UserWorkflow) => {
    if (!filterUserId) return;
    try {
      await apiService.deleteUserWorkflow(filterUserId, workflow.id);
      message.success('Workflow deleted');
      await loadWorkflows();
    } catch (error: any) {
      message.error(error.message || 'Failed to delete workflow');
    }
  };

  const columns: ColumnsType<UserWorkflow> = [
    {
      title: 'Workflow',
      key: 'workflow',
      render: (_, record) => (
        <Space direction="vertical" size={2}>
          <Typography.Text strong>{record.label || record.name}</Typography.Text>
          <Typography.Text type="secondary" copyable={{ text: record.id }}>
            {record.id}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: 'Status',
      key: 'status',
      width: 130,
      render: (_, record) => (
        <StatusBadge label={record.checked ? 'Enabled' : 'Disabled'} tone={record.checked ? 'success' : 'default'} />
      ),
    },
    {
      title: 'Source',
      dataIndex: 'source',
      key: 'source',
      width: 120,
      render: (source) => <Tag>{source || 'extension'}</Tag>,
    },
    {
      title: 'Priority',
      dataIndex: 'priority',
      key: 'priority',
      width: 100,
      sorter: (a, b) => (a.priority || 0) - (b.priority || 0),
    },
    {
      title: 'Updated',
      dataIndex: 'dataUpdatedAt',
      key: 'dataUpdatedAt',
      width: 190,
      render: (value) => value ? new Date(value).toLocaleString() : '-',
    },
    {
      title: 'Actions',
      key: 'actions',
      fixed: 'right',
      width: 140,
      render: (_, record) => (
        <Space>
          <Button
            type="text"
            icon={<EditOutlined />}
            disabled={!canUpdate}
            onClick={() => openEditModal(record)}
          />
          <Popconfirm
            title="Delete workflow?"
            description="This will mark the user workflow as deleted."
            okText="Delete"
            okButtonProps={{ danger: true }}
            onConfirm={() => handleDelete(record)}
          >
            <Button type="text" danger icon={<DeleteOutlined />} disabled={!canDelete} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  if (!filterUserId) {
    return (
      <>
        <PageHeader title="Workflows" />
        <FilterToolbar />
        <EmptyState
          title="No WhatsApp user selected"
          description="Choose a WhatsApp user above to manage that user's workflows."
        />
      </>
    );
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <PageHeader
        eyebrow="WhatsApp Data"
        title="Workflows"
        description="Manage cloud action workflows for the selected WhatsApp user."
        actions={(
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={loadWorkflows}>
              Refresh
            </Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate} onClick={openCreateModal}>
              Add Workflow
            </Button>
          </Space>
        )}
      />
      <FilterToolbar />

      <Descriptions size="small" column={3} bordered>
        <Descriptions.Item label="User ID">{filterUserId}</Descriptions.Item>
        <Descriptions.Item label="Workflows">{workflows.length}</Descriptions.Item>
        <Descriptions.Item label="Enabled">{workflows.filter(item => item.checked).length}</Descriptions.Item>
      </Descriptions>

      <DataTableFrame
        columns={columns}
        dataSource={workflows}
        loading={loading}
        rowKey="id"
        pagination={false}
      />

      <Modal
        title={editingWorkflow ? 'Edit Workflow' : 'Create Workflow'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        width={860}
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="Workflow ID"
            name="id"
            rules={[{ required: true, message: 'Workflow ID is required' }]}
          >
            <Input disabled={Boolean(editingWorkflow)} placeholder="lead-followup-flow" />
          </Form.Item>
          <Form.Item
            label="Name"
            name="name"
            rules={[{ required: true, message: 'Name is required' }]}
          >
            <Input placeholder="Lead Follow-up Flow" />
          </Form.Item>
          <Space.Compact style={{ width: '100%' }}>
            <Form.Item label="Label" name="label" style={{ width: '40%' }}>
              <Input placeholder="Display label" />
            </Form.Item>
            <Form.Item label="Icon" name="icon" style={{ width: '30%' }}>
              <Input placeholder="Zap" />
            </Form.Item>
            <Form.Item label="Priority" name="priority" style={{ width: '30%' }}>
              <InputNumber style={{ width: '100%' }} />
            </Form.Item>
          </Space.Compact>
          <Form.Item label="Enabled" name="checked">
            <Select
              options={[
                { value: 1, label: 'Enabled' },
                { value: 0, label: 'Disabled' },
              ]}
            />
          </Form.Item>
          <Form.Item label="Description" name="description">
            <Input placeholder="What this workflow does" />
          </Form.Item>
          <Form.Item label="Action Configuration" name="action">
            <TextArea rows={12} placeholder="Workflow JSON or action payload" />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
};

export default WorkflowManagement;
