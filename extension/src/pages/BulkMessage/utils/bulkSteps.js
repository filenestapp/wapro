import {
  MIN_MESSAGE_DELAY_SECONDS,
  MAX_DELAY_JITTER_SECONDS,
  DELAY_JITTER_RATIO,
  BATCH_REST_SIZE,
  BATCH_REST_SECONDS,
} from '../../../services/campaignPacing';

export const DELAY_OPTIONS = [10, 20, 30, 60, 120, 3600];

/**
 * Expected time, in seconds, to send to `count` people with a base delay of `delaySeconds`.
 * Mirrors SendCampaignMessage: one wait between messages (base delay plus a random
 * extra of up to half of it, capped at 30 s, so on average a quarter) and a 90 s
 * rest after every 25 messages.
 */
export function estimateSendSeconds(count, delaySeconds) {
  if (!count || count <= 1) return 0;
  const base = Math.max(Number(delaySeconds) || MIN_MESSAGE_DELAY_SECONDS, MIN_MESSAGE_DELAY_SECONDS);
  const averageJitter = Math.min(base * DELAY_JITTER_RATIO, MAX_DELAY_JITTER_SECONDS) / 2;
  const waits = count - 1;
  const rests = Math.floor(waits / BATCH_REST_SIZE);
  return Math.round(waits * (base + averageJitter) + rests * BATCH_REST_SECONDS);
}

/** Splits seconds into whole hours and minutes, rounding up to at least one minute. */
export function splitDuration(seconds) {
  const totalMinutes = Math.max(1, Math.ceil(seconds / 60));
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
}

/** What the message step holds, for the step summary and the review list. */
export function summarizeMessage({ messageType, messageContent, isRandomTextMode, randomTexts, messageMedia }) {
  const versions = isRandomTextMode ? (randomTexts || []).filter((text) => text && text.trim()) : [];
  const text = (isRandomTextMode ? versions[0] : messageContent)?.trim() || '';
  const mediaCount = Array.isArray(messageMedia) ? messageMedia.length : messageMedia ? 1 : 0;
  return {
    type: messageType || 'text',
    text,
    versionCount: versions.length,
    mediaCount,
    isEmpty: (messageType || 'text') === 'text' && !text && mediaCount === 0,
  };
}
