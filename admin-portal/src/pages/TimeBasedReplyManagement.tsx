import React from 'react';
import { useIntl } from 'react-intl';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useT } from '../i18n/useT';
import RecordList, { type SyncedRecord } from '../components/portal/RecordList';
import StatusBadge from '../components/portal/StatusBadge';
import { useRecordList } from '../components/portal/useRecordList';

interface TimeBasedReply extends SyncedRecord {
  id: number;
  replyId: string;
  name: string;
  startTime: string;
  endTime: string;
  message: string;
  /** 0 is Sunday. */
  daysOfWeek: number[] | null;
  enabled: boolean;
}

const nameOf = (record: TimeBasedReply) => record.name || record.replyId;
const timeOf = (record: TimeBasedReply) => `${record.startTime?.slice(0, 5) || '-'} – ${record.endTime?.slice(0, 5) || '-'}`;

const TimeBasedReplyManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const t = useT();
  const intl = useIntl();
  const { hasPermission } = useAuth();
  const list = useRecordList<TimeBasedReply>(
    ({ page, pageSize, search, tenantId }) => (
      apiService.getTimeBasedReplies(page, pageSize, search, tenantId, filterUserId || undefined)
    ),
    filterUserId || '',
  );

  const daysOf = (record: TimeBasedReply) => {
    // Monday first.
    const days = [1, 2, 3, 4, 5, 6, 0].filter(day => record.daysOfWeek?.includes(day));
    if (days.length === 0) return '-';
    if (days.length === 7) return t('replies.everyDay');
    if (days.join() === '1,2,3,4,5') return t('replies.weekdays');
    // 4 January 2026 is a Sunday.
    return intl.formatList(
      days.map(day => intl.formatDate(new Date(2026, 0, 4 + day), { weekday: 'short' })),
      { type: 'conjunction' },
    );
  };

  return (
    <RecordList
      list={list}
      rowKey="id"
      title={t('nav.user-timeBasedReplies')}
      description={t('replies.help')}
      searchLabel={t('replies.search')}
      nameOf={nameOf}
      nameTitle={t('common.name')}
      meta={(record) => record.message}
      status={(record) => (
        <StatusBadge label={t(record.enabled ? 'common.active' : 'common.inactive')} tone={record.enabled ? 'success' : 'default'} />
      )}
      columns={[
        { title: t('replies.time'), key: 'time', render: (_, record) => <span className="portal-tabular-nums">{timeOf(record)}</span> },
        { title: t('replies.days'), key: 'days', render: (_, record) => daysOf(record) },
      ]}
      card={(record) => <span className="portal-record__meta">{timeOf(record)} · {daysOf(record)}</span>}
      details={(record) => [
        { key: 'time', label: t('replies.time'), children: timeOf(record) },
        { key: 'days', label: t('replies.days'), children: daysOf(record) },
        { key: 'message', label: t('replies.message'), children: <span className="portal-pre">{record.message || '-'}</span> },
      ]}
      onDelete={hasPermission('time_based_replies:delete')
        ? (record) => apiService.deleteTimeBasedReply(String(record.id))
        : undefined}
    />
  );
};

export default TimeBasedReplyManagement;
