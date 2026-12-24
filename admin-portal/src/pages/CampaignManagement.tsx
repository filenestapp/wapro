import React, { useState } from 'react';
import { Progress, Select } from 'antd';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useServerText } from '../i18n/errorText';
import { useFormat, useT } from '../i18n/useT';
import RecordList, { type SyncedRecord } from '../components/portal/RecordList';
import StatusBadge from '../components/portal/StatusBadge';
import { useRecordList } from '../components/portal/useRecordList';
import { campaignReason } from './campaignReason';

interface Campaign extends SyncedRecord {
  id: number;
  campaignId: string;
  name: string;
  contactIds: string[] | null;
  status: string;
  scheduledAt: string | null;
  completedAt: string | null;
  successCount: number;
  failedCount: number;
  messageContent: string;
  failureReason: string;
}

type Tone = React.ComponentProps<typeof StatusBadge>['tone'];

// The states that the extension writes.
const STATUS_TONES: Record<string, Tone> = {
  draft: 'default',
  scheduled: 'info',
  running: 'info',
  paused: 'warning',
  completed: 'success',
  failed: 'danger',
  cancelled: 'default',
};

const nameOf = (record: Campaign) => record.name || record.campaignId;

const CampaignManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const t = useT();
  const serverText = useServerText();
  const format = useFormat();
  const { hasPermission } = useAuth();
  const [status, setStatus] = useState<string | null>(null);
  const list = useRecordList<Campaign>(
    ({ page, pageSize, search, tenantId }) => (
      apiService.getCampaigns(page, pageSize, search, tenantId, status || undefined, filterUserId || undefined)
    ),
    `${status ?? ''}|${filterUserId ?? ''}`,
  );

  const failureText = (reason: string) => {
    const known = campaignReason(reason);
    return known ? t(known.id, known.values) : serverText(reason);
  };
  const statusLabel = (value: string) => (value in STATUS_TONES ? t(`campaigns.status.${value}`) : value || '-');

  const renderProgress = (record: Campaign) => {
    const done = record.successCount + record.failedCount;
    const total = Math.max(record.contactIds?.length || 0, done);
    const percent = (count: number) => (total ? Math.round((count / total) * 100) : 0);
    return (
      <span className="portal-progress">
        <Progress
          percent={percent(done)}
          success={{ percent: percent(record.successCount) }}
          strokeColor="var(--portal-danger)"
          size="small"
          showInfo={false}
        />
        <span className="portal-record__meta">
          {t('campaigns.progress', { sent: format.number(record.successCount), total: format.number(total) })}
          {record.failedCount > 0 && ` · ${t('campaigns.failed', { count: format.number(record.failedCount) })}`}
        </span>
      </span>
    );
  };

  return (
    <RecordList
      list={list}
      rowKey="id"
      title={t('nav.user-campaigns')}
      description={t('campaigns.help')}
      searchLabel={t('campaigns.search')}
      filters={(
        <Select<string>
          className="portal-filter-toolbar__select"
          aria-label={t('common.status')}
          placeholder={t('common.allStatuses')}
          value={status ?? undefined}
          onChange={(value) => setStatus(value ?? null)}
          options={Object.keys(STATUS_TONES).map(value => ({ value, label: statusLabel(value) }))}
          allowClear
        />
      )}
      nameOf={nameOf}
      nameTitle={t('common.name')}
      meta={(record) => record.messageContent}
      status={(record) => <StatusBadge label={statusLabel(record.status)} tone={STATUS_TONES[record.status] ?? 'default'} />}
      columns={[
        { title: t('campaigns.sending'), key: 'progress', width: 200, render: (_, record) => renderProgress(record) },
        { title: t('campaigns.scheduledAt'), key: 'scheduledAt', render: (_, record) => format.dateTime(record.scheduledAt) },
      ]}
      card={renderProgress}
      details={(record) => [
        { key: 'progress', label: t('campaigns.sending'), children: renderProgress(record) },
        ...(record.failureReason
          ? [{ key: 'reason', label: t('campaigns.failureReason'), children: failureText(record.failureReason) }]
          : []),
        { key: 'content', label: t('common.content'), children: <span className="portal-pre">{record.messageContent || '-'}</span> },
        { key: 'scheduled', label: t('campaigns.scheduledAt'), children: format.dateTime(record.scheduledAt) },
        { key: 'completed', label: t('campaigns.completedAt'), children: format.dateTime(record.completedAt) },
        {
          key: 'contacts',
          label: t('nav.user-contacts'),
          children: <span className="portal-code portal-pre portal-details__list">{record.contactIds?.join('\n') || '-'}</span>,
        },
        { key: 'campaignId', label: t('campaigns.id'), children: <span className="portal-code">{record.campaignId}</span> },
      ]}
      onDelete={hasPermission('campaigns:delete') ? (record) => apiService.deleteCampaign(String(record.id)) : undefined}
    />
  );
};

export default CampaignManagement;
