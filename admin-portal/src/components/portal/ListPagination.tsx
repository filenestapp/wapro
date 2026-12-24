import React from 'react';
import { Pagination } from 'antd';
import { useFormat, useT } from '../../i18n/useT';

interface ListPaginationProps {
  page: number;
  pageSize: number;
  total: number;
  /** A new page size always starts again at page 1. */
  onChange: (page: number, pageSize: number) => void;
}

const ListPagination: React.FC<ListPaginationProps> = ({ page, pageSize, total, onChange }) => {
  const t = useT();
  const format = useFormat();
  if (total === 0) return null;
  return (
    <div className="portal-pagination-footer">
      <span>{t('common.total', { count: format.number(total) })}</span>
      <Pagination
        current={page}
        pageSize={pageSize}
        total={total}
        showSizeChanger
        pageSizeOptions={[10, 20, 50]}
        onChange={(nextPage, nextSize) => onChange(nextSize === pageSize ? nextPage : 1, nextSize)}
      />
    </div>
  );
};

export default ListPagination;
