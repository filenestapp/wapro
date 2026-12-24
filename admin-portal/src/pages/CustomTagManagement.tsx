import React from 'react';
import { Tag } from 'antd';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import RecordList, { type SyncedRecord } from '../components/portal/RecordList';
import { useRecordList } from '../components/portal/useRecordList';

interface CustomTag extends SyncedRecord {
  id: number;
  tagId: string;
  name: string;
  color: string;
}

const nameOf = (record: CustomTag) => record.name || record.tagId;

const CustomTagManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const t = useT();
  const format = useFormat();
  const { hasPermission } = useAuth();
  const list = useRecordList<CustomTag>(
    ({ page, pageSize, search, tenantId }) => apiService.getCustomTags(page, pageSize, search, tenantId, filterUserId || undefined),
    filterUserId || '',
  );

  const renderColor = (record: CustomTag) => (record.color ? <Tag color={record.color}>{record.color}</Tag> : '-');

  return (
    <RecordList
      list={list}
      rowKey="id"
      title={t('nav.user-customTags')}
      description={t('tags.help')}
      searchLabel={t('tags.search')}
      nameOf={nameOf}
      nameTitle={t('common.name')}
      columns={[
        { title: t('tags.color'), key: 'color', render: (_, record) => renderColor(record) },
        { title: t('common.createdAt'), key: 'createdAt', render: (_, record) => format.date(record.createdAt) },
      ]}
      card={(record) => <span>{renderColor(record)}</span>}
      details={(record) => [
        { key: 'color', label: t('tags.color'), children: <span>{renderColor(record)}</span> },
        { key: 'tagId', label: t('tags.id'), children: <span className="portal-code">{record.tagId}</span> },
      ]}
      onDelete={hasPermission('custom_tags:delete') ? (record) => apiService.deleteCustomTag(String(record.id)) : undefined}
    />
  );
};

export default CustomTagManagement;
