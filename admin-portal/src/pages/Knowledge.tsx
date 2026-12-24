import React, { useState } from 'react';
import { App, Button, Form, Input, Modal, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import RecordList, { type SyncedRecord } from '../components/portal/RecordList';
import TenantSelect from '../components/portal/TenantSelect';
import { useRecordList } from '../components/portal/useRecordList';

interface KnowledgeEntry extends SyncedRecord {
  id: number;
  title: string;
  answer: string;
  tags: string[] | null;
}

interface KnowledgeFormValues {
  tenantId?: string;
  title: string;
  answer: string;
}

const nameOf = (record: KnowledgeEntry) => record.title || `#${record.id}`;

const KnowledgePage: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const t = useT();
  const format = useFormat();
  const { message } = App.useApp();
  const { hasPermission, isSuperAdmin, tenantScopeId } = useAuth();
  const [form] = Form.useForm<KnowledgeFormValues>();
  // null: closed, 'new': create, otherwise the entry being edited.
  const [editing, setEditing] = useState<KnowledgeEntry | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const list = useRecordList<KnowledgeEntry>(
    ({ page, pageSize, tenantId }) => apiService.getKnowledgeEntries(page, pageSize, tenantId, filterUserId || undefined),
    filterUserId || '',
  );

  const openEditor = (entry: KnowledgeEntry | 'new') => {
    form.resetFields();
    if (entry !== 'new') form.setFieldsValue({ title: entry.title, answer: entry.answer });
    else if (list.tenantId) form.setFieldsValue({ tenantId: list.tenantId });
    setEditing(entry);
  };

  const handleSave = async ({ tenantId, title, answer }: KnowledgeFormValues) => {
    if (!editing || saving) return;
    setSaving(true);
    try {
      if (editing === 'new') {
        await apiService.createKnowledgeEntry({ tenantId: isSuperAdmin ? Number(tenantId) : tenantScopeId, title, answer });
      } else {
        await apiService.updateKnowledgeEntry(String(editing.id), { title, answer });
      }
      message.success(t('common.saved'));
      setEditing(null);
      list.reload();
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('common.saveFailed'));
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
          {editing === 'new' && isSuperAdmin && (
            <Form.Item name="tenantId" label={t('common.workspace')} rules={[{ required: true, message: t('common.required') }]}>
              <TenantSelect placeholder={t('common.chooseWorkspace')} />
            </Form.Item>
          )}
          <Form.Item name="title" label={t('knowledge.question')} rules={[{ required: true, whitespace: true, message: t('common.required') }]}>
            <Input />
          </Form.Item>
          <Form.Item name="answer" label={t('knowledge.answer')} rules={[{ required: true, whitespace: true, message: t('common.required') }]}>
            <Input.TextArea rows={5} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};

export default KnowledgePage;
