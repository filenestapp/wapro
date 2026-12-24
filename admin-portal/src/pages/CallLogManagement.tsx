import React, { useEffect, useState } from 'react';
import {
  Button,
  Descriptions,
  Input,
  Modal,
  Pagination,
  Select,
  Space,
  Tag,
  message,
} from 'antd';
import { DeleteOutlined, EyeOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import InspectorDrawer from '../components/portal/InspectorDrawer';

interface CallLogContact {
  externalId: string;
  displayName?: string;
  phone?: string;
}

interface CallLogRecord {
  callId: string;
  tenantId: number;
  userId: number;
  remote: string;
  from: string;
  to: string;
  fromMe: boolean;
  type: string;
  timestamp: string;
  callOutcome: string;
  isVideoCall: boolean;
  callDuration: number;
  callCreator: string;
  viewMode: string;
  messageRangeIndex: string;
  rowId: number;
  isMdHistoryMsg: boolean;
  isCallLink: boolean;
  star: boolean;
  ephemeralDuration: number;
  version: number;
  source: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  remoteContact?: CallLogContact;
  fromContact?: CallLogContact;
}

interface CallLogManagementProps {
  filterUserId?: string | null;
}

const toUnixSeconds = (value: string) => {
  if (!value) return undefined;
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return undefined;
  return Math.floor(timestamp / 1000);
};

const formatDuration = (seconds?: number) => {
  if (!seconds || seconds <= 0) return '-';
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}m ${remainder}s`;
};

const contactDisplayName = (contact?: CallLogContact) => (
  contact?.displayName || contact?.phone || contact?.externalId || '-'
);

const participantLabel = (contact: CallLogContact | undefined, fallback: string) => (
  contact?.displayName || contact?.phone || fallback || '-'
);

const selfParticipantLabel = (record: Pick<CallLogRecord, 'userId'>) => `WhatsApp User ${record.userId}`;

const primaryCallContact = (record: CallLogRecord) => (
  record.fromMe ? record.remoteContact : record.fromContact
);

const resolveCallLogDirection = (record: CallLogRecord) => {
  const isOutgoing = Boolean(record.fromMe);

  return {
    direction: isOutgoing ? 'outgoing' : 'incoming',
    fromContact: record.fromContact,
    receiverContact: record.remoteContact,
    fromFallback: record.from || (isOutgoing ? selfParticipantLabel(record) : record.remote),
    receiverFallback: record.to || (!isOutgoing ? selfParticipantLabel(record) : record.remote),
    fromIsSelf: isOutgoing,
    receiverIsSelf: !isOutgoing,
  };
};

const renderContactSummary = (contact: CallLogContact | undefined, fallback: string) => {
  if (!contact) {
    return (
      <Space direction="vertical" size={0}>
        <span>{fallback || '-'}</span>
        <span style={{ color: '#8c8c8c' }}>No synced contact</span>
      </Space>
    );
  }

  return (
    <Space direction="vertical" size={0}>
      <strong>{contactDisplayName(contact)}</strong>
      <span style={{ color: '#64748b' }}>{contact.phone || '-'}</span>
      <span style={{ color: '#94a3b8', fontSize: 12 }}>{contact.externalId || '-'}</span>
    </Space>
  );
};

const renderDirectionSummary = (record: CallLogRecord) => {
  const direction = resolveCallLogDirection(record);
  return (
    <Space direction="vertical" size={0}>
      <span>
        {participantLabel(direction.fromContact, direction.fromFallback)}
        {' -> '}
        {participantLabel(direction.receiverContact, direction.receiverFallback)}
      </span>
      <span style={{ color: '#64748b' }}>
        Remote: {record.remote || '-'}
      </span>
    </Space>
  );
};

const CallLogManagement: React.FC<CallLogManagementProps> = ({ filterUserId }) => {
  const { hasPermission } = useAuth();
  const [records, setRecords] = useState<CallLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [tenantFilter, setTenantFilter] = useState('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [total, setTotal] = useState(0);
  const [selectedRecord, setSelectedRecord] = useState<CallLogRecord | null>(null);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CallLogRecord | null>(null);
  const canDelete = hasPermission('call_logs:delete');

  const fetchCallLogs = async () => {
    try {
      setLoading(true);
      const participantMode = Boolean(fromFilter.trim() || toFilter.trim());
      const response = participantMode
        ? await apiService.getCallLogsByParticipants(page, limit, {
            from: fromFilter.trim() || undefined,
            to: toFilter.trim() || undefined,
            tenantId: tenantFilter.trim() || undefined,
            userId: filterUserId || undefined,
            startTimestamp: toUnixSeconds(startAt),
            endTimestamp: toUnixSeconds(endAt),
          })
        : await apiService.getCallLogs(page, limit, {
            search: searchTerm.trim() || undefined,
            tenantId: tenantFilter.trim() || undefined,
            userId: filterUserId || undefined,
            startTimestamp: toUnixSeconds(startAt),
            endTimestamp: toUnixSeconds(endAt),
          });

      setRecords(Array.isArray(response.data) ? response.data : []);
      setTotal(response.pagination?.total || 0);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to load call logs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCallLogs();
  }, [page, limit, searchTerm, tenantFilter, fromFilter, toFilter, startAt, endAt, filterUserId]);

  useEffect(() => {
    setPage(1);
  }, [filterUserId]);

  const handleSearch = () => {
    setPage(1);
    fetchCallLogs();
  };

  const handleRefresh = () => {
    fetchCallLogs();
  };

  const handleView = (record: CallLogRecord) => {
    setSelectedRecord(record);
    setViewModalVisible(true);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;

    try {
      await apiService.deleteCallLog(deleteTarget.callId, deleteTarget.tenantId);
      message.success('Call log deleted successfully');
      setDeleteTarget(null);
      fetchCallLogs();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to delete call log');
    }
  };

  const columns: ColumnsType<CallLogRecord> = [
    {
      title: 'Call ID',
      dataIndex: 'callId',
      key: 'callId',
      ellipsis: true,
      width: 220,
    },
    {
      title: 'Tenant / User',
      key: 'scope',
      width: 140,
      render: (_, record) => (
        <Space direction="vertical" size={0}>
          <span>Tenant {record.tenantId}</span>
          <span>User {record.userId}</span>
        </Space>
      ),
    },
    {
      title: 'Contact',
      key: 'contact',
      width: 260,
      render: (_, record) => renderContactSummary(primaryCallContact(record), record.remote),
    },
    {
      title: 'Direction',
      key: 'direction',
      width: 220,
      render: (_, record) => (
        <Space direction="vertical" size={0}>
          <Tag color={record.fromMe ? 'blue' : 'green'}>{record.fromMe ? 'Outgoing' : 'Incoming'}</Tag>
          {renderDirectionSummary(record)}
        </Space>
      ),
    },
    {
      title: 'Type',
      key: 'type',
      width: 140,
      render: (_, record) => (
        <Space direction="vertical" size={0}>
          <span>{record.type || '-'}</span>
          <span>{record.callOutcome || '-'}</span>
        </Space>
      ),
    },
    {
      title: 'Duration',
      key: 'callDuration',
      width: 110,
      render: (_, record) => formatDuration(record.callDuration),
    },
    {
      title: 'Timestamp',
      dataIndex: 'timestamp',
      key: 'timestamp',
      width: 170,
    },
    {
      title: 'Actions',
      key: 'actions',
      fixed: 'right',
      width: 110,
      render: (_, record) => (
        <Space>
          <Button type="text" icon={<EyeOutlined />} onClick={() => handleView(record)} />
          <Button type="text" danger icon={<DeleteOutlined />} disabled={!canDelete} onClick={() => setDeleteTarget(record)} />
        </Space>
      ),
    },
  ];

  const filterControls = (
    <Space wrap>
      <Input
        placeholder="Search call ID / remote / from / to"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        onPressEnter={handleSearch}
        suffix={<Button type="text" icon={<SearchOutlined />} onClick={handleSearch} />}
        style={{ width: 280 }}
      />
      <Input
        placeholder="Tenant ID"
        value={tenantFilter}
        onChange={(e) => setTenantFilter(e.target.value)}
        style={{ width: 130 }}
      />
      <Input
        placeholder="From participant"
        value={fromFilter}
        onChange={(e) => setFromFilter(e.target.value)}
        style={{ width: 180 }}
      />
      <Input
        placeholder="To participant"
        value={toFilter}
        onChange={(e) => setToFilter(e.target.value)}
        style={{ width: 180 }}
      />
      <Input
        type="datetime-local"
        value={startAt}
        onChange={(e) => setStartAt(e.target.value)}
        style={{ width: 190 }}
      />
      <Input
        type="datetime-local"
        value={endAt}
        onChange={(e) => setEndAt(e.target.value)}
        style={{ width: 190 }}
      />
      <Select
        value={limit}
        onChange={(value) => setLimit(value)}
        style={{ width: 140 }}
        options={[
          { value: 10, label: '10 per page' },
          { value: 25, label: '25 per page' },
          { value: 50, label: '50 per page' },
        ]}
      />
    </Space>
  );

  const toolbarActions = (
    <Button icon={<ReloadOutlined />} onClick={handleRefresh}>
      Refresh
    </Button>
  );

  const renderMobileCard = (record: CallLogRecord) => {
    const direction = resolveCallLogDirection(record);
    return (
      <>
        <strong>{contactDisplayName(primaryCallContact(record)) || record.callId}</strong>
        <div>{primaryCallContact(record)?.phone || record.remote || '-'}</div>
        <div>
          {participantLabel(direction.fromContact, direction.fromFallback)}
          {' -> '}
          {participantLabel(direction.receiverContact, direction.receiverFallback)}
        </div>
        <div>{record.type || '-'} / {record.callOutcome || '-'}</div>
        <div>{record.timestamp}</div>
        <Space>
          <Tag color={record.fromMe ? 'blue' : 'green'}>{record.fromMe ? 'Outgoing' : 'Incoming'}</Tag>
          {record.isVideoCall && <Tag color="purple">Video</Tag>}
        </Space>
      </>
    );
  };

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="WhatsApp Data"
        title="Call Logs"
        description="Inspect synchronized workspace call logs and remove bad records."
        scopeLabel="Tenant scoped"
      />
      <FilterToolbar controls={filterControls} actions={toolbarActions} />
      <DataTableFrame
        columns={columns}
        dataSource={records}
        rowKey="callId"
        loading={loading}
        pagination={false}
        scroll={{ x: 'max-content' }}
        mobileCard={renderMobileCard}
      />
      <div className="portal-pagination-footer">
        <span>
          Showing {records.length ? ((page - 1) * limit) + 1 : 0}-{Math.min(page * limit, total)} of {total} call logs
        </span>
        <Pagination
          current={page}
          pageSize={limit}
          total={total}
          onChange={(newPage) => setPage(newPage)}
          showSizeChanger={false}
          showQuickJumper
          showTotal={(all, range) => `${range[0]}-${range[1]} of ${all} call logs`}
        />
      </div>

      <InspectorDrawer
        title="Call Log Details"
        open={viewModalVisible}
        onClose={() => setViewModalVisible(false)}
      >
        {selectedRecord && (() => {
          const direction = resolveCallLogDirection(selectedRecord);
          return (
            <Descriptions column={1} bordered size="small">
              <Descriptions.Item label="Call ID"><span className="portal-code">{selectedRecord.callId}</span></Descriptions.Item>
              <Descriptions.Item label="Tenant">{selectedRecord.tenantId}</Descriptions.Item>
              <Descriptions.Item label="User">{selectedRecord.userId}</Descriptions.Item>
              <Descriptions.Item label="Remote">{selectedRecord.remote || '-'}</Descriptions.Item>
              <Descriptions.Item label="Main Contact">
                {renderContactSummary(primaryCallContact(selectedRecord), selectedRecord.remote)}
              </Descriptions.Item>
              <Descriptions.Item label="Receiver Contact">
                {renderContactSummary(selectedRecord.remoteContact, selectedRecord.remote)}
              </Descriptions.Item>
              <Descriptions.Item label="From">{participantLabel(direction.fromContact, direction.fromFallback)}</Descriptions.Item>
              <Descriptions.Item label="To">{participantLabel(direction.receiverContact, direction.receiverFallback)}</Descriptions.Item>
              <Descriptions.Item label="From Contact">
                {direction.fromIsSelf ? selfParticipantLabel(selectedRecord) : contactDisplayName(direction.fromContact)}
              </Descriptions.Item>
              <Descriptions.Item label="Receiver Contact">
                {direction.receiverIsSelf ? selfParticipantLabel(selectedRecord) : contactDisplayName(direction.receiverContact)}
              </Descriptions.Item>
              <Descriptions.Item label="Direction">
                <Tag color={selectedRecord.fromMe ? 'purple' : 'green'}>
                  {selectedRecord.fromMe ? 'Outgoing' : 'Incoming'}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Type">{selectedRecord.type || '-'}</Descriptions.Item>
              <Descriptions.Item label="Outcome">{selectedRecord.callOutcome || '-'}</Descriptions.Item>
              <Descriptions.Item label="Duration">{formatDuration(selectedRecord.callDuration)}</Descriptions.Item>
              <Descriptions.Item label="Timestamp">{selectedRecord.timestamp}</Descriptions.Item>
              <Descriptions.Item label="Creator">{selectedRecord.callCreator || '-'}</Descriptions.Item>
              <Descriptions.Item label="View Mode">{selectedRecord.viewMode || '-'}</Descriptions.Item>
              <Descriptions.Item label="Message Range">{selectedRecord.messageRangeIndex || '-'}</Descriptions.Item>
              <Descriptions.Item label="Source">{selectedRecord.source || '-'}</Descriptions.Item>
              <Descriptions.Item label="Version">{selectedRecord.version}</Descriptions.Item>
              <Descriptions.Item label="Flags">
                <Space wrap>
                  {selectedRecord.isVideoCall && <Tag color="purple">Video</Tag>}
                  {selectedRecord.isMdHistoryMsg && <Tag>MD History</Tag>}
                  {selectedRecord.isCallLink && <Tag>Call Link</Tag>}
                  {selectedRecord.star && <Tag color="gold">Starred</Tag>}
                  {selectedRecord.isDeleted && <Tag color="red">Deleted</Tag>}
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="Created">{selectedRecord.createdAt}</Descriptions.Item>
              <Descriptions.Item label="Updated">{selectedRecord.updatedAt}</Descriptions.Item>
            </Descriptions>
          );
        })()}
      </InspectorDrawer>

      <Modal
        title="Confirm Delete"
        open={Boolean(deleteTarget)}
        onOk={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        okText="Delete"
        okType="danger"
        cancelText="Cancel"
      >
        <p>Delete call log "{deleteTarget?.callId}"?</p>
      </Modal>
    </div>
  );
};

export default CallLogManagement;
