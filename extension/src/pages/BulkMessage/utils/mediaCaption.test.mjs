import assert from 'node:assert/strict';
import { getMediaCaptionText, hasMediaCaptionText } from './mediaCaption.js';

assert.equal(getMediaCaptionText('legacy caption'), 'legacy caption');
assert.equal(getMediaCaptionText({ type: 'single', value: 'single caption' }), 'single caption');
assert.equal(getMediaCaptionText({ type: 'single', value: [['nested caption', '', '']] }), 'nested caption');
assert.equal(
  getMediaCaptionText({ type: 'random', value: ['first variation', '', 'second variation'] }),
  'first variation\nsecond variation'
);
assert.equal(getMediaCaptionText({ type: 'single', value: { type: 'unexpected', value: 'bad' } }), '[object Object]');
assert.equal(hasMediaCaptionText({ type: 'single', value: '' }), false);
assert.equal(hasMediaCaptionText({ type: 'single', value: 'ok' }), true);

console.log('mediaCaption tests passed');
