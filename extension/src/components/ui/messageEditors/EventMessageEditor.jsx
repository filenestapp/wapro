import React, { useEffect } from 'react';
import { useTranslation } from '../../../hooks/useTranslation';
import { parseRelativeTime } from '../../../utils/functions';
import { CalendarDays } from 'lucide-react';
import { formatDateTime } from '../../../utils/localFormat';

/**
 * EventMessageEditor Component
 * Complete implementation for event message configuration
 *
 * @param {Object} eventConfig - Event configuration object
 * @param {string} startTimeMode - 'absolute' or 'relative'
 * @param {string} endTimeMode - 'absolute' or 'relative'
 * @param {Object} startTimeRelative - Relative time configuration for start
 * @param {Object} endTimeRelative - Relative time configuration for end
 * @param {Function} onConfigChange - Callback for config field changes
 * @param {Function} onStartTimeModeChange - Callback to change start time mode
 * @param {Function} onEndTimeModeChange - Callback to change end time mode
 * @param {Function} onStartTimeRelativeChange - Callback for relative start time changes
 * @param {Function} onEndTimeRelativeChange - Callback for relative end time changes
 * @param {string} eventTimeError - Validation error message
 * @param {Function} onValidateEventTimes - Callback to validate event times
 */
const EventMessageEditor = ({
  eventConfig,
  startTimeMode,
  endTimeMode,
  startTimeRelative,
  endTimeRelative,
  onConfigChange,
  onStartTimeModeChange,
  onEndTimeModeChange,
  onStartTimeRelativeChange,
  onEndTimeRelativeChange,
  eventTimeError,
  onValidateEventTimes
}) => {
  const { t } = useTranslation();

  // Helper function to build relative time string
  const buildRelativeTimeString = (relative) => {
    if (!relative || !relative.base) return '';
    return `${relative.base}+${relative.offset || '0'}${relative.unit || 'H'}`;
  };

  // Validate event times whenever they change
  useEffect(() => {
    if (onValidateEventTimes) {
      onValidateEventTimes();
    }
  }, [
    eventConfig.startTime,
    eventConfig.endTime,
    startTimeMode,
    endTimeMode,
    startTimeRelative,
    endTimeRelative,
    onValidateEventTimes
  ]);

  return (
    <div className="space-y-4">
      {/* Event Name */}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('eventName')} *
        </label>
        <input
          type="text"
          value={eventConfig.name || ''}
          onChange={(e) => onConfigChange('name', e.target.value)}
          className="input-field"
          placeholder={t('enterEventName')}
          required
        />
      </div>

      {/* Start Time */}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {t('startTime')} *
        </label>

        {/* Time Mode Tabs */}
        <div className="flex border-b border-gray-200 dark:border-gray-700 mb-3">
          <button
            type="button"
            className={`px-4 py-2 text-sm font-medium transition-colors ${
              startTimeMode === 'absolute'
                ? 'text-wa-green border-b-2 border-wa-green dark:text-[#B9A8FF] dark:border-[#7C63F7]'
                : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
            onClick={() => onStartTimeModeChange('absolute')}
          >
            {t('absoluteTime')}
          </button>
          <button
            type="button"
            className={`px-4 py-2 text-sm font-medium transition-colors ${
              startTimeMode === 'relative'
                ? 'text-wa-green border-b-2 border-wa-green dark:text-[#B9A8FF] dark:border-[#7C63F7]'
                : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
            onClick={() => onStartTimeModeChange('relative')}
          >
            {t('relativeTime')}
          </button>
        </div>

        {/* Absolute Time Input */}
        {startTimeMode === 'absolute' && (
          <input
            type="datetime-local"
            value={eventConfig.startTime || ''}
            onChange={(e) => onConfigChange('startTime', e.target.value)}
            className="input-field"
            required
          />
        )}

        {/* Relative Time Input */}
        {startTimeMode === 'relative' && (
          <>
            <div className="flex space-x-2">
              <select
                value={startTimeRelative.base || 'TODAY'}
                onChange={(e) => onStartTimeRelativeChange('base', e.target.value)}
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                <option value="TODAY">{t('today')}</option>
                <option value="NOW">{t('now')}</option>
              </select>
              <span className="flex items-center self-center dark:text-gray-100">+</span>
              <input
                type="number"
                value={startTimeRelative.offset || '0'}
                onChange={(e) => onStartTimeRelativeChange('offset', e.target.value)}
                className="w-24 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                placeholder="+3"
              />
              <select
                value={startTimeRelative.unit || 'H'}
                onChange={(e) => onStartTimeRelativeChange('unit', e.target.value)}
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                <option value="D">{t('days')}</option>
                <option value="H">{t('hours')}</option>
                <option value="M">{t('minutes')}</option>
              </select>
            </div>
            {/* Parsed Time Display */}
            <div className="mt-2 text-xs text-gray-600 dark:text-gray-400">
              {(() => {
                const timeString = buildRelativeTimeString(startTimeRelative);
                if (!timeString) return null;
                const parsedTime = parseRelativeTime(timeString);
                return parsedTime ? (
                  <span>
                    <i className="inline mr-1">
                    <CalendarDays size={14} className="inline mr-1" /> {formatDateTime(parsedTime, {
                      year: 'numeric',
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                    </i>
                  </span>
                ) : null;
              })()}
            </div>
          </>
        )}
      </div>

      {/* End Time */}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {t('endTime')} {t('optional')}
        </label>

        {/* Time Mode Tabs */}
        <div className="flex border-b border-gray-200 dark:border-gray-700 mb-3">
          <button
            type="button"
            className={`px-4 py-2 text-sm font-medium transition-colors ${
              endTimeMode === 'absolute'
                ? 'text-wa-green border-b-2 border-wa-green dark:text-[#B9A8FF] dark:border-[#7C63F7]'
                : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
            onClick={() => onEndTimeModeChange('absolute')}
          >
            {t('absoluteTime')}
          </button>
          <button
            type="button"
            className={`px-4 py-2 text-sm font-medium transition-colors ${
              endTimeMode === 'relative'
                ? 'text-wa-green border-b-2 border-wa-green dark:text-[#B9A8FF] dark:border-[#7C63F7]'
                : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
            onClick={() => onEndTimeModeChange('relative')}
          >
            {t('relativeTime')}
          </button>
        </div>

        {/* Absolute Time Input */}
        {endTimeMode === 'absolute' && (
          <input
            type="datetime-local"
            value={eventConfig.endTime || ''}
            onChange={(e) => onConfigChange('endTime', e.target.value)}
            className="input-field"
          />
        )}

        {/* Relative Time Input */}
        {endTimeMode === 'relative' && (
          <>
            <div className="flex space-x-2">
              <select
                value={endTimeRelative.base || 'TODAY'}
                onChange={(e) => onEndTimeRelativeChange('base', e.target.value)}
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                <option value="TODAY">{t('today')}</option>
                <option value="NOW">{t('now')}</option>
                <option value="START">{t('relativeToStart')}</option>
              </select>
              <span className="flex items-center self-center dark:text-gray-100">+</span>
              <input
                type="number"
                value={endTimeRelative.offset || '0'}
                onChange={(e) => onEndTimeRelativeChange('offset', e.target.value)}
                className="w-24 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                placeholder="+3"
              />
              <select
                value={endTimeRelative.unit || 'D'}
                onChange={(e) => onEndTimeRelativeChange('unit', e.target.value)}
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                <option value="D">{t('days')}</option>
                <option value="H">{t('hours')}</option>
                <option value="M">{t('minutes')}</option>
              </select>
            </div>
            {/* Parsed Time Display */}
            <div className="mt-2 text-xs text-gray-600 dark:text-gray-400">
              {(() => {
                const timeString = buildRelativeTimeString(endTimeRelative);
                if (!timeString) return null;
                let parsedTime;
                if (endTimeRelative.base === 'START') {
                  // For START-based times, we need the start time as reference
                  const startTimeString = buildRelativeTimeString(startTimeRelative);
                  const parsedStartTime = startTimeString ? parseRelativeTime(startTimeString) : eventConfig.startTime;
                  parsedTime = parseRelativeTime(timeString, parsedStartTime);
                } else {
                  parsedTime = parseRelativeTime(timeString);
                }
                return parsedTime ? (
                  <span>
                    <i className="inline mr-1">
                    <CalendarDays size={14} className="inline mr-1" /> {formatDateTime(parsedTime, {
                      year: 'numeric',
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                    </i>
                  </span>
                ) : null;
              })()}
            </div>
          </>
        )}
      </div>

      {/* Time Validation Error */}
      {eventTimeError && (
        <div className="p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
          <p className="text-sm text-red-600 dark:text-red-400">
            {eventTimeError}
          </p>
        </div>
      )}

      {/* Event Description */}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('description')} *
        </label>
        <textarea
          value={eventConfig.description || ''}
          onChange={(e) => onConfigChange('description', e.target.value)}
          className="input-field"
          rows="3"
          placeholder={t('enterEventDescription')}
          required
        />
      </div>

      {/* Location Section */}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {t('location')} {t('optional')}
        </label>
        <div className="space-y-3">
          <input
            type="text"
            value={eventConfig.location?.name || ''}
            onChange={(e) => onConfigChange('location', {
              ...(eventConfig.location || {}),
              name: e.target.value
            })}
            className="input-field"
            placeholder={t('locationName')}
          />
          <div className="grid grid-cols-2 gap-3">
            <input
              type="number"
              step="any"
              value={eventConfig.location?.degreesLatitude || ''}
              onChange={(e) => onConfigChange('location', {
                ...(eventConfig.location || {}),
                degreesLatitude: e.target.value
              })}
              className="input-field"
              placeholder={t('latitude')}
            />
            <input
              type="number"
              step="any"
              value={eventConfig.location?.degreesLongitude || ''}
              onChange={(e) => onConfigChange('location', {
                ...(eventConfig.location || {}),
                degreesLongitude: e.target.value
              })}
              className="input-field"
              placeholder={t('longitude')}
            />
          </div>
        </div>
      </div>

      {/* Call Type Section */}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {t('callType')} {t('optional')}
        </label>
        <div className="flex space-x-4">
          <label className="flex items-center">
            <input
              type="radio"
              name="callType"
              value="voice"
              checked={eventConfig.callType === 'voice'}
              onChange={(e) => onConfigChange('callType', e.target.value)}
              className="mr-2"
            />
            <span className="text-sm dark:text-gray-100">{t('voiceCall')}</span>
          </label>
          <label className="flex items-center">
            <input
              type="radio"
              name="callType"
              value="video"
              checked={eventConfig.callType === 'video'}
              onChange={(e) => onConfigChange('callType', e.target.value)}
              className="mr-2"
            />
            <span className="text-sm dark:text-gray-100">{t('videoCall')}</span>
          </label>
        </div>
      </div>
    </div>
  );
};

export default EventMessageEditor;
