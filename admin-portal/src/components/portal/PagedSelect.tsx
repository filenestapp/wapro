import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Select, Spin } from 'antd';

export interface PagedOption {
  value: string;
  label: string;
  /** Second line: an email address or a code. Also searched. */
  detail?: string;
  /** Adds an online or offline dot. */
  online?: boolean;
}

export interface OptionPage {
  options: PagedOption[];
  hasMore: boolean;
}

interface PagedSelectProps {
  /** Loads one page of choices, starting at 1. Keep this function stable. */
  loadPage: (page: number) => Promise<OptionPage>;
  value?: string | null;
  onChange?: (value: string | null, option?: PagedOption) => void;
  onLoaded?: (options: PagedOption[], complete: boolean) => void;
  placeholder: string;
  allowClear?: boolean;
  id?: string;
}

const matches = (option: PagedOption, query: string) =>
  `${option.label} ${option.detail || ''}`.toLowerCase().includes(query);

// The list routes have no search by name, so a search that finds nothing loads further pages until
// it does. Scrolling to the end loads the next page.
const PagedSelect: React.FC<PagedSelectProps> = ({
  loadPage, value, onChange, onLoaded, placeholder, allowClear = true, id,
}) => {
  const [options, setOptions] = useState<PagedOption[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const run = useRef(0);
  const busy = useRef(false);

  const load = useCallback(async (next: number) => {
    if (busy.current) return;
    busy.current = true;
    const current = run.current;
    setLoading(true);
    try {
      const result = await loadPage(next);
      if (current !== run.current) return;
      setOptions(previous => {
        const known = new Set(next === 1 ? [] : previous.map(option => option.value));
        return [...(next === 1 ? [] : previous), ...result.options.filter(option => !known.has(option.value))];
      });
      setPage(next);
      setHasMore(result.hasMore);
      setFailed(false);
    } catch {
      if (current === run.current) setFailed(true);
    } finally {
      if (current === run.current) {
        busy.current = false;
        setLoading(false);
      }
    }
  }, [loadPage]);

  useEffect(() => {
    run.current += 1;
    busy.current = false;
    load(1);
    return () => { run.current += 1; };
  }, [load]);

  const loadedRef = useRef(onLoaded);
  loadedRef.current = onLoaded;
  useEffect(() => {
    if (page > 0) loadedRef.current?.(options, !hasMore);
  }, [options, page, hasMore]);

  const search = query.trim().toLowerCase();
  const found = !search || options.some(option => matches(option, search));
  useEffect(() => {
    if (!found && hasMore && !loading && !failed) load(page + 1);
  }, [found, hasMore, loading, failed, page, load]);

  return (
    <Select<string, PagedOption>
      id={id}
      className="portal-paged-select"
      popupMatchSelectWidth={280}
      showSearch
      allowClear={allowClear}
      aria-label={placeholder}
      placeholder={placeholder}
      value={value || undefined}
      options={options}
      searchValue={query}
      onSearch={setQuery}
      filterOption={(input, option) => !!option && matches(option as PagedOption, input.trim().toLowerCase())}
      onChange={(next, option) => onChange?.(next ?? null, Array.isArray(option) ? undefined : option)}
      onOpenChange={(open) => { if (open && failed) load(page + 1); }}
      onPopupScroll={(event) => {
        const list = event.currentTarget;
        if (hasMore && !failed && list.scrollTop + list.clientHeight >= list.scrollHeight - 40) load(page + 1);
      }}
      notFoundContent={loading ? <Spin size="small" /> : undefined}
      optionRender={({ data }) => (
        <span className="portal-option">
          {data.online !== undefined && (
            <span className={`portal-option__dot${data.online ? ' portal-option__dot--online' : ''}`} />
          )}
          <span className="portal-option__text">
            <span>{data.label}</span>
            {data.detail && <small>{data.detail}</small>}
          </span>
        </span>
      )}
    />
  );
};

export default PagedSelect;
