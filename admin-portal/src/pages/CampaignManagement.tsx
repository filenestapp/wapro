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
  Progress
} from 'antd';
import { DeleteOutlined, EyeOutlined, SearchOutlined, ReloadOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';

const { Option } = Select;

interface Campaign {
  id: number;
  tenantId: number;
  userId: number;
  campaignId: string;
  name: string;
  title?: string;
  template: string;
  contactIds: string[];
  scheduledAt: string;
  sentAt: string;
  status: string;
  totalContacts: number;
  successCount: number;
  failedCount: number;
  isActive: boolean;
  version: number;
  dataUpdatedAt: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  tenantName: string;
  userEmail: string;
}


const CampaignManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [tenantFilter, setTenantFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [total, setTotal] = useState(0);
  const [selectedCampaign, setSelectedCampaign] = useState<Campaign | null>(null);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [campaignToDelete, setCampaignToDelete] = useState<Campaign | null>(null);

  const fetchCampaigns = async () => {
    try {
      setLoading(true);
      const response = await apiService.getCampaigns(
        page,
        limit,
        searchTerm || undefined,
        tenantFilter || undefined,
        statusFilter || undefined,
        filterUserId || undefined
      );
      setCampaigns(Array.isArray(response.data) ? response.data : []);
      setTotal(response.pagination?.total || 0);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCampaigns();
  }, [page, limit, searchTerm, tenantFilter, statusFilter, filterUserId]);

  const handleSearch = () => {
    setPage(1);
    fetchCampaigns();
  };

  const handleRefresh = () => {
    fetchCampaigns();
  };

  const handleViewCampaign = (record: Campaign) => {
    setSelectedCampaign(record);
    setViewModalVisible(true);
  };

  const handleDeleteClick = (record: Campaign) => {
    setCampaignToDelete(record);
    setDeleteModalVisible(true);
  };

  const handleDeleteConfirm = async () => {
    if (!campaignToDelete) return;

    try {
      await apiService.deleteCampaign(campaignToDelete.id.toString());
      message.success('Campaign deleted successfully');
      setDeleteModalVisible(false);
      setCampaignToDelete(null);
      fetchCampaigns();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to delete campaign');
    }
  };

  const getStatusColor = (status: string) => {
    if (!status) return 'default';
    switch (status.toLowerCase()) {
      case 'draft': return 'gray';
      case 'pending': return 'orange';
      case 'sending': return 'blue';
      case 'completed': return 'green';
      case 'failed': return 'red';
      case 'cancelled': return 'default';
      case 'paused': return 'purple';
      default: return 'default';
    }
  };

  const getSuccessPercent = (campaign: Campaign) => {
    const totalContacts = campaign.successCount + campaign.failedCount;
    if (!totalContacts || totalContacts === 0) return 0;
    const successCount = campaign.successCount || 0;
    return Math.round((successCount / totalContacts) * 100);
  };

  const getFailedPercent = (campaign: Campaign) => {
    const totalContacts = campaign.successCount + campaign.failedCount;
    if (!totalContacts || totalContacts === 0) return 0;
    const failedCount = campaign.failedCount || 0;
    return Math.round((failedCount / totalContacts) * 100);
  };

  const getStatusTone = (status: string): React.ComponentProps<typeof StatusBadge>['tone'] => {
    if (!status) return 'default';
    switch (status.toLowerCase()) {
      case 'completed': return 'success';
      case 'pending':
      case 'sending':
      case 'paused':
        return 'warning';
      case 'failed': return 'danger';
      default: return 'default';
    }
  };

  const renderCampaignStatus = (record: Campaign) => (
    <StatusBadge
      label={(record.status || 'Unknown').toUpperCase()}
      tone={getStatusTone(record.status)}
    />
  );

  const renderCampaignActions = (record: Campaign) => (
    <Space>
      <Button
        type="text"
        icon={<EyeOutlined />}
        onClick={() => handleViewCampaign(record)}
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

  const columns: ColumnsType<Campaign> = [
    {
      title: 'Campaign ID',
      dataIndex: 'campaignId',
      key: 'campaignId',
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
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      ellipsis: true,
    },
    {
      title: 'Status',
      key: 'status',
      render: (_, record) => (
        <Tag color={getStatusColor(record.status)}>
          {record.status.toUpperCase()}
        </Tag>
      ),
    },
    {
      title: 'Progress',
      key: 'progress',
      render: (_, record) => {
        const successCount = record.successCount || 0;
        const failedCount = record.failedCount || 0;
        const totalContacts = record.totalContacts || 0;
        const successPercent = getSuccessPercent(record);
        const failedPercent = getFailedPercent(record);
        return (
          <Space direction="vertical" size="small" style={{ width: '100%' }}>
            <Progress
              percent={successPercent + failedPercent}
              success={{ percent: successPercent }}
              size="small"
              showInfo={true}
              format={() => `${successCount + failedCount}/${totalContacts}`}
            />
            <Space>
              <Tag color="success">{successCount} sent</Tag>
              <Tag color="error">{failedCount} failed</Tag>
            </Space>
          </Space>
        );
      },
      width: 200,
    },
    {
      title: 'Scheduled',
      dataIndex: 'scheduledAt',
      key: 'scheduledAt',
      render: (text) => text ? new Date(text).toLocaleDateString() : '-',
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
      render: (_, record) => renderCampaignActions(record),
    },
  ];

  const filterControls = (
    <Space wrap>
      <Input
        placeholder="Search campaigns"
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
        placeholder="Status"
        value={statusFilter}
        onChange={(value) => setStatusFilter(value)}
        style={{ width: 140 }}
        allowClear
      >
        <Option value="pending">Pending</Option>
        <Option value="sending">Sending</Option>
        <Option value="completed">Completed</Option>
        <Option value="failed">Failed</Option>
        <Option value="cancelled">Cancelled</Option>
      </Select>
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

  const renderMobileCard = (record: Campaign) => (
    <>
      <strong>{record.name}</strong>
      <div>Title: {record.title || record.name}</div>
      <div>Status: {record.status || 'Unknown'}</div>
      <div>Updated: {new Date(record.updatedAt).toLocaleString()}</div>
      {renderCampaignStatus(record)}
      {renderCampaignActions(record)}
    </>
  );

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="Workspace"
        title="Campaigns"
        description="Manage tenant outreach campaigns."
        scopeLabel="Tenant scoped"
      />
      <FilterToolbar controls={filterControls} actions={toolbarActions} />
      <DataTableFrame
        columns={columns}
        dataSource={campaigns}
        rowKey="id"
        loading={loading}
        pagination={false}
        scroll={{ x: 1400 }}
        mobileCard={renderMobileCard}
      />
      <div className="portal-pagination-footer">
        <span>
          Showing {campaigns.length ? ((page - 1) * limit) + 1 : 0}-{Math.min(page * limit, total)} of {total} campaigns
        </span>
        <Pagination
          current={page}
          pageSize={limit}
          total={total}
          onChange={(newPage) => setPage(newPage)}
          showSizeChanger={false}
          showQuickJumper
          showTotal={(total, range) =>
            `${range[0]}-${range[1]} of ${total} campaigns`
          }
        />
      </div>

      {/* View Campaign Modal */}
      <Modal
        title="Campaign Details"
        open={viewModalVisible}
        onCancel={() => setViewModalVisible(false)}
        footer={[
          <Button key="close" onClick={() => setViewModalVisible(false)}>
            Close
          </Button>
        ]}
        width={800}
      >
        {selectedCampaign && (
          <Descriptions column={2} bordered>
            <Descriptions.Item label="Campaign ID" span={2}>
              {selectedCampaign.campaignId}
            </Descriptions.Item>
            <Descriptions.Item label="Tenant">
              {selectedCampaign.tenantName || `ID: ${selectedCampaign.tenantId}`}
            </Descriptions.Item>
            <Descriptions.Item label="User">
              {selectedCampaign.userEmail || `ID: ${selectedCampaign.userId}`}
            </Descriptions.Item>
            <Descriptions.Item label="Status" span={2}>
              <Tag color={getStatusColor(selectedCampaign.status)}>
                {selectedCampaign.status.toUpperCase()}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="Name" span={2}>
              {selectedCampaign.name}
            </Descriptions.Item>
            <Descriptions.Item label="Template" span={2}>
              {selectedCampaign.template || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Progress" span={2}>
              {(() => {
                const successCount = selectedCampaign.successCount || 0;
                const failedCount = selectedCampaign.failedCount || 0;
                const totalContacts = selectedCampaign.totalContacts || 0;
                const successPercent = getSuccessPercent(selectedCampaign);
                const failedPercent = getFailedPercent(selectedCampaign);
                return (
                  <>
                    <Progress
                      percent={successPercent + failedPercent}
                      success={{ percent: successPercent }}
                      format={() => `${successCount + failedCount}/${totalContacts}`}
                    />
                    <Space style={{ marginTop: 8 }}>
                      <Tag color="success">Success: {successCount}</Tag>
                      <Tag color="error">Failed: {failedCount}</Tag>
                      <Tag>Total: {totalContacts}</Tag>
                    </Space>
                  </>
                );
              })()}
            </Descriptions.Item>
            <Descriptions.Item label="Contact IDs" span={2}>
              {selectedCampaign.contactIds?.length > 0 ? selectedCampaign.contactIds.join(', ') : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Scheduled At">
              {selectedCampaign.scheduledAt ? new Date(selectedCampaign.scheduledAt).toLocaleString() : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Sent At">
              {selectedCampaign.sentAt ? new Date(selectedCampaign.sentAt).toLocaleString() : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Created">
              {new Date(selectedCampaign.createdAt).toLocaleString()}
            </Descriptions.Item>
            <Descriptions.Item label="Updated">
              {new Date(selectedCampaign.updatedAt).toLocaleString()}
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
          Are you sure you want to delete the campaign "{campaignToDelete?.name}"?
          This action cannot be undone.
        </p>
      </Modal>
    </div>
  );
};

export default CampaignManagement;
