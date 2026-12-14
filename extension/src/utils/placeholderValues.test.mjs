import assert from 'node:assert/strict';
import { replaceCustomPlaceholders } from './placeholderValues.js';

assert.equal(
  replaceCustomPlaceholders('Plate {plate}, customer {name}', {
    customData: {
      placeholders: {
        plate: 'SNX12234',
        name: 'Trump',
      },
    },
  }),
  'Plate SNX12234, customer Trump'
);

assert.equal(
  replaceCustomPlaceholders('Missing {unknown}', {
    customData: {
      placeholders: {
        plate: 'SNX12234',
      },
    },
  }),
  'Missing {unknown}'
);

assert.equal(
  replaceCustomPlaceholders('Case {plate}', {
    placeholders: {
      Plate: 'SNX12234',
    },
  }),
  'Case SNX12234'
);

console.log('placeholderValues tests passed');
