import { useCallback, useEffect, useMemo, useState } from 'react';
import { db } from '../../../utils/database';
import { debugLogger } from '../../../utils/debug';
import { fillDays, reportRange, summarize } from '../utils/reportModel';

const contactName = (contact) => {
  const info = contact?.contactInfo || {};
  return info.displayName || info.name || info.formattedName || info.pushname || info.notifyName || info.formattedPhone || '';
};

/**
 * Message numbers for the last `days` days and the period before, for
 * everyone (global table) or one contact (per-contact table).
 */
export const useReport = (days, contactId) => {
  const [state, setState] = useState({ loading: true, error: false, current: [], previous: [], contactOptions: [] });
  const [reloadKey, setReloadKey] = useState(0);
  const range = useMemo(() => reportRange(days), [days, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setState((s) => ({ ...s, loading: true, error: false }));
      try {
        const contactRows = await db.contactDailyStats.where('date').between(range.prevStart, range.end, true, true).toArray();
        const ids = [...new Set(contactRows.filter((row) => row.date >= range.start).map((row) => row.contactId))];
        const contacts = ids.length ? await db.contacts.bulkGet(ids) : [];
        const contactOptions = ids
          .map((id, i) => ({ id, name: contactName(contacts[i]) || id.split('@')[0] }))
          .sort((a, b) => a.name.localeCompare(b.name));

        let rows;
        if (contactId) {
          rows = contactRows.filter((row) => row.contactId === contactId);
        } else {
          rows = await db.globalDailyStats.where('date').between(range.prevStart, range.end, true, true).toArray();
        }
        if (cancelled) return;
        setState({
          loading: false,
          error: false,
          current: rows.filter((row) => row.date >= range.start),
          previous: rows.filter((row) => row.date <= range.prevEnd),
          contactOptions,
        });
      } catch (error) {
        debugLogger.error('Reports: failed to load stats', error);
        if (!cancelled) setState((s) => ({ ...s, loading: false, error: true }));
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [range, contactId]);

  const daily = useMemo(() => fillDays(state.current, range.dayKeys), [state.current, range]);
  const totals = useMemo(() => summarize(daily), [daily]);
  const previousTotals = useMemo(
    () => summarize(fillDays(state.previous, [...new Set(state.previous.map((row) => row.date))])),
    [state.previous],
  );
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  return {
    loading: state.loading,
    error: state.error,
    contactOptions: state.contactOptions,
    daily,
    totals,
    previousTotals,
    hasPrevious: state.previous.length > 0,
    reload,
  };
};
