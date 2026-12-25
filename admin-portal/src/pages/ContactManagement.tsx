import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Avatar, Button, Descriptions, Form, Input, Modal, Select, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  FileImageOutlined,
  FileOutlined,
  LinkOutlined,
  PlusOutlined,
  SearchOutlined,
  SoundOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import { useErrorText } from '../i18n/errorText';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import InspectorDrawer from '../components/portal/InspectorDrawer';
import ListPagination from '../components/portal/ListPagination';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';
import TenantSelect from '../components/portal/TenantSelect';
import { localeName, localeOptions } from '../config/locales';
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
import { messageDetails, messageTitle, messageTypeKind, readMessageContent } from '../utils/messageContent';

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
  /** Of a message without text, such as an image. */
  lastMessageType?: string;
  lastMessageTime: string | null;
  hasChat?: boolean; // WhatsApp has chat history
  server?: string; // Contact server type
}

interface ContactFormValues {
  tenantId?: string;
  externalId?: string;
  displayName: string;
  phoneNumber: string;
  email?: string;
  tags?: string;
  locale?: string;
  notes?: string;
  isActive?: boolean;
}

const splitTags = (tags?: string) => (tags || '').split(',').map(tag => tag.trim()).filter(Boolean);
const nameOf = (contact: Contact) => contact.displayName || contact.phoneNumber || contact.externalId;

const ContactManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const { hasPermission, isSuperAdmin, tenantScopeId } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const format = useFormat();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // null: closed, 'new': create, otherwise the contact being edited.
  const [editing, setEditing] = useState<Contact | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<Contact | null>(null);
  const [form] = Form.useForm<ContactFormValues>();
  const [searchTerm, setSearchTerm] = useState('');
  const [search, setSearch] = useState('');
  const [tenantFilter, setTenantFilter] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [resolvedBodyKinds, setResolvedBodyKinds] = useState<Record<string, MessageBodyKind>>({});
  const latestLoad = useRef(0);

  // A new filter starts again at page 1, also when the filter comes from the page around.
  const filterKey = `${search}|${tenantFilter ?? ''}|${filterUserId ?? ''}`;
  const [pagedFilter, setPagedFilter] = useState(filterKey);
  if (pagedFilter !== filterKey) {
    setPagedFilter(filterKey);
    setPage(1);
  }

  const loadContacts = useCallback(async () => {
    const current = ++latestLoad.current;
    setLoading(true);
    try {
      const response = await apiService.getContacts(
        page,
        pageSize,
        tenantFilter || undefined,
        search || undefined,
        filterUserId || undefined,
      );
      if (current !== latestLoad.current) return;
      const count = response.pagination.total;
      setFailed(false);
      setTotal(count);
      if (response.data.length === 0 && count > 0 && page > 1) {
        // The page has become empty, for example after a delete.
        setPage(Math.min(page - 1, Math.ceil(count / pageSize)));
        return;
      }
      setContacts(response.data);
    } catch (error) {
      if (current !== latestLoad.current) return;
      // The contacts of the filters before must not stay under the new ones.
      setContacts([]);
      setTotal(0);
      setFailed(true);
      message.error(errorText(error, 'common.loadFailed'));
    } finally {
      if (current === latestLoad.current) setLoading(false);
    }
  }, [errorText, filterUserId, message, page, pageSize, search, tenantFilter]);

  useEffect(() => {
    loadContacts();
    return () => { latestLoad.current += 1; };
  }, [loadContacts]);

  // After a save or delete, read the page that is open then.
  const reloadContacts = useRef(loadContacts);
  reloadContacts.current = loadContacts;

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setSearch(searchTerm.trim()), 350);
    return () => window.clearTimeout(timeoutId);
  }, [searchTerm]);

  const openEditor = (contact: Contact | 'new') => {
    form.resetFields();
    if (contact !== 'new') {
      form.setFieldsValue({
        displayName: contact.displayName,
        phoneNumber: contact.phoneNumber,
        email: contact.email,
        tags: contact.tags,
        locale: contact.locale,
        notes: contact.notes,
        isActive: contact.isActive,
      });
    }
    setEditing(contact);
  };

  const handleSave = async (values: ContactFormValues) => {
    if (!editing || saving) return;
    setSaving(true);
    const data = {
      displayName: values.displayName,
      phoneNumber: values.phoneNumber,
      email: values.email || '',
      tags: values.tags || '',
      locale: values.locale || 'en',
      notes: values.notes || '',
      isActive: values.isActive !== false,
    };
    try {
      if (editing === 'new') {
        await apiService.createContact({
          ...data,
          tenantId: isSuperAdmin ? Number(values.tenantId) : tenantScopeId,
          externalId: values.externalId,
        });
      } else {
        await apiService.updateContact(String(editing.id), data);
      }
      message.success(t('common.saved'));
      setEditing(null);
      reloadContacts.current();
    } catch (error) {
      message.error(errorText(error, 'common.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (contact: Contact) => {
    try {
      await apiService.deleteContact(String(contact.id));
      message.success(t('common.deleted'));
      reloadContacts.current();
    } catch (error) {
      message.error(errorText(error, 'common.deleteFailed'));
    }
  };

  const openChat = (contact: Contact) => {
    const params = new URLSearchParams({ contactName: nameOf(contact), contactId: String(contact.id) });
    navigate(`/chat/${contact.userId}/${contact.externalId}?${params.toString()}`);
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

  const renderLastMessage = (contact: Contact) => {
    const value = normalizeMessageBody(contact.lastMessage);
    if (!value && !contact.lastMessageType) return <span className="portal-record__meta">{t('contacts.noMessages')}</span>;
    const time = contact.lastMessageTime && (
      <span className="portal-record__meta">{format.dateTime(contact.lastMessageTime)}</span>
    );
    if (!value) {
      return (
        <span className="portal-record__text">
          <span>{t(`chat.kind.${messageTypeKind(contact.lastMessageType) || 'other'}`)}</span>
          {time}
        </span>
      );
    }

    const content = readMessageContent(value);
    if (content) {
      const summary = [messageTitle(content, t), messageDetails(content, t, format.dateTime)].filter(Boolean).join(' · ');
      return (
        <span className="portal-record__text">
          <span className="portal-clamp" title={summary}>{summary}</span>
          {time}
        </span>
      );
    }

    const kind = resolvedBodyKinds[value] || getMessageBodyKind(value);
    if (kind === 'image') {
      return (
        <div className="portal-record">
          <img
            className="portal-record__media"
            src={getImageSourceFromBody(value) || getRenderableBodyUrl(value)}
            alt=""
            loading="lazy"
          />
          <span className="portal-record__text">
            <span><FileImageOutlined /> {t('contacts.kind.image')}</span>
            {time}
          </span>
        </div>
      );
    }

    if (kind === 'url' || kind === 'video' || kind === 'audio' || kind === 'document') {
      const icon = { url: <LinkOutlined />, video: <VideoCameraOutlined />, audio: <SoundOutlined />, document: <FileOutlined /> }[kind];
      const label = kind === 'document' ? getUrlFileName(value) : getUrlDisplayLabel(value);
      return (
        <span className="portal-record__text">
          <a className="portal-clamp" href={getRenderableBodyUrl(value) || value} target="_blank" rel="noreferrer" title={value}>
            {icon} {kind === 'url' ? label : `${t(`contacts.kind.${kind}`)} · ${label}`}
          </a>
          {time}
        </span>
      );
    }

    return (
      <span className="portal-record__text">
        <span className="portal-clamp">{getTextPreview(value, 120)}</span>
        {time}
      </span>
    );
  };

  const renderStatus = (contact: Contact) => (
    <StatusBadge
      label={t(contact.isActive ? 'common.active' : 'common.inactive')}
      tone={contact.isActive ? 'success' : 'default'}
    />
  );

  const renderTags = (contact: Contact) => splitTags(contact.tags).map(tag => <Tag key={tag}>{tag}</Tag>);

  const renderContact = (contact: Contact) => (
    <div className="portal-record">
      <Avatar size={36} src={contact.avatar || undefined} className="portal-record__avatar">
        {nameOf(contact).slice(0, 1).toUpperCase()}
      </Avatar>
      <span className="portal-record__text">
        <button type="button" className="portal-record__title portal-clamp" title={nameOf(contact)} onClick={() => setViewing(contact)}>{nameOf(contact)}</button>
        <span className="portal-record__meta">{contact.phoneNumber || contact.externalId}</span>
      </span>
    </div>
  );

  const renderActions = (contact: Contact) => (
    <RowActions
      name={nameOf(contact)}
      actions={[
        contact.hasChat && { key: 'chat', label: t('contacts.openChat'), onClick: () => openChat(contact) },
        !contact.hasChat && { key: 'view', label: t('common.details'), onClick: () => setViewing(contact) },
        contact.hasChat && { key: 'view-more', label: t('common.details'), onClick: () => setViewing(contact) },
        hasPermission('contacts:update') && { key: 'edit', label: t('common.edit'), onClick: () => openEditor(contact) },
        hasPermission('contacts:delete') && {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('common.deleteTitle', { name: nameOf(contact) }), description: t('common.cannotUndo') },
          onClick: () => handleDelete(contact),
        },
      ]}
    />
  );

  const columns: ColumnsType<Contact> = [
    { title: t('contacts.contact'), key: 'contact', render: (_, record) => renderContact(record) },
    { title: t('contacts.lastMessage'), key: 'lastMessage', render: (_, record) => renderLastMessage(record) },
    { title: t('nav.user-customTags'), key: 'tags', render: (_, record) => renderTags(record) },
    { title: t('common.status'), key: 'status', render: (_, record) => renderStatus(record) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 140, render: (_, record) => renderActions(record) },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.user-contacts')}
        description={t('contacts.help')}
        actions={hasPermission('contacts:create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor('new')}>{t('contacts.create')}</Button>
        )}
      />
      <FilterToolbar
        controls={(
          <>
            <Input
              className="portal-filter-toolbar__search"
              prefix={<SearchOutlined />}
              placeholder={t('contacts.search')}
              aria-label={t('contacts.search')}
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              onPressEnter={() => setSearch(searchTerm.trim())}
              allowClear
            />
            {isSuperAdmin && <TenantSelect value={tenantFilter} onChange={setTenantFilter} />}
          </>
        )}
        actions={<RefreshButton onClick={loadContacts} loading={loading} />}
      />
      <DataTableFrame
        columns={columns}
        dataSource={contacts}
        failed={failed}
        rowKey="id"
        loading={loading}
        pagination={false}
        mobileCard={(record) => (
          <>
            <div className="portal-card-row">{renderContact(record)}{renderStatus(record)}</div>
            {renderLastMessage(record)}
            <div className="portal-card-row"><span>{renderTags(record)}</span>{renderActions(record)}</div>
          </>
        )}
      />
      <ListPagination
        page={page}
        pageSize={pageSize}
        total={total}
        onChange={(nextPage, nextSize) => { setPage(nextPage); setPageSize(nextSize); }}
      />

      <Modal
        title={t(editing === 'new' ? 'contacts.create' : 'contacts.edit')}
        open={editing !== null}
        onCancel={() => setEditing(null)}
        onOk={() => form.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        forceRender
      >
        <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ locale: 'en', isActive: true }}>
          {editing === 'new' && (
            <>
              {isSuperAdmin && (
                <Form.Item name="tenantId" label={t('common.workspace')} rules={[{ required: true, message: t('common.required') }]}>
                  <TenantSelect placeholder={t('common.chooseWorkspace')} />
                </Form.Item>
              )}
              <Form.Item
                name="externalId"
                label="WhatsApp ID"
                extra={t('contacts.externalId.help')}
                rules={[{ required: true, message: t('common.required') }]}
              >
                <Input placeholder="6580001111@c.us" />
              </Form.Item>
            </>
          )}
          <Form.Item name="displayName" label={t('common.name')} rules={[{ required: true, message: t('common.required') }]}>
            <Input />
          </Form.Item>
          <Form.Item name="phoneNumber" label={t('common.phone')} rules={[{ required: true, message: t('common.required') }]}>
            <Input />
          </Form.Item>
          <Form.Item name="email" label={t('common.email')} rules={[{ type: 'email', message: t('common.emailInvalid') }]}>
            <Input />
          </Form.Item>
          <Form.Item name="tags" label={t('nav.user-customTags')} extra={t('contacts.tags.help')}>
            <Input />
          </Form.Item>
          <Form.Item name="locale" label={t('common.language')}>
            <Select options={localeOptions} />
          </Form.Item>
          <Form.Item name="notes" label={t('common.notes')}>
            <TextArea rows={3} />
          </Form.Item>
          <Form.Item name="isActive" label={t('common.status')}>
            <Select options={[{ value: true, label: t('common.active') }, { value: false, label: t('common.inactive') }]} />
          </Form.Item>
        </Form>
      </Modal>

      <InspectorDrawer title={viewing ? nameOf(viewing) : ''} open={viewing !== null} onClose={() => setViewing(null)}>
        {viewing && (
          <Descriptions
            column={1}
            size="small"
            className="portal-details"
            items={[
              { key: 'phone', label: t('common.phone'), children: viewing.phoneNumber || '-' },
              { key: 'email', label: t('common.email'), children: viewing.email || '-' },
              { key: 'tags', label: t('nav.user-customTags'), children: splitTags(viewing.tags).length ? <span>{renderTags(viewing)}</span> : '-' },
              { key: 'status', label: t('common.status'), children: renderStatus(viewing) },
              { key: 'locale', label: t('common.language'), children: localeName(viewing.locale) },
              { key: 'notes', label: t('common.notes'), children: viewing.notes || '-' },
              { key: 'seen', label: t('contacts.lastSeen'), children: format.dateTime(viewing.lastSeenAt) },
              { key: 'created', label: t('common.createdAt'), children: format.dateTime(viewing.createdAt) },
              { key: 'updated', label: t('common.updatedAt'), children: format.dateTime(viewing.updatedAt) },
              { key: 'externalId', label: 'WhatsApp ID', children: <span className="portal-code">{viewing.externalId}</span> },
              ...(isSuperAdmin ? [{ key: 'tenant', label: t('common.workspaceId'), children: viewing.tenantId }] : []),
              { key: 'id', label: 'ID', children: viewing.id },
            ]}
          />
        )}
      </InspectorDrawer>
    </div>
  );
};

export default ContactManagement;
