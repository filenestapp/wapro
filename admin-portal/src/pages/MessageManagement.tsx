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

const { Option } = Select;

interface Message {
  id: number;
  tenantId: number;
  userId: number;
  messageId: string;
  template: string;
  subject: string;
  sender?: string;
  chatName?: string;
  content: string;
  messageText?: string;
  isActive: boolean;
  version: number;
  dataUpdatedAt: string;
  source: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  tenantName: string;
  userEmail: string;
}


const MessageManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [tenantFilter, setTenantFilter] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [total, setTotal] = useState(0);
  const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [messageToDelete, setMessageToDelete] = useState<Message | null>(null);

  const fetchMessages = async () => {
    try {
      setLoading(true);
      const response = await apiService.getMessages(
        page,
        limit,
        searchTerm || undefined,
        tenantFilter || undefined,
        filterUserId || undefined
      );
      setMessages(response.data);
      setTotal(response.pagination.total);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMessages();
  }, [page, limit, searchTerm, tenantFilter, filterUserId]);

  const handleSearch = () => {
    setPage(1);
    fetchMessages();
  };

  const handleRefresh = () => {
    fetchMessages();
  };

  const handleViewMessage = (record: Message) => {
    setSelectedMessage(record);
    setViewModalVisible(true);
  };

  const handleDeleteClick = (record: Message) => {
    setMessageToDelete(record);
    setDeleteModalVisible(true);
  };

  const handleDeleteConfirm = async () => {
    if (!messageToDelete) return;

    try {
      await apiService.deleteMessage(messageToDelete.id.toString());
      message.success('Message deleted successfully');
      setDeleteModalVisible(false);
      setMessageToDelete(null);
      fetchMessages();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to delete message');
    }
  };

  const renderStatus = (record: Message) => (
    <StatusBadge label={record.isActive ? 'Active' : 'Inactive'} tone={record.isActive ? 'success' : 'default'} />
  );

  const renderMessageActions = (record: Message) => (
    <Space>
      <Button
        type="text"
        icon={<EyeOutlined />}
        onClick={() => handleViewMessage(record)}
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

  const columns: ColumnsType<Message> = [
    {
      title: 'Message ID',
      dataIndex: 'messageId',
      key: 'messageId',
      ellipsis: true,
    },
    {
      title: 'Tenant',
      key: 'tenant',
      render: (_, record) => record.tenantName || `ID: ${record.tenantId}`,
    },
    {
      title: 'User',
      key: 'user',
      render: (_, record) => record.userEmail || `ID: ${record.userId}`,
    },
    {
      title: 'Subject',
      dataIndex: 'subject',
      key: 'subject',
      ellipsis: true,
      render: (text) => text || '-',
    },
    {
      title: 'Template',
      dataIndex: 'template',
      key: 'template',
      ellipsis: true,
      render: (text) => text || '-',
    },
    {
      title: 'Status',
      key: 'status',
      render: (_, record) => renderStatus(record),
    },
    {
      title: 'Source',
      dataIndex: 'source',
      key: 'source',
      render: (text) => <Tag>{text}</Tag>,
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
      render: (_, record) => renderMessageActions(record),
    },
  ];

  const filterControls = (
    <Space wrap>
      <Input
        placeholder="Search message templates"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        onPressEnter={handleSearch}
        suffix={<Button type="text" icon={<SearchOutlined />} onClick={handleSearch} />}
        style={{ width: 240 }}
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

  const renderMobileCard = (record: Message) => (
    <>
      <strong>{record.sender || record.userEmail || `User ID: ${record.userId}`}</strong>
      <div>Chat: {record.chatName || record.subject || record.template || '-'}</div>
      <div>Content: {record.content || '-'}</div>
      <div>Message: {record.messageText || record.content || '-'}</div>
      <div>Created: {new Date(record.createdAt).toLocaleString()}</div>
      {renderStatus(record)}
      {renderMessageActions(record)}
    </>
  );

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="Workspace"
        title="Message Templates"
        description="Review tenant WhatsApp message templates."
        scopeLabel="Tenant scoped"
      />
      <FilterToolbar controls={filterControls} actions={toolbarActions} />
      <DataTableFrame
        columns={columns}
        dataSource={messages}
        rowKey="id"
        loading={loading}
        pagination={false}
        scroll={{ x: 1200 }}
        mobileCard={renderMobileCard}
      />
      <div className="portal-pagination-footer">
        <span>
          Showing {messages.length ? ((page - 1) * limit) + 1 : 0}-{Math.min(page * limit, total)} of {total} templates
        </span>
        <Pagination
          current={page}
          pageSize={limit}
          total={total}
          onChange={(newPage) => setPage(newPage)}
          showSizeChanger={false}
          showQuickJumper
          showTotal={(total, range) =>
            `${range[0]}-${range[1]} of ${total} templates`
          }
        />
      </div>

      {/* View Message Modal */}
      <Modal
        title="Message Template Details"
        open={viewModalVisible}
        onCancel={() => setViewModalVisible(false)}
        footer={[
          <Button key="close" onClick={() => setViewModalVisible(false)}>
            Close
          </Button>
        ]}
        width={800}
      >
        {selectedMessage && (
          <Descriptions column={2} bordered>
            <Descriptions.Item label="Message ID" span={2}>
              {selectedMessage.messageId}
            </Descriptions.Item>
            <Descriptions.Item label="Tenant">
              {selectedMessage.tenantName || `ID: ${selectedMessage.tenantId}`}
            </Descriptions.Item>
            <Descriptions.Item label="User">
              {selectedMessage.userEmail || `ID: ${selectedMessage.userId}`}
            </Descriptions.Item>
            <Descriptions.Item label="Source">
              {selectedMessage.source}
            </Descriptions.Item>
            <Descriptions.Item label="Status">
              {renderStatus(selectedMessage)}
            </Descriptions.Item>
            <Descriptions.Item label="Subject" span={2}>
              {selectedMessage.subject || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Template" span={2}>
              {selectedMessage.template || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Content" span={2}>
              {selectedMessage.content || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Created">
              {new Date(selectedMessage.createdAt).toLocaleString()}
            </Descriptions.Item>
            <Descriptions.Item label="Updated">
              {new Date(selectedMessage.updatedAt).toLocaleString()}
            </Descriptions.Item>
          </Descriptions>
        )}
      </Modal>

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
          Are you sure you want to delete the message "{messageToDelete?.messageId}"?
          This action cannot be undone.
        </p>
      </Modal>
    </div>
  );
};

export default MessageManagement;
