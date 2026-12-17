import React from 'react';
import { Table } from 'antd';
import type { TableProps } from 'antd';
import EmptyState from './EmptyState';

interface DataTableFrameProps<T extends object> extends TableProps<T> {
  mobileCard?: (record: T) => React.ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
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
  emptyTitle = 'No records found',
  emptyDescription = 'No matching entries for the current filter or view.',
  ...tableProps
}: DataTableFrameProps<T>) => {
  const rows = dataSource || [];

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
          scroll={scroll ?? { x: 'max-content' }}
          sticky={sticky ?? true}
          locale={locale ?? {
            emptyText: (
              <EmptyState
                variant="inline"
                title={emptyTitle}
                description={emptyDescription}
              />
            ),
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
          ) : !tableProps.loading ? (
            <EmptyState
              variant="inline"
              title={emptyTitle}
              description={emptyDescription}
            />
          ) : null}
        </div>
      )}
    </div>
  );
};

export default DataTableFrame;
