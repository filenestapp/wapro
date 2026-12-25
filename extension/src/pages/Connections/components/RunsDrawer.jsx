import React, { useCallback, useEffect, useState } from 'react';
import { integrationErrorText, integrationService, runFailureText } from '../../../services/integrationService';
import { Drawer, hintText, problemText, secondaryButton } from './fields';
import { formatDateTime } from '../../../utils/localFormat';

const PAGE = 20;

const resultText = (result, t) => {
  if (result === 'ok') return t('cnRunOk');
  return result === 'unknown' ? t('cnRunUnknown') : runFailureText(result, t);
};

/** The latest runs, of one action or of all. The server keeps no content, only times and results. */
const RunsDrawer = ({ action, actionName, userId, onClose, t }) => {
  const [runs, setRuns] = useState([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  const actionId = action?.id;

  const load = useCallback(async (before) => {
    setLoading(true);
    setProblem('');
    try {
      const list = await integrationService.listRuns({ actionId, before, limit: PAGE });
      setRuns((current) => (before ? [...current, ...list] : list));
      setMore(list.length === PAGE);
    } catch (err) {
      setProblem(integrationErrorText(err, t));
    } finally {
      setLoading(false);
    }
  }, [actionId, t]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <Drawer title={action ? t('cnRunsOf', { name: action.name }) : t('cnRuns')} onClose={onClose} t={t}>
      <p className={hintText}>{t('cnRunsHint')}</p>
      {!loading && !problem && runs.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">{t('cnNoRuns')}</p>}
      <ul className="divide-y divide-gray-100 dark:divide-gray-700">
        {runs.map((run) => (
          <li key={run.runId} className="py-3">
            <p className={['ok', 'unknown'].includes(run.result) ? 'text-sm text-[#16132B] dark:text-gray-100' : problemText}>
              {resultText(run.result, t)}
            </p>
            <p className={`mt-0.5 ${hintText}`}>
              {[
                run.test ? t('cnRunTest') : actionName(run.actionId) || t('fpUnknownAction'),
                formatDateTime(run.startedAt),
                run.result === 'unknown' ? '' : `${run.durationMs} ms`,
                run.upstreamStatus ? `HTTP ${run.upstreamStatus}` : '',
                userId && run.userId !== userId ? t('cnRunByMember', { id: run.userId }) : '',
              ].filter(Boolean).join(' · ')}
            </p>
          </li>
        ))}
      </ul>
      {problem && <p role="alert" className={problemText}>{problem}</p>}
      {loading && <p className={hintText}>{t('loading')}</p>}
      {!loading && (more || problem) && (
        <button type="button" onClick={() => load(runs[runs.length - 1]?.runId)} className={secondaryButton}>{problem ? t('cnRetry') : t('cnMoreRuns')}</button>
      )}
    </Drawer>
  );
};

export default RunsDrawer;
