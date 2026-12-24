import { useCallback, useEffect, useRef, useState } from 'react';
import { App } from 'antd';
import { useT } from '../../i18n/useT';
import { useErrorText } from '../../i18n/errorText';

export interface RecordQuery {
  page: number;
  pageSize: number;
  search?: string;
  tenantId?: string;
}

type LoadRecords<T> = (query: RecordQuery) => Promise<{ data?: T[]; pagination?: { total?: number } }>;

/**
 * State of one paged list: search, workspace filter, page and records.
 * filterKey names the filters of the page itself. A changed filter starts again at page 1.
 */
export const useRecordList = <T extends object>(load: LoadRecords<T>, filterKey = '') => {
  const t = useT();
  const errorText = useErrorText();
  const { message } = App.useApp();
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [searchTerm, setSearchTerm] = useState('');
  const [search, setSearch] = useState('');
  const [tenantId, setTenantId] = useState<string | null>(null);
  const latest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const allFilters = `${search}|${tenantId ?? ''}|${filterKey}`;
  const [pagedFilters, setPagedFilters] = useState(allFilters);
  if (pagedFilters !== allFilters) {
    setPagedFilters(allFilters);
    setPage(1);
  }

  const reload = useCallback(async () => {
    const current = ++latest.current;
    setLoading(true);
    try {
      const result = await loadRef.current({
        page, pageSize, search: search || undefined, tenantId: tenantId || undefined,
      });
      if (current !== latest.current) return;
      const found = result.data || [];
      const count = result.pagination?.total || 0;
      setFailed(false);
      setTotal(count);
      if (found.length === 0 && count > 0 && page > 1) {
        // The page has become empty, for example after a delete.
        setPage(Math.min(page - 1, Math.ceil(count / pageSize)));
        return;
      }
      setRows(found);
    } catch (error) {
      if (current !== latest.current) return;
      // The records of the filters before must not stay under the new ones.
      setRows([]);
      setTotal(0);
      setFailed(true);
      message.error(errorText(error, 'common.loadFailed'));
    } finally {
      if (current === latest.current) setLoading(false);
    }
    // filterKey stands for the values that load reads.
  }, [errorText, filterKey, message, page, pageSize, search, tenantId]);

  useEffect(() => {
    reload();
    return () => { latest.current += 1; };
  }, [reload]);

  // After a save or delete, read the page that is open then, not the one the action started on.
  const newestReload = useRef(reload);
  newestReload.current = reload;
  const reloadNow = useCallback(() => newestReload.current(), []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setSearch(searchTerm.trim()), 350);
    return () => window.clearTimeout(timeoutId);
  }, [searchTerm]);

  return {
    rows,
    total,
    loading,
    failed,
    page,
    pageSize,
    searchTerm,
    tenantId,
    setSearchTerm,
    setTenantId,
    reload: reloadNow,
    searchNow: () => setSearch(searchTerm.trim()),
    setPaging: (nextPage: number, nextSize: number) => { setPage(nextPage); setPageSize(nextSize); },
  };
};

export type RecordListState<T extends object> = ReturnType<typeof useRecordList<T>>;
