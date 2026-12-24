import React, { useState } from 'react';
import { App, Button, Descriptions } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import { useErrorText } from '../i18n/errorText';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import InspectorDrawer from '../components/portal/InspectorDrawer';
import ListPagination from '../components/portal/ListPagination';
import PagedSelect, { type OptionPage } from '../components/portal/PagedSelect';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';
import { useRecordList } from '../components/portal/useRecordList';
import { deviceName } from '../utils/device';

interface Session {
  id: number;
  adminUserId: number;
  ipAddress?: string;
  userAgent?: string;
  expiresAt: string;
  isActive: boolean;
  createdAt: string;
  adminUser?: { username: string; displayName?: string; email: string };
}

const loadAdmins = async (page: number): Promise<OptionPage> => {
  const { data } = await apiService.getAdminUsers(page, 100);
  return {
    options: (data || []).map((admin: { id: number; username: string; displayName?: string; email: string }) => ({
      value: String(admin.id),
      label: admin.displayName || admin.username,
      detail: admin.email,
    })),
    hasMore: (data || []).length >= 100,
  };
};

const nameOf = (session: Session) =>
  session.adminUser?.displayName || session.adminUser?.username || `#${session.adminUserId}`;

const SessionManagement: React.FC = () => {
  const { hasPermission } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const format = useFormat();
  const { message, modal } = App.useApp();
  const [adminId, setAdminId] = useState<string | null>(null);
  const list = useRecordList<Session>(
    ({ page, pageSize }) => apiService.getSessions(page, pageSize, adminId || undefined),
    adminId || '',
  );
  const [viewing, setViewing] = useState<Session | null>(null);

  const run = async (change: () => Promise<unknown>, done: string, reload: () => unknown = list.reload) => {
    try {
      await change();
      message.success(done);
      reload();
    } catch (error) {
      message.error(errorText(error, 'common.saveFailed'));
    }
  };

  const askCleanup = () => modal.confirm({
    title: t('sessions.cleanup.title'),
    content: t('sessions.cleanup.help'),
    okText: t('sessions.cleanup'),
    cancelText: t('common.cancel'),
    onOk: () => run(() => apiService.cleanupExpiredSessions(), t('common.deleted')),
  });

  const isExpired = (session: Session) => new Date(session.expiresAt).getTime() < Date.now();

  const renderStatus = (session: Session) => {
    if (!session.isActive) return <StatusBadge label={t('sessions.ended')} />;
    return isExpired(session)
      ? <StatusBadge label={t('sessions.expired')} tone="warning" />
      : <StatusBadge label={t('sessions.signedIn')} tone="success" />;
  };

  const renderName = (session: Session) => (
    <span className="portal-record__text">
      <button type="button" className="portal-record__title" onClick={() => setViewing(session)}>{nameOf(session)}</button>
      <span className="portal-record__meta">{session.adminUser?.email}</span>
    </span>
  );

  const deviceOf = (session: Session) => deviceName(session.userAgent) || t('sessions.unknownDevice');

  const renderActions = (session: Session) => (
    <RowActions
      name={nameOf(session)}
      actions={[
        session.isActive && !isExpired(session) && hasPermission('sessions:deactivate') && {
          key: 'end',
          label: t('sessions.end'),
          danger: true,
          confirm: { title: t('sessions.end.title', { name: nameOf(session) }), description: t('sessions.end.help') },
          onClick: () => run(() => apiService.deactivateSession(String(session.id)), t('common.saved')),
        },
        { key: 'view', label: t('common.details'), onClick: () => setViewing(session) },
        hasPermission('sessions:deactivate_user') && {
          key: 'end-all',
          label: t('sessions.endAll'),
          danger: true,
          confirm: { title: t('sessions.endAll.title', { name: nameOf(session) }), description: t('sessions.endAll.help') },
          onClick: () => run(() => apiService.deactivateUserSessions(String(session.adminUserId)), t('common.saved')),
        },
        hasPermission('sessions:delete') && {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('sessions.delete.title', { name: nameOf(session) }), description: t('common.cannotUndo') },
          onClick: () => run(() => apiService.deleteSession(String(session.id)), t('common.deleted'), list.reload),
        },
      ]}
    />
  );

  const columns: ColumnsType<Session> = [
    { title: t('admins.admin'), key: 'admin', render: (_, session) => renderName(session) },
    { title: t('sessions.device'), key: 'device', render: (_, session) => deviceOf(session) },
    { title: t('sessions.ip'), key: 'ip', render: (_, session) => session.ipAddress || '-' },
    { title: t('sessions.signedInAt'), key: 'createdAt', render: (_, session) => format.dateTime(session.createdAt) },
    { title: t('sessions.expiresAt'), key: 'expiresAt', render: (_, session) => format.dateTime(session.expiresAt) },
    { title: t('common.status'), key: 'status', render: (_, session) => renderStatus(session) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 160, render: (_, session) => renderActions(session) },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.sessions')}
        description={t('sessions.help')}
        actions={hasPermission('sessions:cleanup') && <Button onClick={askCleanup}>{t('sessions.cleanup')}</Button>}
      />
      <FilterToolbar
        controls={hasPermission('admin_users:list') && (
          <PagedSelect loadPage={loadAdmins} value={adminId} onChange={value => setAdminId(value)} placeholder={t('sessions.allAdmins')} />
        )}
        actions={<RefreshButton onClick={list.reload} loading={list.loading} />}
      />
      <DataTableFrame
        rowKey="id"
        columns={columns}
        dataSource={list.rows}
        loading={list.loading}
        failed={list.failed}
        pagination={false}
        mobileCard={(session: Session) => (
          <>
            <div className="portal-card-row">{renderName(session)}{renderStatus(session)}</div>
            <div className="portal-card-row">
              <span className="portal-record__text">
                <span className="portal-record__meta">{deviceOf(session)} · {session.ipAddress || '-'}</span>
                <span className="portal-record__meta">{format.dateTime(session.createdAt)}</span>
              </span>
              {renderActions(session)}
            </div>
          </>
        )}
      />
      <ListPagination page={list.page} pageSize={list.pageSize} total={list.total} onChange={list.setPaging} />

      <InspectorDrawer title={viewing ? nameOf(viewing) : ''} open={viewing !== null} onClose={() => setViewing(null)}>
        {viewing && (
          <Descriptions
            column={1}
            size="small"
            className="portal-details"
            items={[
              { key: 'status', label: t('common.status'), children: renderStatus(viewing) },
              { key: 'email', label: t('common.email'), children: viewing.adminUser?.email || '-' },
              { key: 'device', label: t('sessions.device'), children: deviceOf(viewing) },
              { key: 'ip', label: t('sessions.ip'), children: viewing.ipAddress || '-' },
              { key: 'created', label: t('sessions.signedInAt'), children: format.dateTime(viewing.createdAt) },
              { key: 'expires', label: t('sessions.expiresAt'), children: format.dateTime(viewing.expiresAt) },
              { key: 'agent', label: t('sessions.browserInfo'), children: <span className="portal-pre">{viewing.userAgent || '-'}</span> },
            ]}
          />
        )}
      </InspectorDrawer>
    </div>
  );
};

export default SessionManagement;
