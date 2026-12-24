import React, { useState } from 'react';
import { Descriptions, Input } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { SearchOutlined } from '@ant-design/icons';
import apiService, { type AdminSetting } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import InspectorDrawer from '../components/portal/InspectorDrawer';
import ListPagination from '../components/portal/ListPagination';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import TenantSelect from '../components/portal/TenantSelect';
import { useRecordList } from '../components/portal/useRecordList';

const valueText = (value: unknown, indent?: number) => {
  if (value === null || value === undefined) return '-';
  return typeof value === 'string' ? value : JSON.stringify(value, null, indent);
};

// Settings are written by the WAPro extension (per WhatsApp user) and synced to the server.
// The admin API exposes them read-only: GET /admin/settings (paginated, tenant-scoped).
const SettingsManagement: React.FC = () => {
  const { isSuperAdmin, hasPermission } = useAuth();
  const t = useT();
  const format = useFormat();
  const list = useRecordList<AdminSetting>(({ page, pageSize, search, tenantId }) =>
    apiService.getAdminSettings(page, pageSize, { search, tenantId: tenantId ? Number(tenantId) : undefined }));
  const [viewing, setViewing] = useState<AdminSetting | null>(null);

  const workspaceOf = (setting: AdminSetting) => setting.tenantName || `#${setting.tenantId}`;
  const userOf = (setting: AdminSetting) => setting.userEmail || `#${setting.userId}`;

  const renderKey = (setting: AdminSetting) => (
    <button type="button" className="portal-record__title portal-code" onClick={() => setViewing(setting)}>{setting.key}</button>
  );

  const renderValue = (setting: AdminSetting) => (
    <span className="portal-record__meta portal-clamp">{valueText(setting.value).slice(0, 200)}</span>
  );

  const renderActions = (setting: AdminSetting) => (
    <RowActions name={setting.key} actions={[{ key: 'view', label: t('common.details'), onClick: () => setViewing(setting) }]} />
  );

  const columns: ColumnsType<AdminSetting> = [
    { title: t('settings.key'), key: 'key', render: (_, setting) => renderKey(setting) },
    { title: t('settings.value'), key: 'value', render: (_, setting) => renderValue(setting) },
    {
      title: t(isSuperAdmin ? 'common.workspace' : 'common.whatsappUser'),
      key: 'owner',
      render: (_, setting) => (isSuperAdmin ? (
        <span className="portal-record__text">
          <span>{workspaceOf(setting)}</span>
          <span className="portal-record__meta">{userOf(setting)}</span>
        </span>
      ) : userOf(setting)),
    },
    { title: t('common.updatedAt'), key: 'updatedAt', render: (_, setting) => format.dateTime(setting.updatedAt) },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 100, render: (_, setting) => renderActions(setting) },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader title={t('nav.settings')} description={t('settings.help')} />
      <FilterToolbar
        controls={(
          <>
            <Input
              className="portal-filter-toolbar__search"
              prefix={<SearchOutlined />}
              placeholder={t('settings.search')}
              aria-label={t('settings.search')}
              value={list.searchTerm}
              onChange={(event) => list.setSearchTerm(event.target.value)}
              onPressEnter={list.searchNow}
              allowClear
            />
            {isSuperAdmin && hasPermission('tenants:list') && <TenantSelect value={list.tenantId} onChange={list.setTenantId} />}
          </>
        )}
        actions={<RefreshButton onClick={list.reload} loading={list.loading} />}
      />
      <DataTableFrame
        rowKey={(setting) => `${setting.tenantId}:${setting.userId}:${setting.key}`}
        columns={columns}
        dataSource={list.rows}
        loading={list.loading}
        failed={list.failed}
        pagination={false}
        mobileCard={(setting: AdminSetting) => (
          <>
            {renderKey(setting)}
            {renderValue(setting)}
            <span className="portal-record__meta">{isSuperAdmin ? `${workspaceOf(setting)} · ` : ''}{userOf(setting)}</span>
          </>
        )}
      />
      <ListPagination page={list.page} pageSize={list.pageSize} total={list.total} onChange={list.setPaging} />

      <InspectorDrawer title={viewing?.key || ''} open={viewing !== null} onClose={() => setViewing(null)}>
        {viewing && (
          <Descriptions
            column={1}
            size="small"
            className="portal-details"
            items={[
              { key: 'workspace', label: t('common.workspace'), children: workspaceOf(viewing) },
              { key: 'user', label: t('common.whatsappUser'), children: userOf(viewing) },
              { key: 'updated', label: t('common.updatedAt'), children: format.dateTime(viewing.updatedAt) },
              { key: 'value', label: t('settings.value'), children: <span className="portal-pre portal-code">{valueText(viewing.value, 2)}</span> },
            ]}
          />
        )}
      </InspectorDrawer>
    </div>
  );
};

export default SettingsManagement;
