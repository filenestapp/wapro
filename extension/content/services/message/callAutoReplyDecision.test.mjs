import assert from 'node:assert/strict';
import {
  normalizeCallAutoReplySettings,
  resolveCallAutoReplyConfig,
} from './callAutoReplyDecision.mjs';

assert.deepEqual(
  normalizeCallAutoReplySettings(undefined),
  {
    missed: { enabled: false, source: 'knowledge', customMessage: '' },
    rejected: { enabled: false, source: 'knowledge', customMessage: '' },
  },
  'missing settings should disable call auto replies'
);

assert.deepEqual(
  normalizeCallAutoReplySettings(JSON.stringify({
    missed: { enabled: true, source: 'custom', customMessage: 'Call you back soon' },
  })).missed,
  { enabled: true, source: 'custom', customMessage: 'Call you back soon' },
  'JSON string settings should be parsed'
);

assert.deepEqual(
  resolveCallAutoReplyConfig({
    callOutcome: 'Missed',
    settings: {
      missed: { enabled: true, source: 'custom', customMessage: 'I missed your call. How can I help?' },
    },
  }),
  {
    enabled: true,
    outcome: 'missed',
    source: 'custom',
    customMessage: 'I missed your call. How can I help?',
  },
  'missed call should use missed custom settings'
);

assert.deepEqual(
  resolveCallAutoReplyConfig({
    callOutcome: 'Rejected',
    settings: {
      rejected: { enabled: true, source: 'knowledge', customMessage: 'Ignored for knowledge source' },
    },
  }),
  {
    enabled: true,
    outcome: 'rejected',
    source: 'knowledge',
    customMessage: '',
  },
  'rejected call should use knowledge source without custom fallback'
);

assert.equal(
  resolveCallAutoReplyConfig({
    callOutcome: 'Missed',
    settings: {
      missed: { enabled: false, source: 'custom', customMessage: 'Disabled' },
    },
  })?.enabled,
  false,
  'disabled missed call settings should not reply'
);

assert.equal(
  resolveCallAutoReplyConfig({
    callOutcome: 'Completed',
    settings: {
      missed: { enabled: true, source: 'custom', customMessage: 'No reply' },
    },
  }),
  null,
  'non missed/rejected calls should not reply'
);

console.log('callAutoReplyDecision tests passed');
