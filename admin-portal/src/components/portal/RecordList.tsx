import React, { useState } from 'react';
import { App, Descriptions, Input } from 'antd';
import type { DescriptionsProps } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { SearchOutlined } from '@ant-design/icons';
import { useAuth } from '../../contexts/AuthContext';
import { useFormat, useT } from '../../i18n/useT';
import DataTableFrame from './DataTableFrame';
import FilterToolbar from './FilterToolbar';
import InspectorDrawer from './InspectorDrawer';
import ListPagination from './ListPagination';
import PageHeader from './PageHeader';
import RefreshButton from './RefreshButton';
import RowActions from './RowActions';
import TenantSelect from './TenantSelect';
import type { RecordListState } from './useRecordList';

/** What every synced record has. Not every route adds the names. */
export interface SyncedRecord {
  tenantId: number;
  userId: number;
  tenantName?: string;
  userEmail?: string;
  createdAt: string;
  updatedAt: string;
}

interface RecordListProps<T extends SyncedRecord> {
  list: RecordListState<T>;
  rowKey: keyof T & string;
  title: string;
  description: string;
  /** Leave out when the route has no search. */
  searchLabel?: string;
  filters?: React.ReactNode;
  pageActions?: React.ReactNode;
  /** Name of a record: title of its drawer, card and delete question. */
  nameOf: (record: T) => string;
  nameTitle: string;
  /** Second line below the name. */
  meta?: (record: T) => React.ReactNode;
  status?: (record: T) => React.ReactNode;
  columns: ColumnsType<T>;
  /** More content of the card on small screens. */
  card?: (record: T) => React.ReactNode;
  details: (record: T) => NonNullable<DescriptionsProps['items']>;
  onEdit?: (record: T) => void;
  /** Leave out without the permission to delete. */
  onDelete?: (record: T) => Promise<unknown>;
}

/** A page with a list of synced records: filters, table or cards, details and delete. */
const RecordList = <T extends SyncedRecord>({
  list, rowKey, title, description, searchLabel, filters, pageActions, nameOf, nameTitle, meta, status,
  columns, card, details, onEdit, onDelete,
}: RecordListProps<T>) => {
  const t = useT();
  const format = useFormat();
  const { message } = App.useApp();
  const { isSuperAdmin } = useAuth();
  const [viewing, setViewing] = useState<T | null>(null);

  const workspaceOf = (record: T) => record.tenantName || `#${record.tenantId}`;
  const userOf = (record: T) => record.userEmail || (record.userId ? `#${record.userId}` : '-');

  const remove = async (record: T) => {
    try {
      await onDelete?.(record);
      message.success(t('common.deleted'));
      list.reload();
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('common.deleteFailed'));
    }
  };

  const renderName = (record: T) => (
    <span className="portal-record__text">
      <button type="button" className="portal-record__title portal-clamp" onClick={() => setViewing(record)}>{nameOf(record)}</button>
      {meta && <span className="portal-record__meta portal-clamp">{meta(record)}</span>}
    </span>
  );

  const renderOwner = (record: T) => (isSuperAdmin ? (
    <span className="portal-record__text">
      <span>{workspaceOf(record)}</span>
      <span className="portal-record__meta">{userOf(record)}</span>
    </span>
  ) : userOf(record));

  const renderActions = (record: T) => (
    <RowActions
      name={nameOf(record)}
      actions={[
        { key: 'view', label: t('common.details'), onClick: () => setViewing(record) },
        onEdit && { key: 'edit', label: t('common.edit'), onClick: () => onEdit(record) },
        onDelete && {
          key: 'delete',
          label: t('common.delete'),
          danger: true,
          confirm: { title: t('common.deleteTitle', { name: nameOf(record) }), description: t('common.cannotUndo') },
          onClick: () => remove(record),
        },
      ]}
    />
  );

  const allColumns: ColumnsType<T> = [
    { title: nameTitle, key: 'name', render: (_, record) => renderName(record) },
    ...columns,
    ...(status ? [{ title: t('common.status'), key: 'status', render: (_: unknown, record: T) => status(record) }] : []),
    {
      title: t(isSuperAdmin ? 'common.workspace' : 'common.whatsappUser'),
      key: 'owner',
      render: (_, record) => renderOwner(record),
    },
    { title: t('common.actions'), key: 'actions', fixed: 'right', width: 120, render: (_, record) => renderActions(record) },
  ];

  return (
    <div className="portal-responsive-page">
      <PageHeader title={title} description={description} actions={pageActions} />
      <FilterToolbar
        controls={(
          <>
            {searchLabel && (
              <Input
                className="portal-filter-toolbar__search"
                prefix={<SearchOutlined />}
                placeholder={searchLabel}
                aria-label={searchLabel}
                value={list.searchTerm}
                onChange={(event) => list.setSearchTerm(event.target.value)}
                onPressEnter={list.searchNow}
                allowClear
              />
            )}
            {filters}
            {isSuperAdmin && <TenantSelect value={list.tenantId} onChange={list.setTenantId} />}
          </>
        )}
        actions={<RefreshButton onClick={list.reload} loading={list.loading} />}
      />
      <DataTableFrame
        columns={allColumns}
        dataSource={list.rows}
        rowKey={rowKey}
        loading={list.loading}
        pagination={false}
        emptyTitle={list.failed ? t('common.loadFailed') : undefined}
        emptyDescription={list.failed ? '' : undefined}
        mobileCard={(record) => (
          <>
            <div className="portal-card-row">{renderName(record)}{status?.(record)}</div>
            {card?.(record)}
            <div className="portal-card-row">
              <span className="portal-record__meta">{isSuperAdmin ? workspaceOf(record) : userOf(record)}</span>
              {renderActions(record)}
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
              ...(status ? [{ key: 'status', label: t('common.status'), children: status(viewing) }] : []),
              ...details(viewing),
              ...(isSuperAdmin ? [{ key: 'workspace', label: t('common.workspace'), children: workspaceOf(viewing) }] : []),
              { key: 'user', label: t('common.whatsappUser'), children: userOf(viewing) },
              { key: 'created', label: t('common.createdAt'), children: format.dateTime(viewing.createdAt) },
              { key: 'updated', label: t('common.updatedAt'), children: format.dateTime(viewing.updatedAt) },
            ]}
          />
        )}
      </InspectorDrawer>
    </div>
  );
};

export default RecordList;
