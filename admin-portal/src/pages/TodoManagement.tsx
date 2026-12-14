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

interface Todo {
  id: number;
  tenantId: number;
  userId: number;
  todoId: string;
  title: string;
  content?: string;
  status?: string;
  description: string;
  contactIds: string[];
  isCompleted: boolean;
  isActive: boolean;
  version: number;
  dataUpdatedAt: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  tenantName: string;
  userEmail: string;
}


const TodoManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const [todos, setTodos] = useState<Todo[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [tenantFilter, setTenantFilter] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [total, setTotal] = useState(0);
  const [selectedTodo, setSelectedTodo] = useState<Todo | null>(null);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [todoToDelete, setTodoToDelete] = useState<Todo | null>(null);

  const fetchTodos = async () => {
    try {
      setLoading(true);
      const response = await apiService.getTodos(
        page,
        limit,
        searchTerm || undefined,
        tenantFilter || undefined,
        filterUserId || undefined
      );
      setTodos(response.data);
      setTotal(response.pagination.total);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTodos();
  }, [page, limit, searchTerm, tenantFilter, filterUserId]);

  const handleSearch = () => {
    setPage(1);
    fetchTodos();
  };

  const handleRefresh = () => {
    fetchTodos();
  };

  const handleViewTodo = (record: Todo) => {
    setSelectedTodo(record);
    setViewModalVisible(true);
  };

  const handleDeleteClick = (record: Todo) => {
    setTodoToDelete(record);
    setDeleteModalVisible(true);
  };

  const handleDeleteConfirm = async () => {
    if (!todoToDelete) return;

    try {
      await apiService.deleteTodo(todoToDelete.id.toString());
      message.success('Todo deleted successfully');
      setDeleteModalVisible(false);
      setTodoToDelete(null);
      fetchTodos();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to delete todo');
    }
  };

  const renderTodoStatus = (record: Todo) => (
    <Space>
      <StatusBadge label={record.isCompleted ? 'Completed' : 'Pending'} tone={record.isCompleted ? 'success' : 'warning'} />
      <StatusBadge label={record.isActive ? 'Active' : 'Inactive'} tone={record.isActive ? 'success' : 'default'} />
    </Space>
  );

  const renderTodoActions = (record: Todo) => (
    <Space>
      <Button
        type="text"
        icon={<EyeOutlined />}
        onClick={() => handleViewTodo(record)}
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

  const columns: ColumnsType<Todo> = [
    {
      title: 'Todo ID',
      dataIndex: 'todoId',
      key: 'todoId',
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
      title: 'Title',
      dataIndex: 'title',
      key: 'title',
      ellipsis: true,
    },
    {
      title: 'Status',
      key: 'status',
      render: (_, record) => renderTodoStatus(record),
    },
    {
      title: 'Contacts',
      key: 'contacts',
      render: (_, record) => (
        <Tag>{record.contactIds.length} contacts</Tag>
      ),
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
      render: (_, record) => renderTodoActions(record),
    },
  ];

  const filterControls = (
    <Space wrap>
      <Input
        placeholder="Search todos"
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

  const renderMobileCard = (record: Todo) => (
    <>
      <strong>{record.title}</strong>
      <div>Content: {record.content || record.description || '-'}</div>
      <div>Status: {record.status || (record.isActive ? 'Active' : 'Inactive')}</div>
      <div>Completed: {record.isCompleted ? 'Yes' : 'No'}</div>
      <div>Updated: {new Date(record.updatedAt).toLocaleString()}</div>
      {renderTodoStatus(record)}
      {renderTodoActions(record)}
    </>
  );

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="Workspace"
        title="Todos"
        description="Track open and completed work items."
        scopeLabel="Tenant scoped"
      />
      <FilterToolbar controls={filterControls} actions={toolbarActions} />
      <DataTableFrame
        columns={columns}
        dataSource={todos}
        rowKey="id"
        loading={loading}
        pagination={false}
        scroll={{ x: 1200 }}
        mobileCard={renderMobileCard}
      />
      <div className="portal-pagination-footer">
        <span>
          Showing {todos.length ? ((page - 1) * limit) + 1 : 0}-{Math.min(page * limit, total)} of {total} todos
        </span>
        <Pagination
          current={page}
          pageSize={limit}
          total={total}
          onChange={(newPage) => setPage(newPage)}
          showSizeChanger={false}
          showQuickJumper
          showTotal={(total, range) =>
            `${range[0]}-${range[1]} of ${total} todos`
          }
        />
      </div>

      {/* View Todo Modal */}
      <Modal
        title="Todo Details"
        open={viewModalVisible}
        onCancel={() => setViewModalVisible(false)}
        footer={[
          <Button key="close" onClick={() => setViewModalVisible(false)}>
            Close
          </Button>
        ]}
        width={800}
      >
        {selectedTodo && (
          <Descriptions column={2} bordered>
            <Descriptions.Item label="Todo ID" span={2}>
              {selectedTodo.todoId}
            </Descriptions.Item>
            <Descriptions.Item label="Tenant">
              {selectedTodo.tenantName || `ID: ${selectedTodo.tenantId}`}
            </Descriptions.Item>
            <Descriptions.Item label="User">
              {selectedTodo.userEmail || `ID: ${selectedTodo.userId}`}
            </Descriptions.Item>
            <Descriptions.Item label="Completed">
              <StatusBadge label={selectedTodo.isCompleted ? 'Yes' : 'No'} tone={selectedTodo.isCompleted ? 'success' : 'default'} />
            </Descriptions.Item>
            <Descriptions.Item label="Active">
              <StatusBadge label={selectedTodo.isActive ? 'Yes' : 'No'} tone={selectedTodo.isActive ? 'success' : 'default'} />
            </Descriptions.Item>
            <Descriptions.Item label="Title" span={2}>
              {selectedTodo.title}
            </Descriptions.Item>
            <Descriptions.Item label="Description" span={2}>
              {selectedTodo.description || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Contact IDs" span={2}>
              {selectedTodo.contactIds.length > 0 ? selectedTodo.contactIds.join(', ') : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Created">
              {new Date(selectedTodo.createdAt).toLocaleString()}
            </Descriptions.Item>
            <Descriptions.Item label="Updated">
              {new Date(selectedTodo.updatedAt).toLocaleString()}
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
          Are you sure you want to delete the todo "{todoToDelete?.title}"?
          This action cannot be undone.
        </p>
      </Modal>
    </div>
  );
};

export default TodoManagement;
