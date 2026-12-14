import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  Tag,
  Modal,
  Form,
  message,
  Space,
  Input,
  Select,
  Tooltip,
  Popconfirm,
  Pagination,
  Avatar,
} from 'antd';
import {
  EditOutlined,
  EyeOutlined,
  DeleteOutlined,
  PlusOutlined,
  UserOutlined,
  SearchOutlined,
  ReloadOutlined,
  MessageOutlined,
  FileImageOutlined,
  FileOutlined,
  LinkOutlined,
  SoundOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import apiService from '../services/api';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import StatusBadge from '../components/portal/StatusBadge';
import {
  type MessageBodyKind,
  getRenderableBodyUrl,
  getImageSourceFromBody,
  getMessageBodyKind,
  getTextPreview,
  getUrlFileName,
  getUrlDisplayLabel,
  normalizeMessageBody,
  resolveMessageBodyKind,
} from '../utils/messageBody';

const { Option } = Select;
const { TextArea } = Input;

interface Contact {
  id: number;
  tenantId: number;
  userId: number; // WhatsApp user ID
  externalId: string;
  displayName: string;
  phoneNumber: string;
  email: string;
  tags: string;
  locale: string;
  notes: string;
  lastSeenAt: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  avatar?: string;
  lastMessage: string;
  lastMessageTime: string | null;
  previewMessageId?: string;
  previewTimestamp?: number;
  hasChat?: boolean; // WhatsApp has chat history
  server?: string; // Contact server type
}

const ContactManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const navigate = useNavigate();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(false);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [tenantFilter, setTenantFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [resolvedBodyKinds, setResolvedBodyKinds] = useState<Record<string, MessageBodyKind>>({});

  useEffect(() => {
    loadContacts();
  }, [page, pageSize, debouncedSearchTerm, tenantFilter, filterUserId]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setPage(1);
      setDebouncedSearchTerm(searchTerm.trim());
    }, 350);

    return () => window.clearTimeout(timeoutId);
  }, [searchTerm]);

  const loadContacts = async (searchOverride?: string, pageOverride?: number) => {
    try {
      setLoading(true);
      const effectiveSearch = searchOverride ?? debouncedSearchTerm;
      const response = await apiService.getContacts(
        pageOverride ?? page,
        pageSize,
        tenantFilter || undefined,
        effectiveSearch || undefined,
        filterUserId || undefined
      );

      setContacts(response.data);
      setTotal(response.pagination.total);
    } catch (error: any) {
      console.error('❌ Failed to load contacts:', error);
      message.error(error.message || 'Failed to load contacts');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateContact = async (values: any) => {
    try {
      await apiService.createContact({
        ...values,
        tenantId: values.tenantId || 1,
        externalId: values.externalId,
        displayName: values.displayName,
        phoneNumber: values.phoneNumber,
        email: values.email || '',
        tags: values.tags || '',
        locale: values.locale || 'en',
        notes: values.notes || '',
        isActive: values.isActive !== false,
      });
      message.success('Contact created successfully');
      setCreateModalVisible(false);
      createForm.resetFields();
      loadContacts();
    } catch (error: any) {
      console.error('❌ Failed to create contact:', error);
      message.error(error.message || 'Failed to create contact');
    }
  };

  const handleUpdateContact = async (values: any) => {
    if (!selectedContact) return;

    try {
      await apiService.updateContact(selectedContact.id.toString(), {
        displayName: values.displayName,
        phoneNumber: values.phoneNumber,
        email: values.email || '',
        tags: values.tags || '',
        locale: values.locale || 'en',
        notes: values.notes || '',
        isActive: values.isActive,
      });
      message.success('Contact updated successfully');
      setEditModalVisible(false);
      setSelectedContact(null);
      editForm.resetFields();
      loadContacts();
    } catch (error: any) {
      console.error('❌ Failed to update contact:', error);
      message.error(error.message || 'Failed to update contact');
    }
  };

  const handleDeleteContact = async (id: number) => {
    try {
      await apiService.deleteContact(id.toString());
      message.success('Contact deleted successfully');
      loadContacts();
    } catch (error: any) {
      console.error('❌ Failed to delete contact:', error);
      message.error(error.message || 'Failed to delete contact');
    }
  };

  const handleSearch = () => {
    const trimmedSearch = searchTerm.trim();
    setPage(1);
    setDebouncedSearchTerm(trimmedSearch);
    loadContacts(trimmedSearch, 1);
  };

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchTerm(e.target.value);
  };

  const handleRefresh = () => {
    loadContacts();
  };

  const handleViewChat = (contact: Contact) => {
    const params = new URLSearchParams({
      contactName: contact.displayName || contact.externalId,
      contactId: String(contact.id),
    });
    if (contact.previewTimestamp) {
      params.set('previewTimestamp', String(contact.previewTimestamp));
    } else if (contact.lastMessageTime) {
      const previewTimestamp = new Date(contact.lastMessageTime).getTime();
      if (!Number.isNaN(previewTimestamp)) {
        params.set('previewTimestamp', String(previewTimestamp));
      }
    }
    if (contact.previewMessageId) {
      params.set('previewMessageId', contact.previewMessageId);
    }
    const chatUrl = `/chat/${contact.userId}/${contact.externalId}?${params.toString()}`;
    console.log('🔍 Contact Debug: Navigating to chat', {
      contact,
      externalId: contact.externalId,
      userId: contact.userId,
      tenantId: contact.tenantId,
      chatUrl
    });
    navigate(chatUrl);
  };

  const renderLastMessageBody = (body?: string | null) => {
    const value = normalizeMessageBody(body);
    const kind = resolvedBodyKinds[value] || getMessageBodyKind(value);

    if (kind === 'image') {
      const src = getImageSourceFromBody(value) || getRenderableBodyUrl(value);
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <img
            src={src}
            alt="Last message image"
            style={{
              width: 42,
              height: 42,
              borderRadius: 10,
              objectFit: 'cover',
              border: '1px solid var(--portal-border)',
              background: 'var(--portal-canvas-soft)',
            }}
            loading="lazy"
          />
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--portal-text-muted)' }}>
            <FileImageOutlined />
            Image
          </span>
        </div>
      );
    }

    if (kind === 'url') {
      return (
        <a
          href={getRenderableBodyUrl(value) || value}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => event.stopPropagation()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            maxWidth: 260,
            color: 'var(--portal-primary)',
            textDecoration: 'none',
            wordBreak: 'break-all',
          }}
          title={value}
        >
          <LinkOutlined style={{ flexShrink: 0 }} />
          <span>{getUrlDisplayLabel(value)}</span>
        </a>
      );
    }

    if (kind === 'video' || kind === 'audio' || kind === 'document') {
      const icon = kind === 'video'
        ? <VideoCameraOutlined />
        : kind === 'audio'
          ? <SoundOutlined />
          : <FileOutlined />;
      const label = kind === 'document' ? getUrlFileName(value) : getUrlDisplayLabel(value);
      const typeLabel = kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'Document';

      return (
        <a
          href={getRenderableBodyUrl(value) || value}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => event.stopPropagation()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            maxWidth: 280,
            color: 'var(--portal-text)',
            textDecoration: 'none',
          }}
          title={value}
        >
          <span style={{ color: 'var(--portal-text-muted)', flexShrink: 0 }}>{icon}</span>
          <span style={{ minWidth: 0 }}>
            <span style={{ display: 'block', fontWeight: 600 }}>{typeLabel}</span>
            <span style={{ display: 'block', color: 'var(--portal-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {label}
            </span>
          </span>
        </a>
      );
    }

    return <span>{getTextPreview(value, 120)}</span>;
  };

  useEffect(() => {
    const candidates = Array.from(new Set(
      contacts
        .map((contact) => normalizeMessageBody(contact.lastMessage))
        .filter((body) => body && getMessageBodyKind(body) === 'url' && !resolvedBodyKinds[body])
    ));
    if (candidates.length === 0) return;

    const controller = new AbortController();
    candidates.forEach((body) => {
      resolveMessageBodyKind(body, controller.signal).then((kind) => {
        if (controller.signal.aborted) return;
        setResolvedBodyKinds((prev) => {
          if (prev[body]) return prev;
          return { ...prev, [body]: kind };
        });
      });
    });

    return () => controller.abort();
  }, [contacts, resolvedBodyKinds]);

  const openEditModal = (contact: Contact) => {
    setSelectedContact(contact);
    editForm.setFieldsValue({
      displayName: contact.displayName,
      phoneNumber: contact.phoneNumber,
      email: contact.email,
      tags: contact.tags,
      locale: contact.locale,
      notes: contact.notes,
      isActive: contact.isActive,
    });
    setEditModalVisible(true);
  };

  const openViewModal = (contact: Contact) => {
    setSelectedContact(contact);
    setViewModalVisible(true);
  };

  const renderContactStatus = (contact: Contact) => (
    <StatusBadge label={contact.isActive ? 'Active' : 'Inactive'} tone={contact.isActive ? 'success' : 'danger'} />
  );

  const renderContactAvatar = (contact: Contact, size = 40) => (
    <Avatar
      size={size}
      src={contact.avatar || undefined}
      icon={<UserOutlined />}
      style={{ backgroundColor: contact.avatar ? undefined : '#25D366' }}
    />
  );

  const renderContactActions = (record: Contact) => (
    <Space>
      {/* 只有有聊天记录的contact才显示View Chat按钮 */}
      {record.hasChat && (
        <Tooltip title="View Chat">
          <Button
            type="text"
            icon={<MessageOutlined />}
            onClick={() => handleViewChat(record)}
            style={{ color: '#25D366' }}
          />
        </Tooltip>
      )}
      <Tooltip title="View Details">
        <Button
          type="text"
          icon={<EyeOutlined />}
          onClick={() => openViewModal(record)}
        />
      </Tooltip>
      <Tooltip title="Edit Contact">
        <Button
          type="text"
          icon={<EditOutlined />}
          onClick={() => openEditModal(record)}
        />
      </Tooltip>
      <Popconfirm
        title="Are you sure you want to delete this contact?"
        onConfirm={() => handleDeleteContact(record.id)}
        okText="Yes"
        cancelText="No"
      >
        <Tooltip title="Delete Contact">
          <Button
            type="text"
            icon={<DeleteOutlined />}
            danger
          />
        </Tooltip>
      </Popconfirm>
    </Space>
  );

  const columns = [
    {
      title: 'Contact',
      key: 'contact',
      render: (record: Contact) => (
        <Space>
          {renderContactAvatar(record)}
          <div>
            <div style={{ fontWeight: 'bold' }}>{record.displayName || record.externalId}</div>
            <div style={{ fontSize: '12px', color: '#666' }}>
              📱 {record.phoneNumber || record.externalId}
            </div>
          </div>
        </Space>
      ),
    },
    {
      title: 'Contact Info',
      key: 'contactInfo',
      render: (record: Contact) => (
        <div>
          <div><strong>Email:</strong> {record.email || 'N/A'}</div>
          <div><strong>External ID:</strong> {record.externalId}</div>
          <div><strong>Tenant:</strong> {record.tenantId}</div>
          <div style={{ marginTop: '4px' }}>
            <strong>Chat History:</strong>{' '}
            {record.hasChat ? (
              <Tag color="green" style={{ fontSize: 12 }}>
                <MessageOutlined style={{ marginRight: '4px' }} />
                Available
              </Tag>
            ) : (
              <Tag color="default" style={{ fontSize: 12 }}>
                No History
              </Tag>
            )}
          </div>
        </div>
      ),
    },
    {
      title: 'Last Message',
      key: 'lastMessage',
      render: (record: Contact) => (
        <div>
          {record.lastMessage ? (
            <>
              <div style={{ fontSize: '12px', color: 'var(--portal-text)' }}>
                {renderLastMessageBody(record.lastMessage)}
              </div>
              {record.lastMessageTime && (
                <div style={{ fontSize: '10px', color: 'var(--portal-text-muted)', marginTop: '4px' }}>
                  🕐 {new Date(record.lastMessageTime).toLocaleString()}
                </div>
              )}
            </>
          ) : (
            <div style={{ color: '#999', fontStyle: 'italic' }}>No messages</div>
          )}
        </div>
      ),
    },
    {
      title: 'Tags',
      dataIndex: 'tags',
      key: 'tags',
      render: (tags: string) => (
        <div>
          {tags ? tags.split(',').filter(tag => tag.trim()).map(tag => (
            <Tag key={tag.trim()}>{tag.trim()}</Tag>
          )) : '-'}
        </div>
      ),
    },
    {
      title: 'Status',
      key: 'status',
      render: (record: Contact) => (
        <div>
          {renderContactStatus(record)}
          <div style={{ marginTop: '4px' }}>
            <Tag color={record.locale === 'en' ? 'blue' : 'green'} style={{ fontSize: '10px' }}>
              {record.locale?.toUpperCase() || 'N/A'}
            </Tag>
          </div>
        </div>
      ),
    },
    {
      title: 'Actions',
      key: 'actions',
      render: renderContactActions,
    },
  ];

  const filterControls = (
    <Space wrap>
      <Input
        placeholder="Search contacts (by name, phone, email, user...)"
        value={searchTerm}
        onChange={handleSearchChange}
        onPressEnter={handleSearch}
        suffix={<Button type="text" icon={<SearchOutlined />} onClick={handleSearch} />}
        allowClear
        style={{ width: 320 }}
      />
      <Input
        placeholder="Tenant ID"
        value={tenantFilter}
        onChange={(e) => setTenantFilter(e.target.value)}
        style={{ width: 160 }}
      />
      <Select
        value={pageSize}
        onChange={(value) => setPageSize(value)}
        style={{ width: 140 }}
      >
        <Option value={10}>10 per page</Option>
        <Option value={20}>20 per page</Option>
        <Option value={50}>50 per page</Option>
      </Select>
    </Space>
  );

  const toolbarActions = (
    <>
      <Button icon={<ReloadOutlined />} onClick={handleRefresh}>
        Refresh
      </Button>
      <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateModalVisible(true)}>
        Create Contact
      </Button>
    </>
  );

  const renderMobileCard = (record: Contact) => (
    <Space align="start">
      {renderContactAvatar(record)}
      <div>
        <strong>{record.displayName || record.externalId}</strong>
        <div>Phone: {record.phoneNumber || record.externalId}</div>
        <div>Email: {record.email || 'N/A'}</div>
        {renderContactStatus(record)}
        <div style={{ marginTop: 8 }}>{renderContactActions(record)}</div>
      </div>
    </Space>
  );

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="Workspace"
        title="Customers"
        description="Search and manage tenant contacts."
        scopeLabel="Tenant scoped"
      />
      <FilterToolbar controls={filterControls} actions={toolbarActions} />
      <DataTableFrame
        columns={columns}
        dataSource={contacts}
        rowKey="id"
        loading={loading}
        pagination={false}
        scroll={{ x: 1400 }}
        size="middle"
        mobileCard={renderMobileCard}
      />
      <div className="portal-pagination-footer">
        <span>
          Showing {contacts.length ? ((page - 1) * pageSize) + 1 : 0}-{Math.min(page * pageSize, total)} of {total} contacts
        </span>
        <Pagination
          current={page}
          pageSize={pageSize}
          total={total}
          onChange={(newPage) => setPage(newPage)}
          showSizeChanger={false}
          showQuickJumper
          showTotal={(total, range) =>
            `${range[0]}-${range[1]} of ${total} contacts`
          }
        />
      </div>

      {/* Create Contact Modal */}
      <Modal
        title="Create Contact"
        open={createModalVisible}
        onCancel={() => {
          setCreateModalVisible(false);
          createForm.resetFields();
        }}
        onOk={() => createForm.submit()}
        width={600}
      >
        <Form
          form={createForm}
          layout="vertical"
          onFinish={handleCreateContact}
        >
          <Form.Item
            name="tenantId"
            label="Tenant ID"
            rules={[{ required: true, message: 'Please enter tenant ID' }]}
            initialValue={1}
          >
            <Input type="number" placeholder="Enter tenant ID" />
          </Form.Item>
          <Form.Item
            name="externalId"
            label="External ID"
            rules={[{ required: true, message: 'Please enter external ID' }]}
          >
            <Input placeholder="Enter external ID" />
          </Form.Item>
          <Form.Item
            name="displayName"
            label="Display Name"
            rules={[{ required: true, message: 'Please enter display name' }]}
          >
            <Input placeholder="Enter display name" />
          </Form.Item>
          <Form.Item
            name="phoneNumber"
            label="Phone Number"
            rules={[{ required: true, message: 'Please enter phone number' }]}
          >
            <Input placeholder="Enter phone number" />
          </Form.Item>
          <Form.Item
            name="email"
            label="Email"
            rules={[
              { type: 'email', message: 'Please enter a valid email' }
            ]}
          >
            <Input placeholder="Enter email" />
          </Form.Item>
          <Form.Item
            name="tags"
            label="Tags"
          >
            <Input placeholder="Enter tags separated by commas" />
          </Form.Item>
          <Form.Item
            name="locale"
            label="Locale"
            initialValue="en"
          >
            <Select>
              <Option value="en">English</Option>
              <Option value="zh">中文</Option>
              <Option value="es">Español</Option>
              <Option value="fr">Français</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="notes"
            label="Notes"
          >
            <TextArea rows={3} placeholder="Enter notes" />
          </Form.Item>
          <Form.Item
            name="isActive"
            label="Status"
            initialValue={true}
          >
            <Select>
              <Option value={true}>Active</Option>
              <Option value={false}>Inactive</Option>
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      {/* Edit Contact Modal */}
      <Modal
        title="Edit Contact"
        open={editModalVisible}
        onCancel={() => {
          setEditModalVisible(false);
          setSelectedContact(null);
          editForm.resetFields();
        }}
        onOk={() => editForm.submit()}
        width={600}
      >
        <Form
          form={editForm}
          layout="vertical"
          onFinish={handleUpdateContact}
        >
          <Form.Item
            name="displayName"
            label="Display Name"
            rules={[{ required: true, message: 'Please enter display name' }]}
          >
            <Input placeholder="Enter display name" />
          </Form.Item>
          <Form.Item
            name="phoneNumber"
            label="Phone Number"
            rules={[{ required: true, message: 'Please enter phone number' }]}
          >
            <Input placeholder="Enter phone number" />
          </Form.Item>
          <Form.Item
            name="email"
            label="Email"
            rules={[
              { type: 'email', message: 'Please enter a valid email' }
            ]}
          >
            <Input placeholder="Enter email" />
          </Form.Item>
          <Form.Item
            name="tags"
            label="Tags"
          >
            <Input placeholder="Enter tags separated by commas" />
          </Form.Item>
          <Form.Item
            name="locale"
            label="Locale"
          >
            <Select>
              <Option value="en">English</Option>
              <Option value="zh">中文</Option>
              <Option value="es">Español</Option>
              <Option value="fr">Français</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="notes"
            label="Notes"
          >
            <TextArea rows={3} placeholder="Enter notes" />
          </Form.Item>
          <Form.Item
            name="isActive"
            label="Status"
          >
            <Select>
              <Option value={true}>Active</Option>
              <Option value={false}>Inactive</Option>
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      {/* View Contact Modal */}
      <Modal
        title="Contact Details"
        open={viewModalVisible}
        onCancel={() => {
          setViewModalVisible(false);
          setSelectedContact(null);
        }}
        footer={null}
        width={800}
      >
        {selectedContact && (
          <div>
            <div style={{ marginBottom: '16px' }}>
              <strong>Basic Information</strong>
            </div>
            <div style={{ marginBottom: '24px', paddingLeft: '16px' }}>
              <p><strong>ID:</strong> {selectedContact.id}</p>
              <p><strong>Tenant ID:</strong> {selectedContact.tenantId}</p>
              <p><strong>External ID:</strong> {selectedContact.externalId}</p>
              <p><strong>Display Name:</strong> {selectedContact.displayName}</p>
              <p><strong>Phone:</strong> {selectedContact.phoneNumber}</p>
              <p><strong>Email:</strong> {selectedContact.email || 'N/A'}</p>
              <p><strong>Tags:</strong>
                <span style={{ marginLeft: '8px' }}>
                  {selectedContact.tags ? selectedContact.tags.split(',').filter(tag => tag.trim()).map(tag => (
                    <Tag key={tag.trim()}>{tag.trim()}</Tag>
                  )) : 'No tags'}
                </span>
              </p>
              <p><strong>Locale:</strong>
                <Tag color={selectedContact.locale === 'en' ? 'blue' : 'green'} style={{ marginLeft: '8px' }}>
                  {selectedContact.locale.toUpperCase()}
                </Tag>
              </p>
              <p><strong>Status:</strong>
                <Tag color={selectedContact.isActive ? 'green' : 'red'} style={{ marginLeft: '8px' }}>
                  {selectedContact.isActive ? 'Active' : 'Inactive'}
                </Tag>
              </p>
              <p><strong>Notes:</strong> {selectedContact.notes || 'No notes'}</p>
              <p><strong>Last Seen:</strong> {selectedContact.lastSeenAt ? new Date(selectedContact.lastSeenAt).toLocaleString() : 'Never'}</p>
              <p><strong>Created At:</strong> {new Date(selectedContact.createdAt).toLocaleString()}</p>
              <p><strong>Updated At:</strong> {new Date(selectedContact.updatedAt).toLocaleString()}</p>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default ContactManagement;
