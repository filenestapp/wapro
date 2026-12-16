import { useCallback, useEffect, useMemo, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { callLogService } from '../../../services/callLogService';
import { contactService } from '../../../services/contactService';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import { useTranslation } from '../../../hooks/useTranslation';
import {
  normalizeCallLogParticipantId,
  resolveCallLogParticipants,
} from '../../../utils/callLogDirection';

type StatsRange = 'today' | 'week' | 'month' | 'custom';

const pageSize = 20;

export const useCallLogs = () => {
  const { t } = useTranslation();
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState('');
  const [count, setCount] = useState(50);
  const [contactNames, setContactNames] = useState<Record<string, string>>({});
  const [outcomeFilter, setOutcomeFilter] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [page, setPage] = useState(1);
  const [statsRange, setStatsRange] = useState<StatsRange>('today');
  const [statsStart, setStatsStart] = useState<string>('');
  const [statsEnd, setStatsEnd] = useState<string>('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await callLogService.list({});
      setLogs(data);
      const ids = new Set<string>();
      data.forEach(log => {
        const { remoteId } = resolveCallLogParticipants(log);
        if (remoteId) ids.add(remoteId);
      });
      const entries = await Promise.all(
        Array.from(ids).map(async (id) => {
          try {
            const contact = await contactService.get(id);
            if (contact?.contactInfo.isMe) return [id, t('me')];
            return [id, contact ? GetDisplayNameFromContact(contact.contactInfo) || id : id];
          } catch {
            return [id, id];
          }
        })
      );
      const map: Record<string, string> = {};
      entries.forEach(([id, name]) => { map[id] = name; });
      setContactNames(map);
    } finally {
      setLoading(false);
    }
  }, [t]);

  const handleSync = useCallback(async () => {
    setSyncing(true);
    try {
      await callLogService.syncFromDevice(count);
      await loadLogs();
    } catch (error) {
      debugLogger.warn('Failed to sync call logs', error);
    } finally {
      setSyncing(false);
    }
  }, [count, loadLogs]);

  const handleReset = () => {
    setSearch('');
    setOutcomeFilter('all');
    setStartDate('');
    setEndDate('');
    setPage(1);
  };

  // Show the calls already saved right away, then pull new ones from WhatsApp.
  useEffect(() => {
    loadLogs();
    handleSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredLogs = useMemo(() => {
    return logs.filter(log => {
      if (search) {
        const participants = resolveCallLogParticipants(log);
        const remoteId = participants.remoteId;
        const remoteName = contactNames[remoteId] || remoteId;
        const direction = participants.direction;
        const searchLower = search.toLowerCase();
        const matchesPhone =
          remoteId.toLowerCase().includes(searchLower);
        const matchesName =
          remoteName.toLowerCase().includes(searchLower);
        const matchesDirection = direction.toLowerCase().includes(searchLower);
        const matchesSelf = (t('me') || 'me').toLowerCase().includes(searchLower);
        if (!matchesPhone && !matchesName && !matchesDirection && !matchesSelf) return false;
      }

      const outcome = (log.callOutcome || '').toLowerCase();
      if (outcomeFilter !== 'all' && outcome !== outcomeFilter.toLowerCase()) return false;

      const ts = log.timestamp instanceof Date ? log.timestamp.getTime() : new Date(log.timestamp).getTime();
      if (startDate) {
        const start = new Date(startDate).getTime();
        if (ts < start) return false;
      }
      if (endDate) {
        const end = new Date(endDate).getTime() + 24 * 60 * 60 * 1000 - 1;
        if (ts > end) return false;
      }
      return true;
    });
  }, [logs, search, outcomeFilter, startDate, endDate, contactNames, t]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const startItem = filteredLogs.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(page * pageSize, filteredLogs.length);

  const paginatedLogs = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredLogs.slice(start, start + pageSize);
  }, [filteredLogs, page]);

  const getStatsRangeDates = useCallback(() => {
    const now = new Date();
    let start = new Date(now);
    start.setHours(0, 0, 0, 0);
    let end = new Date(now);
    end.setHours(23, 59, 59, 999);

    if (statsRange === 'week') {
      const day = start.getDay() || 7;
      start.setDate(start.getDate() - day + 1);
    } else if (statsRange === 'month') {
      start.setDate(1);
    } else if (statsRange === 'custom') {
      if (statsStart) start = new Date(statsStart);
      if (statsEnd) {
        end = new Date(statsEnd);
        end.setHours(23, 59, 59, 999);
      }
    }
    return { start, end };
  }, [statsRange, statsStart, statsEnd]);

  const stats = useMemo(() => {
    const { start, end } = getStatsRangeDates();
    let incomingMissed = 0;
    let outgoingMissed = 0;
    let outgoingAnswered = 0;
    let incomingAnswered = 0;

    logs.forEach(log => {
      const ts = log.timestamp instanceof Date ? log.timestamp.getTime() : new Date(log.timestamp).getTime();
      if (ts < start.getTime() || ts > end.getTime()) return;
      const outcome = (log.callOutcome || '').toLowerCase();
      const isMissed = outcome === 'missed';
      if (resolveCallLogParticipants(log).direction === 'outgoing') {
        if (isMissed) outgoingMissed += 1;
        else outgoingAnswered += 1;
      } else {
        if (isMissed) incomingMissed += 1;
        else incomingAnswered += 1;
      }
    });
    return { incomingMissed, outgoingMissed, outgoingAnswered, incomingAnswered };
  }, [logs, getStatsRangeDates]);

  return {
    logs,
    loading,
    syncing,
    search,
    setSearch,
    count,
    setCount,
    contactNames,
    outcomeFilter,
    setOutcomeFilter,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    page,
    setPage,
    totalPages,
    startItem,
    endItem,
    handlePrevPage: () => setPage(prev => Math.max(1, prev - 1)),
    handleNextPage: () => setPage(prev => Math.min(totalPages, prev + 1)),
    paginatedLogs,
    handleSync,
    handleReset,
    statsRange,
    setStatsRange,
    statsStart,
    setStatsStart,
    statsEnd,
    setStatsEnd,
    stats,
    getId: normalizeCallLogParticipantId,
    getParticipants: resolveCallLogParticipants,
    filteredLogs,
  };
};
