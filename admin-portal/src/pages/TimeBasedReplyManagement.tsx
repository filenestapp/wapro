import React, { useState, useEffect } from 'react';
import apiService from '../services/api';
import {
  Button,
  Input,
  Space,
  Select,
  Tag,
  Modal,
  message,
  Descriptions,
  Pagination,
} from 'antd';
import { DeleteOutlined, EyeOutlined, SearchOutlined, ReloadOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';
import InspectorDrawer from '../components/portal/InspectorDrawer';

const { Option } = Select;

interface TimeBasedReply {
  id: number;
  createdAt: string;
  updatedAt: string;
  tenantId: number;
	userId: number;
	replyId: string;
	name: string;
  trigger?: string;
	startTime: string;
	endTime: string;
	message: string;
  replyText?: string;
  response?: string;
	daysOfWeek: number[];
	enabled: boolean;
  isActive?: boolean;
	version: number;
	dataUpdatedAt: string;
	source: string;
	isDeleted: boolean;
}


const TimeBasedReplyManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const [replies, setReplies] = useState<TimeBasedReply[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [tenantFilter, setTenantFilter] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [total, setTotal] = useState(0);
  const [selectedReply, setSelectedReply] = useState<TimeBasedReply | null>(null);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [replyToDelete, setReplyToDelete] = useState<TimeBasedReply | null>(null);

  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  const fetchReplies = async () => {
    try {
      setLoading(true);
      const response = await apiService.getTimeBasedReplies(
        page,
        limit,
        searchTerm || undefined,
        tenantFilter || undefined,
        filterUserId || undefined
      );
      setReplies(response.data);
      setTotal(response.pagination.total);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReplies();
  }, [page, limit, searchTerm, tenantFilter, filterUserId]);

  const handleSearch = () => {
    setPage(1);
    fetchReplies();
  };

  const handleRefresh = () => {
    fetchReplies();
  };

  const handleViewReply = (record: TimeBasedReply) => {
    setSelectedReply(record);
    setViewModalVisible(true);
  };

  const handleDeleteClick = (record: TimeBasedReply) => {
    setReplyToDelete(record);
    setDeleteModalVisible(true);
  };

  const handleDeleteConfirm = async () => {
    if (!replyToDelete) return;

    try {
      await apiService.deleteTimeBasedReply(replyToDelete.id.toString());
      message.success('Time-based reply deleted successfully');
      setDeleteModalVisible(false);
      setReplyToDelete(null);
      fetchReplies();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to delete time-based reply');
    }
  };

  const formatDaysOfWeek = (days: number[]) => {
    if (!days || days.length === 0) return 'None';
    return days.map(day => dayNames[day] || `Day ${day}`).join(', ');
  };

  const formatTime = (time: string) => {
    if (!time) return '-';
    return time.substring(0, 5); // Format HH:MM
  };

  const renderReplyStatus = (record: TimeBasedReply) => {
    const isActive = record.isActive ?? record.enabled;
    return <StatusBadge label={isActive ? 'Active' : 'Inactive'} tone={isActive ? 'success' : 'default'} />;
  };

  const renderReplyActions = (record: TimeBasedReply) => (
    <Space>
      <Button
        type="text"
        icon={<EyeOutlined />}
        onClick={() => handleViewReply(record)}
        title="View Details"
      />
      <Button
        type="text"
        danger
        icon={<DeleteOutlined />}
        onClick={() => handleDeleteClick(record)}
        title="Delete"
      />
    </Space>
  );

  const columns: ColumnsType<TimeBasedReply> = [
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      ellipsis: true,
    },
    {
      title: 'Tenant',
      key: 'tenant',
      render: (_, record) => record.tenantId || `ID: ${record.tenantId}`,
    },
    {
      title: 'User',
      key: 'user',
      render: (_, record) => record.userId || `ID: ${record.userId}`,
    },
    {
      title: 'Time Range',
      key: 'timeRange',
      render: (_, record) => (
        <span>
          {formatTime(record.startTime)} - {formatTime(record.endTime)}
        </span>
      ),
    },
    {
      title: 'Days',
      key: 'days',
      render: (_, record) => (
        <Tag>{formatDaysOfWeek(record.daysOfWeek)}</Tag>
      ),
      width: 200,
    },
    {
      title: 'Status',
      key: 'status',
      render: (_, record) => renderReplyStatus(record),
    },
    {
      title: 'Message',
      dataIndex: 'message',
      key: 'message',
      ellipsis: true,
      width: 200,
    },
    {
      title: 'Created',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (text) => new Date(text).toLocaleDateString(),
    },
    {
      title: 'Actions',
      key: 'actions',
      fixed: 'right' as const,
      width: 110,
      render: (_, record) => renderReplyActions(record),
    },
  ];

  const filterControls = (
    <Space wrap>
      <Input
        placeholder="Search time-based replies"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        onPressEnter={handleSearch}
        suffix={<Button type="text" icon={<SearchOutlined />} onClick={handleSearch} />}
        style={{ width: 260 }}
      />
      <Input
        placeholder="Tenant ID"
        value={tenantFilter}
        onChange={(e) => setTenantFilter(e.target.value)}
        style={{ width: 140 }}
      />
      <Select
        value={limit}
        onChange={(value) => setLimit(value)}
        style={{ width: 140 }}
      >
        <Option value={10}>10 per page</Option>
        <Option value={25}>25 per page</Option>
        <Option value={50}>50 per page</Option>
      </Select>
    </Space>
  );

  const toolbarActions = (
    <Button icon={<ReloadOutlined />} onClick={handleRefresh}>
      Refresh
    </Button>
  );

  const renderMobileCard = (record: TimeBasedReply) => (
    <>
      <strong>{record.name}</strong>
      <div>Trigger: {record.trigger || `${formatTime(record.startTime)} - ${formatTime(record.endTime)}`}</div>
      <div>Reply: {record.replyText || record.message || '-'}</div>
      <div>Response: {record.response || record.message || '-'}</div>
      <div>Updated: {new Date(record.updatedAt).toLocaleString()}</div>
      {renderReplyStatus(record)}
      {renderReplyActions(record)}
    </>
  );

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="Workspace"
        title="Automation"
        description="Manage time-based reply rules."
        scopeLabel="Tenant scoped"
      />
      <FilterToolbar controls={filterControls} actions={toolbarActions} />
      <DataTableFrame
        columns={columns}
        dataSource={replies}
        rowKey="id"
        loading={loading}
        pagination={false}
        scroll={{ x: 'max-content' }}
        mobileCard={renderMobileCard}
      />
      <div className="portal-pagination-footer">
        <span>
          Showing {replies.length ? ((page - 1) * limit) + 1 : 0}-{Math.min(page * limit, total)} of {total} time-based replies
        </span>
        <Pagination
          current={page}
          pageSize={limit}
          total={total}
          onChange={(newPage) => setPage(newPage)}
          showSizeChanger={false}
          showQuickJumper
          showTotal={(total, range) =>
            `${range[0]}-${range[1]} of ${total} time-based replies`
          }
        />
      </div>

      {/* View Reply Drawer */}
      <InspectorDrawer
        title="Time-Based Reply Details"
        open={viewModalVisible}
        onClose={() => setViewModalVisible(false)}
      >
        {selectedReply && (
          <Descriptions column={1} bordered size="small">
            <Descriptions.Item label="Name">
              {selectedReply.name}
            </Descriptions.Item>
            <Descriptions.Item label="Tenant">
              {selectedReply.tenantId}
            </Descriptions.Item>
            <Descriptions.Item label="User">
              {selectedReply.userId}
            </Descriptions.Item>
            <Descriptions.Item label="Start Time">
              {formatTime(selectedReply.startTime)}
            </Descriptions.Item>
            <Descriptions.Item label="End Time">
              {formatTime(selectedReply.endTime)}
            </Descriptions.Item>
            <Descriptions.Item label="Days of Week">
              <Space wrap>
                {selectedReply.daysOfWeek.map(day => (
                  <Tag key={day} color="purple">
                    {dayNames[day] || `Day ${day}`}
                  </Tag>
                ))}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="Status">
              {renderReplyStatus(selectedReply)}
            </Descriptions.Item>
            <Descriptions.Item label="Message">
              <div style={{
                maxHeight: '200px',
                overflow: 'auto',
                padding: '8px',
                backgroundColor: 'var(--portal-canvas-soft)',
                border: '1px solid var(--portal-border)',
                borderRadius: '6px'
              }}>
                {selectedReply.message}
              </div>
            </Descriptions.Item>
            <Descriptions.Item label="Created">
              {new Date(selectedReply.createdAt).toLocaleString()}
            </Descriptions.Item>
            <Descriptions.Item label="Updated">
              {new Date(selectedReply.updatedAt).toLocaleString()}
            </Descriptions.Item>
          </Descriptions>
        )}
      </InspectorDrawer>

      {/* Delete Confirmation Modal */}
      <Modal
        title="Confirm Delete"
        open={deleteModalVisible}
        onOk={handleDeleteConfirm}
        onCancel={() => setDeleteModalVisible(false)}
        okText="Delete"
        okType="danger"
        cancelText="Cancel"
      >
        <p>
          Are you sure you want to delete the time-based reply "{replyToDelete?.name}"?
          This action cannot be undone.
        </p>
      </Modal>
    </div>
  );
};

export default TimeBasedReplyManagement;
