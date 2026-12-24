import React from 'react';
import { Table } from 'antd';
import type { TableProps } from 'antd';
import EmptyState from './EmptyState';
import { useT } from '../../i18n/useT';

interface DataTableFrameProps<T extends object> extends TableProps<T> {
  mobileCard?: (record: T) => React.ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  /** The rows could not be loaded, so an empty table does not mean that there are none. */
  failed?: boolean;
}

const getMobileCardKey = <T extends object>(
  record: T,
  rowKey: DataTableFrameProps<T>['rowKey'],
  index: number,
): React.Key => {
  if (typeof rowKey === 'function') {
    return rowKey(record, index);
  }

  if (typeof rowKey === 'string') {
    const keyedValue = (record as Record<string, React.Key | undefined>)[rowKey];
    if (keyedValue !== undefined && keyedValue !== null) {
      return keyedValue;
    }
  }

  const defaultKey = (record as { key?: React.Key }).key;
  return defaultKey ?? index;
};

const DataTableFrame = <T extends object>({
  mobileCard,
  dataSource,
  rowKey,
  scroll,
  sticky,
  locale,
  emptyTitle,
  emptyDescription,
  failed = false,
  ...tableProps
}: DataTableFrameProps<T>) => {
  const t = useT();
  const rows = dataSource || [];
  const empty = failed ? <EmptyState variant="inline" title={t('common.loadFailed')} /> : (
    <EmptyState
      variant="inline"
      title={emptyTitle ?? t('common.empty')}
      description={emptyDescription ?? t('common.empty.help')}
    />
  );

  return (
    <div
      className={`portal-card portal-data-table-frame ${
        mobileCard ? 'portal-data-table-frame--has-mobile-cards' : ''
      }`}
    >
      <div className="portal-data-table-frame__table">
        <Table<T>
          dataSource={dataSource}
          rowKey={rowKey}
          // Texts wrap before the table gets wider than its frame and slides below the fixed column.
          scroll={scroll ?? { x: true }}
          sticky={sticky ?? true}
          locale={locale ?? {
            emptyText: empty,
          }}
          {...tableProps}
        />
      </div>
      {mobileCard && (
        <div className="portal-data-table-frame__cards">
          {rows.length > 0 ? (
            rows.map((record, index) => (
              <div className="portal-record-card" key={getMobileCardKey(record, rowKey, index)}>
                {mobileCard(record)}
              </div>
            ))
          ) : !tableProps.loading ? empty : null}
        </div>
      )}
    </div>
  );
};

export default DataTableFrame;
