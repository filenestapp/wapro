import React, { useState } from 'react';
import { DatePicker, Tag } from 'antd';
import type { Dayjs } from 'dayjs';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import RecordList, { type SyncedRecord } from '../components/portal/RecordList';
import StatusBadge from '../components/portal/StatusBadge';
import { useRecordList } from '../components/portal/useRecordList';

interface CallLogContact {
  externalId: string;
  displayName?: string;
  phone?: string;
}

interface CallLog extends SyncedRecord {
  callId: string;
  remote: string;
  from: string;
  to: string;
  fromMe: boolean;
  timestamp: string;
  callOutcome: string;
  isVideoCall: boolean;
  isCallLink: boolean;
  callDuration: number;
  remoteContact?: CallLogContact;
  fromContact?: CallLogContact;
}

// The outcomes that the extension names, in lower case.
const OUTCOME_TONES: Record<string, React.ComponentProps<typeof StatusBadge>['tone']> = {
  completed: 'success',
  acceptedelsewhere: 'success',
  missed: 'danger',
  rejected: 'warning',
};

// For an incoming call, remoteContact is the user of the workspace, never the caller.
const contactOf = (record: CallLog) => (record.fromMe ? record.remoteContact : record.fromContact);
const addressOf = (record: CallLog) => record.remote || (record.fromMe ? record.to : record.from);
const numberOf = (address: string) => address.replace(/@(c\.us|s\.whatsapp\.net)$/, '');
const phoneOf = (record: CallLog) => contactOf(record)?.phone || numberOf(addressOf(record) || '');
const nameOf = (record: CallLog) => contactOf(record)?.displayName || phoneOf(record) || record.callId;

const formatDuration = (seconds: number) => (
  seconds > 0 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '-'
);

const CallLogManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const t = useT();
  const format = useFormat();
  const { hasPermission } = useAuth();
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const startTimestamp = range?.[0]?.startOf('day').unix();
  const endTimestamp = range?.[1]?.endOf('day').unix();
  const list = useRecordList<CallLog>(
    ({ page, pageSize, search, tenantId }) => (
      apiService.getCallLogs(page, pageSize, { search, tenantId, userId: filterUserId || undefined, startTimestamp, endTimestamp })
    ),
    `${startTimestamp ?? ''}|${endTimestamp ?? ''}|${filterUserId ?? ''}`,
  );

  const renderOutcome = (record: CallLog) => {
    const outcome = (record.callOutcome || '').toLowerCase();
    return outcome in OUTCOME_TONES
      ? <StatusBadge label={t(`calls.outcome.${outcome}`)} tone={OUTCOME_TONES[outcome]} />
      : <StatusBadge label={record.callOutcome || t('calls.outcome.unknown')} />;
  };

  const renderDirection = (record: CallLog) => (
    <span>
      {t(record.fromMe ? 'calls.outgoing' : 'calls.incoming')}
      {record.isVideoCall && ` · ${t('calls.video')}`}
    </span>
  );

  return (
    <RecordList
      list={list}
      rowKey={(record) => `${record.userId}:${record.callId}`}
      title={t('nav.call-logs')}
      description={t('calls.help')}
      searchLabel={t('calls.search')}
      filters={(
        <DatePicker.RangePicker
          aria-label={t('calls.range')}
          allowEmpty={[true, true]}
          value={range}
          onChange={(value) => setRange(value)}
        />
      )}
      nameOf={nameOf}
      nameTitle={t('contacts.contact')}
      meta={(record) => contactOf(record)?.displayName && phoneOf(record)}
      status={renderOutcome}
      columns={[
        { title: t('calls.direction'), key: 'direction', render: (_, record) => renderDirection(record) },
        { title: t('calls.duration'), key: 'duration', align: 'right', render: (_, record) => formatDuration(record.callDuration) },
        { title: t('calls.time'), key: 'time', render: (_, record) => format.dateTime(record.timestamp) },
      ]}
      card={(record) => (
        <span className="portal-record__meta">
          {renderDirection(record)} · {formatDuration(record.callDuration)} · {format.dateTime(record.timestamp)}
        </span>
      )}
      details={(record) => [
        { key: 'phone', label: t('common.phone'), children: phoneOf(record) || '-' },
        { key: 'direction', label: t('calls.direction'), children: renderDirection(record) },
        { key: 'duration', label: t('calls.duration'), children: formatDuration(record.callDuration) },
        { key: 'time', label: t('calls.time'), children: format.dateTime(record.timestamp) },
        ...(record.isCallLink ? [{ key: 'link', label: t('calls.type'), children: <Tag>{t('calls.link')}</Tag> }] : []),
        { key: 'from', label: t('calls.from'), children: <span className="portal-code">{record.from || '-'}</span> },
        { key: 'to', label: t('calls.to'), children: <span className="portal-code">{record.to || '-'}</span> },
        { key: 'callId', label: t('calls.id'), children: <span className="portal-code">{record.callId}</span> },
      ]}
      onDelete={hasPermission('call_logs:delete') ? (record) => apiService.deleteCallLog(record.callId, record.tenantId, record.userId) : undefined}
    />
  );
};

export default CallLogManagement;
