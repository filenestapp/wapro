import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';
import { RecipientSafetyNotice } from './SendingControls';
import { DELAY_OPTIONS, estimateSendSeconds, splitDuration } from '../utils/bulkSteps';

const formatDelay = (seconds, t) => {
  if (seconds >= 3600) return t('bsHours', { count: seconds / 3600 });
  if (seconds >= 60) return t('bsMinutes', { count: seconds / 60 });
  return t('bsSeconds', { count: seconds });
};

const formatDuration = (seconds, t) => {
  const { hours, minutes } = splitDuration(seconds);
  if (!hours) return t('bsMinutes', { count: minutes });
  if (!minutes) return t('bsHours', { count: hours });
  return t('bsHoursMinutes', { hours, minutes });
};

const Row = ({ label, children, onEdit, editLabel }) => (
  <div className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-start gap-x-3 border-b border-gray-100 py-3 last:border-b-0 dark:border-gray-700">
    <dt className="pt-0.5 text-sm text-gray-500 dark:text-gray-400">{label}</dt>
    <dd className="min-w-0 text-sm text-[#16132B] dark:text-gray-100">{children}</dd>
    {onEdit ? (
      <button
        type="button"
        onClick={onEdit}
        className="text-sm font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]"
      >
        {editLabel}
      </button>
    ) : <span />}
  </div>
);

/**
 * Step 3 of bulk send: what goes out, to whom, how fast and when.
 * The send button itself lives in the page footer.
 */
const ReviewStep = ({
  recipientCount,
  tagNames,
  campaignName,
  message,
  messageDelay,
  onDelayChange,
  isScheduled,
  onScheduledChange,
  scheduledDateTime,
  onScheduledDateTimeChange,
  recipientSafetySummary,
  onEditStep,
  disabled,
}) => {
  const { t } = useTranslation();
  const typeLabel = { list: t('bsPartList'), event: t('bsPartEvent') }[message.type];
  const estimate = estimateSendSeconds(recipientCount, messageDelay);

  return (
    <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <h2 className="text-base font-semibold text-[#16132B] dark:text-gray-50">{t('bsReviewTitle')}</h2>

      <dl className="mt-2">
        <Row label={t('bsRecipients')} onEdit={() => onEditStep(1)} editLabel={t('bsEdit')}>
          {t('bsPeople', { count: recipientCount })}
          {tagNames.length > 0 && <span className="text-gray-500 dark:text-gray-400"> · {tagNames.join(t('bsListSeparator'))}</span>}
        </Row>

        <Row label={t('bsMessage')} onEdit={() => onEditStep(2)} editLabel={t('bsEdit')}>
          {message.isEmpty ? (
            <span className="text-[#B42318] dark:text-red-400">{t('bsMessageMissing')}</span>
          ) : (
            <>
              <p className="line-clamp-2 whitespace-pre-line text-gray-700 dark:text-gray-200">
                {typeLabel || message.text || t('bsAttachmentOnly')}
              </p>
              {(message.versionCount > 1 || message.mediaCount > 0) && (
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {[
                    message.versionCount > 1 ? t('bsVersions', { count: message.versionCount }) : null,
                    message.mediaCount > 0 ? t('bsAttachments', { count: message.mediaCount }) : null,
                  ].filter(Boolean).join(' · ')}
                </p>
              )}
            </>
          )}
          {campaignName && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('bsCampaignName')}: {campaignName}</p>}
        </Row>

        <Row label={t('bsWhen')}>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="inline-flex items-center gap-2">
              <input
                type="radio"
                name="bulk-when"
                checked={!isScheduled}
                onChange={() => onScheduledChange(false)}
                disabled={disabled}
                className="h-4 w-4 accent-[#5B3BEA]"
              />
              {t('bsNow')}
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="radio"
                name="bulk-when"
                checked={isScheduled}
                onChange={() => onScheduledChange(true)}
                disabled={disabled}
                className="h-4 w-4 accent-[#5B3BEA]"
              />
              {t('bsLater')}
            </label>
            {isScheduled && (
              <input
                type="datetime-local"
                value={scheduledDateTime}
                onChange={(e) => onScheduledDateTimeChange(e.target.value)}
                min={new Date().toISOString().slice(0, 16)}
                aria-label={t('bsLater')}
                className="input-field w-auto px-2 py-1.5 text-sm"
              />
            )}
          </div>
        </Row>

        <Row label={t('bsSpeed')}>
          <div role="radiogroup" aria-label={t('bsSpeed')} className="flex flex-wrap gap-2">
            {DELAY_OPTIONS.map((seconds) => {
              const on = messageDelay === seconds;
              return (
                <button
                  key={seconds}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={disabled}
                  onClick={() => onDelayChange(seconds)}
                  className={`h-8 rounded-full border px-3 text-sm transition-colors disabled:opacity-50 ${
                    on
                      ? 'border-[#5B3BEA] bg-[#F3F0FF] font-medium text-[#4A2BC9] dark:border-[#7C63F7] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
                      : 'border-gray-200 text-gray-600 hover:border-gray-300 dark:border-gray-600 dark:text-gray-300'
                  }`}
                >
                  {formatDelay(seconds, t)}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs leading-5 text-gray-500 dark:text-gray-400">
            {recipientCount > 1
              ? t('bsSpeedHint', { interval: formatDelay(messageDelay, t), count: recipientCount, duration: formatDuration(estimate, t) })
              : t('bsSpeedHintSingle', { interval: formatDelay(messageDelay, t) })}
          </p>
        </Row>
      </dl>

      <RecipientSafetyNotice summary={recipientSafetySummary} className="mt-3" />
    </section>
  );
};

export default ReviewStep;
