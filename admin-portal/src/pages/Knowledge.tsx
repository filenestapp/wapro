import React, { useCallback, useState } from 'react';
import { App, Button, Form, Input, Modal, Select, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import { useErrorText } from '../i18n/errorText';
import RecordList, { type SyncedRecord } from '../components/portal/RecordList';
import PagedSelect from '../components/portal/PagedSelect';
import { loadUserOptions } from '../components/UserSubPageLayout';
import { useRecordList } from '../components/portal/useRecordList';

interface KnowledgeEntry extends SyncedRecord {
  id: number;
  title: string;
  answer: string;
  tags: string[] | null;
}

interface KnowledgeFormValues {
  userId?: string;
  title: string;
  answer: string;
  tags?: string[];
}

const nameOf = (record: KnowledgeEntry) => record.title || `#${record.id}`;

const KnowledgePage: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const t = useT();
  const errorText = useErrorText();
  const format = useFormat();
  const { message } = App.useApp();
  const { hasPermission } = useAuth();
  const [form] = Form.useForm<KnowledgeFormValues>();
  // null: closed, 'new': create, otherwise the entry being edited.
  const [editing, setEditing] = useState<KnowledgeEntry | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const list = useRecordList<KnowledgeEntry>(
    ({ page, pageSize, tenantId }) => apiService.getKnowledgeEntries(page, pageSize, tenantId, filterUserId || undefined),
    filterUserId || '',
  );

  const { tenantId } = list;
  const loadUsers = useCallback((page: number) => loadUserOptions(page, tenantId || undefined), [tenantId]);

  const openEditor = (entry: KnowledgeEntry | 'new') => {
    form.resetFields();
    if (entry !== 'new') form.setFieldsValue({ title: entry.title, answer: entry.answer, tags: entry.tags || [] });
    setEditing(entry);
  };

  const handleSave = async ({ userId, title, answer, tags = [] }: KnowledgeFormValues) => {
    if (!editing || saving) return;
    setSaving(true);
    try {
      if (editing === 'new') {
        await apiService.createKnowledgeEntry({ userId: Number(filterUserId || userId), title, answer, tags });
      } else {
        await apiService.updateKnowledgeEntry(String(editing.id), { title, answer, tags });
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

  const renderTags = (record: KnowledgeEntry) => (record.tags?.length ? record.tags.map(tag => <Tag key={tag}>{tag}</Tag>) : '-');

  return (
    <>
      <RecordList
        list={list}
        rowKey="id"
        title={t('nav.user-knowledge')}
        description={t('knowledge.help')}
        pageActions={hasPermission('knowledge:create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor('new')}>{t('knowledge.create')}</Button>
        )}
        nameOf={nameOf}
        nameTitle={t('knowledge.question')}
        columns={[
          { title: t('knowledge.answer'), key: 'answer', render: (_, record) => <span className="portal-clamp">{record.answer || '-'}</span> },
          { title: t('nav.user-customTags'), key: 'tags', render: (_, record) => renderTags(record) },
          { title: t('common.updatedAt'), key: 'updatedAt', render: (_, record) => format.date(record.updatedAt) },
        ]}
        card={(record) => <span className="portal-clamp-lines">{record.answer}</span>}
        details={(record) => [
          { key: 'answer', label: t('knowledge.answer'), children: <span className="portal-pre">{record.answer || '-'}</span> },
          { key: 'tags', label: t('nav.user-customTags'), children: <span>{renderTags(record)}</span> },
        ]}
        onEdit={hasPermission('knowledge:update') ? openEditor : undefined}
        onDelete={hasPermission('knowledge:delete') ? (record) => apiService.deleteKnowledgeEntry(String(record.id)) : undefined}
      />
      <Modal
        title={t(editing === 'new' ? 'knowledge.create' : 'knowledge.edit')}
        open={editing !== null}
        onCancel={() => setEditing(null)}
        onOk={() => form.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={handleSave}>
          {editing === 'new' && !filterUserId && (
            <Form.Item
              name="userId"
              label={t('common.whatsappUser')}
              extra={t('knowledge.user.help')}
              rules={[{ required: true, message: t('common.required') }]}
            >
              <PagedSelect loadPage={loadUsers} placeholder={t('userFilter.choose')} />
            </Form.Item>
          )}
          <Form.Item name="title" label={t('knowledge.question')} rules={[{ required: true, whitespace: true, message: t('common.required') }]}>
            <Input />
          </Form.Item>
          <Form.Item name="answer" label={t('knowledge.answer')} rules={[{ required: true, whitespace: true, message: t('common.required') }]}>
            <Input.TextArea rows={5} />
          </Form.Item>
          <Form.Item name="tags" label={t('nav.user-customTags')} extra={t('knowledge.tags.help')}>
            <Select mode="tags" open={false} suffixIcon={null} tokenSeparators={[',', '，']} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};

export default KnowledgePage;
