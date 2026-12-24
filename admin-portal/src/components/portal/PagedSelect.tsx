import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Select, Spin } from 'antd';
import { useFormat, useT } from '../../i18n/useT';

export interface PagedOption {
  value: string;
  label: string;
  /** Second line: an email address or a code. Also searched. */
  detail?: string;
  /** Adds an online or offline mark. */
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
  /** The saved choice, shown by name also before its page is loaded. */
  known?: PagedOption;
}

const matches = (option: PagedOption, query: string) =>
  `${option.label} ${option.detail || ''}`.toLowerCase().includes(query);

// The list routes have no search by name, so a search that finds nothing loads further pages until
// it does. It stops after this many pages and offers a button to go on. Scrolling to the end loads
// the next page.
const SEARCH_PAGES = 10;

const PagedSelect: React.FC<PagedSelectProps> = ({
  loadPage, value, onChange, onLoaded, placeholder, allowClear = true, id, known,
}) => {
  const t = useT();
  const format = useFormat();
  const [options, setOptions] = useState<PagedOption[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [searchLimit, setSearchLimit] = useState(SEARCH_PAGES);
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
    setSearchLimit(SEARCH_PAGES);
    load(1);
    return () => { run.current += 1; };
  }, [load]);

  const loadedRef = useRef(onLoaded);
  loadedRef.current = onLoaded;
  useEffect(() => {
    if (page > 0) loadedRef.current?.(options, !hasMore);
  }, [options, page, hasMore]);

  const choices = known && !options.some(option => option.value === known.value) ? [known, ...options] : options;
  const search = query.trim().toLowerCase();
  // A match with the saved choice alone does not end the search: others may have the same name.
  const listed = choices.some(option => matches(option, search));
  const found = !search || options.some(option => matches(option, search));
  useEffect(() => {
    if (!found && hasMore && !loading && !failed && page < searchLimit) load(page + 1);
  }, [found, hasMore, loading, failed, page, searchLimit, load]);

  const canContinue = !loading && !failed && !!search && hasMore && (found || page >= searchLimit);
  const loadMore = () => {
    setSearchLimit(page + SEARCH_PAGES);
    load(page + 1);
  };

  const emptyText = () => {
    if (loading) return <Spin size="small" />;
    if (failed) return t('select.loadFailed');
    if (canContinue) return t('select.notFoundYet', { count: format.number(options.length) });
    return t(search ? 'select.notFound' : 'common.empty');
  };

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
      options={choices}
      searchValue={query}
      onSearch={setQuery}
      filterOption={(input, option) => !!option && matches(option as PagedOption, input.trim().toLowerCase())}
      onChange={(next, option) => onChange?.(next ?? null, Array.isArray(option) ? undefined : option)}
      onOpenChange={(open) => { if (open && failed) load(page + 1); }}
      onPopupScroll={(event) => {
        const list = event.currentTarget;
        if (hasMore && !failed && list.scrollTop + list.clientHeight >= list.scrollHeight - 40) load(page + 1);
      }}
      onInputKeyDown={(event) => {
        if (event.key !== 'Enter' || listed || !(failed || canContinue)) return;
        // Enter without a match would close the list.
        event.stopPropagation();
        loadMore();
      }}
      notFoundContent={<div className="portal-select-note" role="status">{emptyText()}</div>}
      popupRender={(menu) => (
        <>
          {menu}
          {(failed || canContinue) && (
            // The search field keeps the focus, so typing and Enter go on working.
            <div className="portal-select-more" onMouseDown={event => event.preventDefault()}>
              {failed && listed && <span role="status">{t('select.loadFailed')}</span>}
              <Button type="link" size="small" onClick={loadMore}>
                {t(failed ? 'common.retry' : 'select.continue')}
              </Button>
            </div>
          )}
        </>
      )}
      optionRender={({ data }) => (
        <span className="portal-option">
          <span className="portal-option__text">
            <span>{data.label}</span>
            {data.detail && <small>{data.detail}</small>}
          </span>
          {data.online !== undefined && (
            <small className={`portal-option__status${data.online ? ' portal-option__status--online' : ''}`}>
              {t(data.online ? 'common.online' : 'common.offline')}
            </small>
          )}
        </span>
      )}
    />
  );
};

export default PagedSelect;
