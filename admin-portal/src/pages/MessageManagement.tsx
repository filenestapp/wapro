import React from 'react';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import RecordList, { type SyncedRecord } from '../components/portal/RecordList';
import StatusBadge from '../components/portal/StatusBadge';
import { useRecordList } from '../components/portal/useRecordList';
import { getTextPreview } from '../utils/messageBody';

interface MessageTemplate extends SyncedRecord {
  id: number;
  messageId: string;
  template: string;
  subject: string;
  content: string;
  isActive: boolean;
}

const textOf = (record: MessageTemplate) => record.content || record.template;
const nameOf = (record: MessageTemplate) => record.subject || getTextPreview(textOf(record), 40) || record.messageId;

const MessageManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const t = useT();
  const format = useFormat();
  const { hasPermission } = useAuth();
  const list = useRecordList<MessageTemplate>(
    ({ page, pageSize, search, tenantId }) => apiService.getMessages(page, pageSize, search, tenantId, filterUserId || undefined),
    filterUserId || '',
  );

  return (
    <RecordList
      list={list}
      rowKey="id"
      title={t('nav.user-messages')}
      description={t('messages.help')}
      searchLabel={t('messages.search')}
      nameOf={nameOf}
      nameTitle={t('common.name')}
      status={(record) => (
        <StatusBadge label={t(record.isActive ? 'common.active' : 'common.inactive')} tone={record.isActive ? 'success' : 'default'} />
      )}
      columns={[
        { title: t('common.content'), key: 'content', render: (_, record) => <span className="portal-clamp">{textOf(record) || '-'}</span> },
        { title: t('common.updatedAt'), key: 'updatedAt', render: (_, record) => format.date(record.updatedAt) },
      ]}
      card={(record) => <span className="portal-clamp-lines">{textOf(record) || '-'}</span>}
      details={(record) => [
        { key: 'content', label: t('common.content'), children: <span className="portal-pre">{textOf(record) || '-'}</span> },
        { key: 'messageId', label: t('messages.id'), children: <span className="portal-code">{record.messageId}</span> },
      ]}
      onDelete={hasPermission('messages:delete') ? (record) => apiService.deleteMessage(String(record.id)) : undefined}
    />
  );
};

export default MessageManagement;
