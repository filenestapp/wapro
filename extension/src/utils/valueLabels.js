// Values of the data model, such as a status or a type, are stored and compared in English.
// These are the keys of the texts that a person reads instead.
// tests/content/valueLabels.test.ts fails when a value of the data model has no text here.

export const VALUE_LABELS = {
  campaignStatus: {
    draft: 'campaignStatus_draft',
    scheduled: 'campaignStatus_scheduled',
    running: 'campaignStatus_running',
    completed: 'campaignStatus_completed',
    failed: 'campaignStatus_failed',
    paused: 'campaignStatus_paused',
    cancelled: 'campaignStatus_cancelled',
  },
  sendStatus: {
    success: 'sendStatus_success',
    failed: 'sendStatus_failed',
    pending: 'sendStatus_pending',
    sent: 'sendStatus_sent',
  },
  ackStatus: {
    sent: 'sent',
    delivered: 'delivered',
    read: 'read',
    failed: 'ackStatus_failed',
  },
  mediaType: {
    image: 'mlType_image',
    video: 'mlType_video',
    audio: 'mlType_audio',
    document: 'mlType_document',
    other: 'mlType_other',
  },
  promptType: {
    sentiment: 'sentimentAnalysis',
    topic: 'topicAnalysis',
    behavior: 'behaviorAnalysis',
    custom: 'custom',
  },
  reportStatus: {
    completed: 'reportStatus_completed',
    failed: 'reportStatus_failed',
    processing: 'reportStatus_processing',
  },
  callType: {
    voice: 'voiceCall',
    video: 'videoCall',
  },
};

/** The key of the text for a value. A value that is not known, such as one of a newer version, is "Unknown". */
export const valueKey = (kind, value) => {
  const labels = VALUE_LABELS[kind];
  const known = String(value ?? '').toLowerCase();
  return Object.hasOwn(labels, known) ? labels[known] : 'valueUnknown';
};

export const valueLabel = (kind, value, t) => t(valueKey(kind, value));

/** Some code finds the campaigns of a CSV file by this start of their saved name, so only the shown one is translated. */
export const campaignTitle = (campaign, t) => {
  const date = campaign?.name?.match(/^CSV Campaign (.+)$/)?.[1];
  return date ? t('csvCampaignName', { date }) : campaign?.name;
};
