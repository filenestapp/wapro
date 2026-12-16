// Pacing rules for bulk sends. The sender and the send-time estimate in the
// Bulk send page both read these, so the estimate matches what really happens.
export const MIN_MESSAGE_DELAY_SECONDS = 10;
export const MAX_DELAY_JITTER_SECONDS = 30;
export const DELAY_JITTER_RATIO = 0.5;
export const BATCH_REST_SIZE = 25;
export const BATCH_REST_SECONDS = 90;
