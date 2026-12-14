import React, { useState, useEffect } from 'react';
import {
  Table,
  Card,
  Button,
  Tag,
  Modal,
  Form,
  Switch,
  message,
  Space,
  Input,
  Select,
  Tooltip,
  Avatar,
} from 'antd';
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  ContactsOutlined,
  EditOutlined,
  EyeOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useIntl } from 'react-intl';
import { useNavigate } from 'react-router-dom';
import { apiService } from '../services/api';

const { Search } = Input;
const { Option } = Select;

interface User {
  id: string;
  externalId: string;
  displayName: string;
  phone: string;
  email: string;
  role: string;
  status: 'active' | 'inactive' | 'suspended';
  permissions: Record<string, boolean>;
  lastLoginAt: string;
  whatsappExtensionOnline?: boolean;
  whatsappExtensionConnections?: number;
  profileImage?: string;
  createdAt: string;
  tenant: {
    id: string;
    name: string;
    externalId: string;
  };
}

const UserManagement: React.FC = () => {
  const intl = useIntl();
  const navigate = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [permissionsModalVisible, setPermissionsModalVisible] = useState(false);
  const [userDetailModalVisible, setUserDetailModalVisible] = useState(false);
  const [form] = Form.useForm();

  const permissionLabels = {
    contacts: intl.formatMessage({ id: 'permission.contacts', defaultMessage: '联系人管理' }),
    messages: intl.formatMessage({ id: 'permission.messages', defaultMessage: '消息模板' }),
    campaigns: intl.formatMessage({ id: 'permission.campaigns', defaultMessage: '群发活动' }),
    knowledge: intl.formatMessage({ id: 'permission.knowledge', defaultMessage: '知识库' }),
    todos: intl.formatMessage({ id: 'permission.todos', defaultMessage: '待办事项' }),
    settings: intl.formatMessage({ id: 'permission.settings', defaultMessage: '设置' }),
    analytics: intl.formatMessage({ id: 'permission.analytics', defaultMessage: '数据分析' }),
    users: intl.formatMessage({ id: 'permission.users', defaultMessage: '用户管理' }),
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const loadUsers = async () => {
    setLoading(true);
    try {
      const response = await apiService.getUsers();
      setUsers(response.data || []);
    } catch (error) {
      message.error(intl.formatMessage({
        id: 'error.load.users',
        defaultMessage: '加载用户列表失败'
      }));
      console.error('Load users error:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleStatusChange = async (userId: string, status: string) => {
    try {
      await apiService.updateUser(userId, { status });
      message.success(intl.formatMessage({
        id: 'success.update.status',
        defaultMessage: '状态更新成功'
      }));
      loadUsers();
    } catch (error) {
      message.error(intl.formatMessage({
        id: 'error.update.status',
        defaultMessage: '状态更新失败'
      }));
    }
  };

  const handlePermissionsUpdate = async (values: Record<string, boolean>) => {
    if (!selectedUser) return;

    try {
      await apiService.updatePermission(selectedUser.id, values);
      message.success(intl.formatMessage({
        id: 'success.update.permissions',
        defaultMessage: '权限更新成功'
      }));
      setPermissionsModalVisible(false);
      loadUsers();
    } catch (error) {
      message.error(intl.formatMessage({
        id: 'error.update.permissions',
        defaultMessage: '权限更新失败'
      }));
    }
  };

  const openPermissionsModal = (user: User) => {
    setSelectedUser(user);
    form.setFieldsValue(user.permissions || {});
    setPermissionsModalVisible(true);
  };

  const openUserDetailModal = (user: User) => {
    setSelectedUser(user);
    setUserDetailModalVisible(true);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active':
        return 'green';
      case 'inactive':
        return 'default';
      case 'suspended':
        return 'red';
      default:
        return 'default';
    }
  };

  const getRoleColor = (role: string) => {
    switch (role) {
      case 'admin':
        return 'red';
      case 'user':
        return 'blue';
      default:
        return 'default';
    }
  };

  const filteredUsers = users.filter(user => {
    const matchesSearch = !searchText ||
      user.displayName.toLowerCase().includes(searchText.toLowerCase()) ||
      user.phone.includes(searchText) ||
      user.email.toLowerCase().includes(searchText.toLowerCase()) ||
      user.externalId.toLowerCase().includes(searchText.toLowerCase());

    const matchesStatus = statusFilter === 'all' || user.status === statusFilter;
    const matchesRole = roleFilter === 'all' || user.role === roleFilter;

    return matchesSearch && matchesStatus && matchesRole;
  });

  const columns = [
    {
      title: intl.formatMessage({ id: 'user.displayName', defaultMessage: '用户名' }),
      dataIndex: 'displayName',
      key: 'displayName',
      render: (text: string, record: User) => (
        <Space>
          <Avatar
            size={36}
            src={record.profileImage || undefined}
            icon={<UserOutlined />}
            style={{ backgroundColor: record.profileImage ? undefined : '#1677ff' }}
          />
          <div>
            <div>{text || record.externalId}</div>
            <small style={{ color: '#999' }}>({record.externalId})</small>
          </div>
        </Space>
      ),
    },
    {
      title: intl.formatMessage({ id: 'user.contact', defaultMessage: '联系方式' }),
      key: 'contact',
      render: (record: User) => (
        <div>
          <div>{record.phone}</div>
          {record.email && <div style={{ color: '#999', fontSize: '12px' }}>{record.email}</div>}
        </div>
      ),
    },
    {
      title: intl.formatMessage({ id: 'user.tenant', defaultMessage: '所属租户' }),
      key: 'tenant',
      render: (record: User) => (
        <div>
          <div>{record.tenant?.name || '-'}</div>
          <div style={{ color: '#999', fontSize: '12px' }}>
            {record.tenant?.externalId || '-'}
          </div>
        </div>
      ),
    },
    {
      title: intl.formatMessage({ id: 'user.role', defaultMessage: '角色' }),
      dataIndex: 'role',
      key: 'role',
      render: (role: string) => (
        <Tag color={getRoleColor(role)}>
          {role === 'admin' ? '管理员' : '普通用户'}
        </Tag>
      ),
    },
    {
      title: intl.formatMessage({ id: 'user.status', defaultMessage: '状态' }),
      dataIndex: 'status',
      key: 'status',
      render: (status: string, record: User) => (
        <Select
          value={status}
          style={{ width: 100 }}
          onChange={(value) => handleStatusChange(record.id, value)}
          size="small"
        >
          <Option value="active">
            <Tag color="green">活跃</Tag>
          </Option>
          <Option value="inactive">
            <Tag color="default">不活跃</Tag>
          </Option>
          <Option value="suspended">
            <Tag color="red">停用</Tag>
          </Option>
        </Select>
      ),
    },
    {
      title: intl.formatMessage({ id: 'user.extensionStatus', defaultMessage: 'Extension' }),
      key: 'extensionStatus',
      render: (record: User) => {
        const connections = record.whatsappExtensionConnections || 0;
        const online = record.whatsappExtensionOnline || connections > 0;
        return (
          <Tag
            color={online ? 'green' : 'default'}
            icon={online ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
          >
            {online ? `Online${connections > 1 ? ` · ${connections}` : ''}` : 'Offline'}
          </Tag>
        );
      },
    },
    {
      title: intl.formatMessage({ id: 'user.lastLogin', defaultMessage: '最后登录' }),
      dataIndex: 'lastLoginAt',
      key: 'lastLoginAt',
      render: (date: string) => (
        <div>
          {date ? new Date(date).toLocaleString('zh-CN') : '-'}
        </div>
      ),
    },
    {
      title: intl.formatMessage({ id: 'common.actions', defaultMessage: '操作' }),
      key: 'actions',
      render: (record: User) => (
        <Space>
          <Tooltip title={intl.formatMessage({ id: 'action.viewDetail', defaultMessage: '查看详情' })}>
            <Button
              type="text"
              icon={<EyeOutlined />}
              onClick={() => openUserDetailModal(record)}
            />
          </Tooltip>
          <Tooltip title={intl.formatMessage({ id: 'action.editPermissions', defaultMessage: '编辑权限' })}>
            <Button
              type="text"
              icon={<EditOutlined />}
              onClick={() => openPermissionsModal(record)}
            />
          </Tooltip>
          <Tooltip title={intl.formatMessage({ id: 'action.viewContacts', defaultMessage: '查看联系人' })}>
            <Button
              type="text"
              icon={<ContactsOutlined />}
              onClick={() => navigate(`/contacts?userId=${record.id}`)}
            />
          </Tooltip>
        </Space>
      ),
    },
  ];

  return (
    <div style={{ padding: '24px' }}>
      <Card
        title={intl.formatMessage({ id: 'menu.userManagement', defaultMessage: '用户管理' })}
        extra={
          <Button type="primary" onClick={loadUsers} loading={loading}>
            {intl.formatMessage({ id: 'action.refresh', defaultMessage: '刷新' })}
          </Button>
        }
      >
        <div style={{ marginBottom: '16px' }}>
          <Space>
            <Search
              placeholder={intl.formatMessage({
                id: 'search.users.placeholder',
                defaultMessage: '搜索用户名、手机号或邮箱'
              })}
              style={{ width: 300 }}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              allowClear
            />
            <Select
              style={{ width: 120 }}
              value={statusFilter}
              onChange={setStatusFilter}
              placeholder={intl.formatMessage({ id: 'filter.status', defaultMessage: '状态筛选' })}
            >
              <Option value="all">全部状态</Option>
              <Option value="active">活跃</Option>
              <Option value="inactive">不活跃</Option>
              <Option value="suspended">停用</Option>
            </Select>
            <Select
              style={{ width: 120 }}
              value={roleFilter}
              onChange={setRoleFilter}
              placeholder={intl.formatMessage({ id: 'filter.role', defaultMessage: '角色筛选' })}
            >
              <Option value="all">全部角色</Option>
              <Option value="admin">管理员</Option>
              <Option value="user">普通用户</Option>
            </Select>
          </Space>
        </div>

        <Table
          columns={columns}
          dataSource={filteredUsers}
          rowKey="id"
          loading={loading}
          pagination={{
            showSizeChanger: true,
            showQuickJumper: true,
            showTotal: (total) => `共 ${total} 条记录`,
          }}
        />
      </Card>

      {/* 权限编辑弹窗 */}
      <Modal
        title={intl.formatMessage({ id: 'modal.editPermissions.title', defaultMessage: '编辑用户权限' })}
        open={permissionsModalVisible}
        onCancel={() => setPermissionsModalVisible(false)}
        onOk={() => form.submit()}
        width={600}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handlePermissionsUpdate}
        >
          <div style={{ marginBottom: '16px' }}>
            <strong>{selectedUser?.displayName}</strong> 的权限设置
          </div>
          {Object.entries(permissionLabels).map(([key, label]) => (
            <Form.Item
              key={key}
              name={key}
              valuePropName="checked"
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>{label}</span>
                <Switch />
              </div>
            </Form.Item>
          ))}
        </Form>
      </Modal>

      {/* 用户详情弹窗 */}
      <Modal
        title={intl.formatMessage({ id: 'modal.userDetail.title', defaultMessage: '用户详情' })}
        open={userDetailModalVisible}
        onCancel={() => setUserDetailModalVisible(false)}
        footer={null}
        width={800}
      >
        {selectedUser && (
          <div>
            <h3>基本信息</h3>
            <div style={{ marginBottom: '24px' }}>
              <p><strong>用户ID:</strong> {selectedUser.externalId}</p>
              <p><strong>用户名:</strong> {selectedUser.displayName}</p>
              <p><strong>手机号:</strong> {selectedUser.phone}</p>
              <p><strong>邮箱:</strong> {selectedUser.email || '-'}</p>
              <p><strong>角色:</strong>
                <Tag color={getRoleColor(selectedUser.role)} style={{ marginLeft: '8px' }}>
                  {selectedUser.role === 'admin' ? '管理员' : '普通用户'}
                </Tag>
              </p>
              <p><strong>状态:</strong>
                <Tag color={getStatusColor(selectedUser.status)} style={{ marginLeft: '8px' }}>
                  {selectedUser.status === 'active' ? '活跃' :
                   selectedUser.status === 'inactive' ? '不活跃' : '停用'}
                </Tag>
              </p>
              <p><strong>创建时间:</strong> {new Date(selectedUser.createdAt).toLocaleString('zh-CN')}</p>
              <p><strong>最后登录:</strong> {selectedUser.lastLoginAt ? new Date(selectedUser.lastLoginAt).toLocaleString('zh-CN') : '-'}</p>
            </div>

            <h3>租户信息</h3>
            <div style={{ marginBottom: '24px' }}>
              <p><strong>租户名:</strong> {selectedUser.tenant?.name || '-'}</p>
              <p><strong>租户ID:</strong> {selectedUser.tenant?.externalId || '-'}</p>
            </div>

            <h3>权限信息</h3>
            <div>
              {Object.entries(permissionLabels).map(([key, label]) => (
                <div key={key} style={{ marginBottom: '8px' }}>
                  <Tag color={selectedUser.permissions?.[key] ? 'green' : 'default'}>
                    {selectedUser.permissions?.[key] ? '✓' : '✗'} {label}
                  </Tag>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default UserManagement;
