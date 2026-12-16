import React, { useState, useEffect } from 'react';
import { Clock, Calendar, Trash2 } from 'lucide-react';
import { parseActionData } from '../utils/workflowHelpers';

const ScheduleConfigModal = ({ t, isOpen, onClose, workflow, onSave }) => {
  const [schedule, setSchedule] = useState({
    enabled: false,
    intervalDays: 0,
    intervalHours: 0,
    intervalMinutes: 0,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    startTime: ''
  });

  useEffect(() => {
    if (workflow) {
      const actionData = parseActionData(workflow.action);
      if (actionData.schedule) {
        setSchedule({
          enabled: actionData.schedule.enabled || false,
          intervalDays: actionData.schedule.intervalDays || 0,
          intervalHours: actionData.schedule.intervalHours || 0,
          intervalMinutes: actionData.schedule.intervalMinutes || 0,
          timezone: actionData.schedule.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
          startTime: actionData.schedule.startTime || ''
        });
      }
    }
  }, [workflow]);

  const handleSave = async () => {
    const updatedSchedule = {
      ...schedule,
      nextRunAt: calculateNextRun(schedule)
    };

    await onSave(updatedSchedule);
    onClose();
  };

  const calculateNextRun = (schedule) => {
    if (!schedule.enabled) return null;

    const now = new Date();
    let interval = 0;

    interval += (schedule.intervalDays || 0) * 24 * 60 * 60 * 1000;
    interval += (schedule.intervalHours || 0) * 60 * 60 * 1000;
    interval += (schedule.intervalMinutes || 0) * 60 * 1000;

    if (interval === 0) return null;

    // If start time is specified, use it as the base
    if (schedule.startTime) {
      const [hours, minutes] = schedule.startTime.split(':').map(Number);

      // Create a date for today at the start time
      const nextRun = new Date();
      nextRun.setHours(hours, minutes, 0, 0);

      // If today's start time has passed, move to next interval
      if (nextRun <= now) {
        const diff = now.getTime() - nextRun.getTime();
        const intervalsToSkip = Math.ceil(diff / interval);
        nextRun.setTime(nextRun.getTime() + (intervalsToSkip * interval));
      }

      return nextRun;
    }

    // Default: simple interval-based calculation
    return new Date(now.getTime() + interval);
  };

  const handleClearSchedule = () => {
    setSchedule({
      enabled: false,
      intervalDays: 0,
      intervalHours: 0,
      intervalMinutes: 0,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      startTime: ''
    });
  };

  if (!isOpen) return null;

  const totalIntervalMinutes =
    (schedule.intervalDays || 0) * 24 * 60 +
    (schedule.intervalHours || 0) * 60 +
    (schedule.intervalMinutes || 0);

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white dark:bg-gray-800 rounded-lg p-6 max-w-md w-full mx-4">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('configureSchedule')}
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300">
            ✕
          </button>
        </div>

        <div className="space-y-4">
          {/* Enable Schedule Toggle */}
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
              {t('enableSchedule')}
            </label>
            <input
              type="checkbox"
              checked={schedule.enabled}
              onChange={(e) => setSchedule({ ...schedule, enabled: e.target.checked })}
              className="w-5 h-5 text-wa-green rounded focus:ring-wa-green"
            />
          </div>

          {schedule.enabled && (
            <>
              {/* Interval Configuration */}
              <div className="space-y-3">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t('executionInterval')}
                </label>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-xs text-gray-500 dark:text-gray-400">
                      {t('days')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={schedule.intervalDays}
                      onChange={(e) => setSchedule({ ...schedule, intervalDays: parseInt(e.target.value) || 0 })}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                    />
                  </div>

                  <div>
                    <label className="text-xs text-gray-500 dark:text-gray-400">
                      {t('hours')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="23"
                      value={schedule.intervalHours}
                      onChange={(e) => setSchedule({ ...schedule, intervalHours: parseInt(e.target.value) || 0 })}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                    />
                  </div>

                  <div>
                    <label className="text-xs text-gray-500 dark:text-gray-400">
                      {t('minutes')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="59"
                      value={schedule.intervalMinutes}
                      onChange={(e) => setSchedule({ ...schedule, intervalMinutes: parseInt(e.target.value) || 0 })}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                    />
                  </div>
                </div>

                {/* Interval Summary */}
                {totalIntervalMinutes > 0 && (
                  <div className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                    {t('nextRunIn')}: {formatInterval(totalIntervalMinutes)}
                  </div>
                )}
              </div>

              {/* Start Time Configuration */}
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t('startTime')}
                </label>
                <input
                  type="time"
                  value={schedule.startTime}
                  onChange={(e) => setSchedule({ ...schedule, startTime: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                />
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {t('startTimeHelp')}
                </p>
              </div>

              {/* Schedule Info (for existing schedules) */}
              {workflow && parseActionData(workflow.action)?.schedule?.lastRunAt && (
                <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-3 space-y-2">
                  <div className="text-sm text-gray-600 dark:text-gray-400">
                    <div className="flex justify-between">
                      <span>{t('lastRun')}:</span>
                      <span className="font-medium">
                        {new Date(parseActionData(workflow.action).schedule.lastRunAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>{t('runCount')}:</span>
                      <span className="font-medium">
                        {parseActionData(workflow.action).schedule.runCount || 0}
                      </span>
                    </div>
                    {parseActionData(workflow.action).schedule.lastError && (
                      <div className="flex justify-between text-red-600 dark:text-red-400">
                        <span>{t('lastError')}:</span>
                        <span className="font-medium text-right">
                          {parseActionData(workflow.action).schedule.lastError}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Actions */}
        <div className="flex justify-between mt-6">
          <button
            onClick={handleClearSchedule}
            className="px-4 py-2 text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 flex items-center"
          >
            <Trash2 size={16} className="mr-1" />
            {t('clearSchedule')}
          </button>

          <div className="space-x-2">
            <button
              onClick={onClose}
              className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300"
            >
              {t('cancel')}
            </button>
            <button
              onClick={handleSave}
              className="px-4 py-2 bg-wa-green text-white rounded-lg hover:bg-wa-green-dark disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={schedule.enabled && (schedule.intervalDays === 0 && schedule.intervalHours === 0 && schedule.intervalMinutes === 0)}
            >
              {t('save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// Helper function to format interval
function formatInterval(minutes) {
  if (minutes >= 1440) {
    const days = Math.floor(minutes / 1440);
    const remainingHours = Math.floor((minutes % 1440) / 60);
    if (remainingHours > 0) {
      return `${days} ${days === 1 ? 'day' : 'days'} and ${remainingHours} ${remainingHours === 1 ? 'hour' : 'hours'}`;
    }
    return `${days} ${days === 1 ? 'day' : 'days'}`;
  } else if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    if (remainingMinutes > 0) {
      return `${hours} ${hours === 1 ? 'hour' : 'hours'} and ${remainingMinutes} ${remainingMinutes === 1 ? 'minute' : 'minutes'}`;
    }
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  } else {
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }
}

export default ScheduleConfigModal;
