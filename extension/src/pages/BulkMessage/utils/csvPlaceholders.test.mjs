import assert from 'node:assert/strict';
import {
  normalizePlaceholderKey,
  parseBulkCsvWithPlaceholders,
  parseCsvRows,
} from './csvPlaceholders.js';

const normalizePhoneNumber = (phone) => {
  const clean = String(phone || '').replace(/[^0-9]/g, '');
  if (!clean || clean.length < 8) return null;
  return clean.length === 8 ? `65${clean}` : clean;
};

assert.deepEqual(parseCsvRows('phone,plate,name\n65123456,SNX12234,Trump'), [
  ['phone', 'plate', 'name'],
  ['65123456', 'SNX12234', 'Trump'],
]);

assert.deepEqual(parseCsvRows('phone,name\n65123456,"Trump, Donald"'), [
  ['phone', 'name'],
  ['65123456', 'Trump, Donald'],
]);

assert.equal(normalizePlaceholderKey(' Plate Number '), 'plate_number');
assert.equal(normalizePlaceholderKey('{Name}'), 'name');

assert.deepEqual(
  parseBulkCsvWithPlaceholders('phone, plate, name\n65123456, SNX12234, Trump', normalizePhoneNumber),
  [{
    phone: '6565123456',
    placeholders: {
      plate: 'SNX12234',
      name: 'Trump',
    },
    placeholderHeaders: ['plate', 'name'],
  }]
);

assert.deepEqual(
  parseBulkCsvWithPlaceholders('81234567,hello', normalizePhoneNumber),
  [{
    phone: '6581234567',
    placeholders: {
      message: 'hello',
    },
    placeholderHeaders: ['message'],
  }]
);

console.log('csvPlaceholders tests passed');
