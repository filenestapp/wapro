import React, { useState, useEffect } from 'react';
import apiService from '../services/api';
import {
  Button,
  Input,
  Space,
  Tag,
  Modal,
  message,
  Descriptions,
  Pagination,
} from 'antd';
import { DeleteOutlined, EyeOutlined, SearchOutlined, ReloadOutlined, TagOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';

interface CustomTag {
  id: number;
  tagId: string;
  name: string;
  description?: string;
  color: string;
  status?: string;
  tenantId: number;
  userId: number;
  version: number;
  source: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

const CustomTagManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const [tags, setTags] = useState<CustomTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [tenantFilter, setTenantFilter] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [total, setTotal] = useState(0);
  const [selectedTag, setSelectedTag] = useState<CustomTag | null>(null);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [tagToDelete, setTagToDelete] = useState<CustomTag | null>(null);

  const fetchTags = async () => {
    try {
      setLoading(true);
      const response = await apiService.getCustomTags(
        page,
        limit,
        searchTerm || undefined,
        tenantFilter || undefined,
        filterUserId || undefined
      );
      setTags(response.data);
      setTotal(response.pagination.total);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTags();
  }, [page, limit, searchTerm, tenantFilter, filterUserId]);

  const handleSearch = () => {
    setPage(1);
    fetchTags();
  };

  const handleRefresh = () => {
    fetchTags();
  };

  const handleViewTag = (record: CustomTag) => {
    setSelectedTag(record);
    setViewModalVisible(true);
  };

  const handleDeleteClick = (record: CustomTag) => {
    setTagToDelete(record);
    setDeleteModalVisible(true);
  };

  const handleDeleteConfirm = async () => {
    if (!tagToDelete) return;

    try {
      await apiService.deleteCustomTag(tagToDelete.id.toString());
      message.success('Custom tag deleted successfully');
      setDeleteModalVisible(false);
      setTagToDelete(null);
      fetchTags();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to delete custom tag');
    }
  };

  const renderTagStatus = (record: CustomTag) => (
    <StatusBadge
      label={record.status || (record.isDeleted ? 'Deleted' : 'Active')}
      tone={record.isDeleted ? 'danger' : 'success'}
    />
  );

  const renderTagActions = (record: CustomTag) => (
    <Space>
      <Button
        type="link"
        icon={<EyeOutlined />}
        onClick={() => handleViewTag(record)}
      >
        View
      </Button>
      <Button
        type="link"
        danger
        icon={<DeleteOutlined />}
        onClick={() => handleDeleteClick(record)}
      >
        Delete
      </Button>
    </Space>
  );

  const columns: ColumnsType<CustomTag> = [
    {
      title: 'Tag',
      key: 'tag',
      render: (_, record) => (
        <Tag color={record.color || '#6b7280'} icon={<TagOutlined />}>
          {record.name}
        </Tag>
      ),
    },
    {
      title: 'Tenant',
      key: 'tenant',
      render: (_, record) => `ID: ${record.tenantId}`,
    },
    {
      title: 'User',
      key: 'user',
      render: (_, record) => `ID: ${record.userId}`,
    },
    {
      title: 'Color',
      key: 'color',
      render: (_, record) => (
        <Space>
          <div
            style={{
              width: 24,
              height: 24,
              borderRadius: 4,
              backgroundColor: record.color || '#6b7280',
              border: '1px solid #d9d9d9'
            }}
          />
          <span>{record.color || '#6b7280'}</span>
        </Space>
      ),
    },
    {
      title: 'Source',
      dataIndex: 'source',
      key: 'source',
      render: (source: string) => (
        <Tag color={source === 'extension' ? 'blue' : 'green'}>
          {source || 'N/A'}
        </Tag>
      ),
    },
    {
      title: 'Status',
      key: 'status',
      render: (_, record) => renderTagStatus(record),
    },
    {
      title: 'Version',
      dataIndex: 'version',
      key: 'version',
    },
    {
      title: 'Created At',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (date: string) => new Date(date).toLocaleString(),
    },
    {
      title: 'Actions',
      key: 'actions',
      width: 120,
      render: (_, record) => renderTagActions(record),
    },
  ];

  const filterControls = (
    <Space wrap>
      <Input
        placeholder="Search by tag name..."
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        onPressEnter={handleSearch}
        style={{ width: 260 }}
        prefix={<SearchOutlined />}
      />
      <Input
        placeholder="Filter by Tenant ID..."
        value={tenantFilter}
        onChange={(e) => setTenantFilter(e.target.value)}
        onPressEnter={handleSearch}
        style={{ width: 200 }}
      />
      <Button type="primary" onClick={handleSearch} icon={<SearchOutlined />}>
        Search
      </Button>
    </Space>
  );

  const toolbarActions = (
    <Button icon={<ReloadOutlined />} onClick={handleRefresh}>
      Refresh
    </Button>
  );

  const renderMobileCard = (record: CustomTag) => (
    <>
      <strong>{record.name}</strong>
      <div>Color: {record.color || '#6b7280'}</div>
      <div>Description: {record.description || '-'}</div>
      <div>Updated: {new Date(record.updatedAt).toLocaleString()}</div>
      <Space wrap>
        {renderTagStatus(record)}
        <Tag color="blue">Tenant tag</Tag>
      </Space>
      {renderTagActions(record)}
    </>
  );

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="Workspace"
        title="Tags"
        description="Organize contacts and workflows with tenant tags."
        scopeLabel="Tenant scoped"
      />
      <FilterToolbar controls={filterControls} actions={toolbarActions} />
      <DataTableFrame
        columns={columns}
        dataSource={tags}
        loading={loading}
        rowKey="id"
        pagination={false}
        mobileCard={renderMobileCard}
      />
      <div className="portal-pagination-footer">
        <span>
          Showing {tags.length ? ((page - 1) * limit) + 1 : 0}-{Math.min(page * limit, total)} of {total} tags
        </span>
        <Pagination
          current={page}
          pageSize={limit}
          total={total}
          onChange={(newPage, newPageSize) => {
            setPage(newPage);
            if (newPageSize !== limit) {
              setLimit(newPageSize);
            }
          }}
          showSizeChanger
          showTotal={(total) => `Total ${total} items`}
        />
      </div>

      {/* View Modal */}
      <Modal
        title="Custom Tag Details"
        open={viewModalVisible}
        onCancel={() => setViewModalVisible(false)}
        footer={[
          <Button key="close" onClick={() => setViewModalVisible(false)}>
            Close
          </Button>,
        ]}
        width={700}
      >
        {selectedTag && (
          <Descriptions bordered column={2}>
            <Descriptions.Item label="Tag Name" span={2}>
              <Tag color={selectedTag.color || '#6b7280'} icon={<TagOutlined />}>
                {selectedTag.name}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="Tag ID">{selectedTag.tagId}</Descriptions.Item>
            <Descriptions.Item label="Color">
              <Space>
                <div
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 4,
                    backgroundColor: selectedTag.color || '#6b7280',
                    border: '1px solid #d9d9d9'
                  }}
                />
                <span>{selectedTag.color || '#6b7280'}</span>
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="Tenant ID">{selectedTag.tenantId}</Descriptions.Item>
            <Descriptions.Item label="User ID">{selectedTag.userId}</Descriptions.Item>
            <Descriptions.Item label="Version">{selectedTag.version}</Descriptions.Item>
            <Descriptions.Item label="Source">
              <Tag color={selectedTag.source === 'extension' ? 'blue' : 'green'}>
                {selectedTag.source || 'N/A'}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="Status">
              {renderTagStatus(selectedTag)}
            </Descriptions.Item>
            <Descriptions.Item label="Created At">
              {new Date(selectedTag.createdAt).toLocaleString()}
            </Descriptions.Item>
            <Descriptions.Item label="Updated At">
              {new Date(selectedTag.updatedAt).toLocaleString()}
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
        okButtonProps={{ danger: true }}
      >
        <p>
          Are you sure you want to delete the tag{' '}
          <strong>{tagToDelete?.name}</strong>?
        </p>
        <p>This action cannot be undone.</p>
      </Modal>
    </div>
  );
};

export default CustomTagManagement;
