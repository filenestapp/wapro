import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Tag, Space, Modal, Form, Input, Select, Typography, Pagination, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, EditOutlined, DeleteOutlined, ReloadOutlined } from '@ant-design/icons';
import { useIntl, FormattedMessage } from 'react-intl';

import apiService from '../services/api';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';

interface KnowledgeEntry {
  id: number;
  tenantId: number;
  title: string;
  question?: string;
  answer: string;
  category?: string;
  type?: string;
  tags: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

const { Paragraph } = Typography;

const KnowledgePage: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const intl = useIntl();
  const [loading, setLoading] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [entries, setEntries] = useState<KnowledgeEntry[]>([]);
  const [editingEntry, setEditingEntry] = useState<KnowledgeEntry | null>(null);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [form] = Form.useForm();
  const requestSeq = useRef(0);
  const previousFilterUserId = useRef<string | null | undefined>(filterUserId);

  const loadEntries = async () => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setLoading(true);
    try {
      const response = await apiService.getKnowledgeEntries(pagination.page, pagination.pageSize, undefined, filterUserId || undefined);
      if (seq !== requestSeq.current) return;
      const nextTotal = response.pagination?.total || 0;
      const totalPages = Math.max(1, Math.ceil(nextTotal / pagination.pageSize));
      if (pagination.page > totalPages) {
        setPagination(prev => ({ ...prev, page: totalPages, total: nextTotal }));
        return;
      }
      setEntries(response.data || []);
      setPagination(prev => ({
        ...prev,
        total: nextTotal,
      }));
    } catch (error: any) {
      console.error('Failed to fetch knowledge entries', error);
      message.error(intl.formatMessage({ id: 'knowledge.error.fetch' }));
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void loadEntries();
  }, [filterUserId, pagination.page, pagination.pageSize]);

  useEffect(() => {
    if (previousFilterUserId.current === filterUserId) {
      return;
    }
    previousFilterUserId.current = filterUserId;
    setEntries([]);
    if (pagination.page !== 1) {
      requestSeq.current += 1;
    }
    setPagination(prev => ({ ...prev, page: 1, total: 0 }));
  }, [filterUserId]);

  const openCreateModal = () => {
    setEditingEntry(null);
    form.resetFields();
    setModalVisible(true);
  };

  const openEditModal = (entry: KnowledgeEntry) => {
    setEditingEntry(entry);
    form.setFieldsValue({
      title: entry.title,
      answer: entry.answer,
      tags: entry.tags,
    });
    setModalVisible(true);
  };

  const handleDelete = (entry: KnowledgeEntry) => {
    Modal.confirm({
      title: intl.formatMessage({ id: 'knowledge.confirm.deleteTitle' }),
      content: intl.formatMessage({ id: 'knowledge.confirm.deleteMessage' }, { title: entry.title }),
      okText: intl.formatMessage({ id: 'action.delete' }),
      okType: 'danger',
      cancelText: intl.formatMessage({ id: 'action.cancel' }),
      onOk: async () => {
        try {
          await apiService.deleteKnowledgeEntry(entry.id.toString());
          message.success(intl.formatMessage({ id: 'knowledge.success.deleted' }));
          void loadEntries();
        } catch (error: any) {
          console.error('Failed to delete knowledge entry', error);
          message.error(intl.formatMessage({ id: 'knowledge.error.delete' }));
        }
      },
    });
  };

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);

      if (editingEntry) {
        await apiService.updateKnowledgeEntry(editingEntry.id.toString(), {
          title: values.title,
          answer: values.answer,
          tags: values.tags,
        });
        message.success(intl.formatMessage({ id: 'knowledge.success.updated' }));
      } else {
        await apiService.createKnowledgeEntry({
          title: values.title,
          answer: values.answer,
          tags: values.tags,
        });
        message.success(intl.formatMessage({ id: 'knowledge.success.created' }));
      }

      setModalVisible(false);
      form.resetFields();
      setEditingEntry(null);
      void loadEntries();
    } catch (error: any) {
      if (!error?.errorFields) {
        console.error('Failed to submit knowledge entry', error);
        message.error(intl.formatMessage({ id: 'knowledge.error.submit' }));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const columns: ColumnsType<KnowledgeEntry> = useMemo(() => [
    {
      title: intl.formatMessage({ id: 'knowledge.column.title' }),
      dataIndex: 'title',
      key: 'title',
      render: (value: string) => <strong>{value}</strong>,
    },
    {
      title: intl.formatMessage({ id: 'knowledge.column.tags' }),
      dataIndex: 'tags',
      key: 'tags',
      render: (tags: string[] = []) => (
        <Space size={[4, 8]} wrap>
          {tags.length === 0 ? <Tag>{intl.formatMessage({ id: 'knowledge.tag.none' })}</Tag> : tags.map(tag => <Tag key={tag}>{tag}</Tag>)}
        </Space>
      ),
    },
    {
      title: intl.formatMessage({ id: 'knowledge.column.updatedAt' }),
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      render: (value: string) => intl.formatDate(value, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
    },
    {
      title: intl.formatMessage({ id: 'knowledge.column.actions' }),
      key: 'actions',
      render: (_, record) => (
        <Space>
          <Button icon={<EditOutlined />} onClick={() => openEditModal(record)}>
            <FormattedMessage id="action.edit" />
          </Button>
          <Button danger icon={<DeleteOutlined />} onClick={() => handleDelete(record)}>
            <FormattedMessage id="action.delete" />
          </Button>
        </Space>
      ),
    },
  ], [intl]);

  const filterControls = (
    <span style={{ color: 'var(--portal-muted)' }}>
      Tenant knowledge entries used by automation and support.
    </span>
  );

  const toolbarActions = (
    <>
      <Button icon={<ReloadOutlined />} onClick={() => void loadEntries()} loading={loading}>
        Refresh
      </Button>
      <Button type="primary" icon={<PlusOutlined />} onClick={openCreateModal}>
        <FormattedMessage id="knowledge.action.add" />
      </Button>
    </>
  );

  const renderMobileCard = (entry: KnowledgeEntry) => (
    <>
      <strong>{entry.title}</strong>
      <div>Question: {entry.question || entry.title}</div>
      <Paragraph ellipsis={{ rows: 3, expandable: true, symbol: 'more' }}>
        {entry.answer}
      </Paragraph>
      <div>Category: {entry.category || entry.tags?.[0] || 'Uncategorized'}</div>
      <div>Type: {entry.type || 'Knowledge'}</div>
      <div>
        Updated:{' '}
        {intl.formatDate(entry.updatedAt, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
      </div>
      <StatusBadge label={entry.isActive ? 'Active' : 'Inactive'} tone={entry.isActive ? 'success' : 'danger'} />
      <Space>
        <Button icon={<EditOutlined />} onClick={() => openEditModal(entry)}>
          <FormattedMessage id="action.edit" />
        </Button>
        <Button danger icon={<DeleteOutlined />} onClick={() => handleDelete(entry)}>
          <FormattedMessage id="action.delete" />
        </Button>
      </Space>
    </>
  );

  const rangeStart = entries.length ? (pagination.page - 1) * pagination.pageSize + 1 : 0;
  const rangeEnd = Math.min(pagination.page * pagination.pageSize, pagination.total);

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="Workspace"
        title="Knowledge"
        description="Maintain tenant knowledge entries used by automation and support."
        scopeLabel="Tenant scoped"
      />
      <FilterToolbar controls={filterControls} actions={toolbarActions} />
      <DataTableFrame
        rowKey="id"
        loading={loading}
        dataSource={entries}
        columns={columns}
        pagination={false}
        mobileCard={renderMobileCard}
        expandable={{
          expandedRowRender: (record) => (
            <div>
              <Paragraph strong>{intl.formatMessage({ id: 'knowledge.detail.answer' })}</Paragraph>
              <Paragraph>{record.answer}</Paragraph>
            </div>
          ),
        }}
      />
      <div className="portal-pagination-footer">
        <span>
          Showing {rangeStart}-{rangeEnd} of {pagination.total} knowledge entries
        </span>
        <Pagination
          current={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          showSizeChanger
          responsive
          onChange={(page, pageSize) => setPagination(prev => ({
            ...prev,
            page,
            pageSize: pageSize || prev.pageSize,
          }))}
        />
      </div>

      <Modal
        title={editingEntry ? intl.formatMessage({ id: 'knowledge.modal.edit' }) : intl.formatMessage({ id: 'knowledge.modal.create' })}
        open={modalVisible}
        onOk={handleSubmit}
        confirmLoading={submitting}
        okText={editingEntry ? intl.formatMessage({ id: 'action.save' }) : intl.formatMessage({ id: 'action.create' })}
        onCancel={() => {
          setModalVisible(false);
          form.resetFields();
          setEditingEntry(null);
        }}
        cancelText={intl.formatMessage({ id: 'action.cancel' })}
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item
            name="title"
            label={intl.formatMessage({ id: 'knowledge.form.title' })}
            rules={[{ required: true, message: intl.formatMessage({ id: 'knowledge.validation.title' }) }]}
          >
            <Input placeholder={intl.formatMessage({ id: 'knowledge.placeholder.title' })} />
          </Form.Item>

          <Form.Item
            name="answer"
            label={intl.formatMessage({ id: 'knowledge.form.answer' })}
            rules={[{ required: true, message: intl.formatMessage({ id: 'knowledge.validation.answer' }) }]}
          >
            <Input.TextArea rows={4} placeholder={intl.formatMessage({ id: 'knowledge.placeholder.answer' })} />
          </Form.Item>

          <Form.Item
            name="tags"
            label={intl.formatMessage({ id: 'knowledge.form.tags' })}
          >
            <Select mode="tags" placeholder={intl.formatMessage({ id: 'knowledge.placeholder.tags' })} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default KnowledgePage;
