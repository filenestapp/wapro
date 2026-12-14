import assert from 'node:assert/strict';
import { getDependentFieldUpdates } from './FieldDependencySync.mjs';

const fields = [
  {
    key: 'contract_number',
    value: 'CN-OLD',
  },
  {
    key: 'driver_name',
    dependsOn: 'contract_number',
    valuesByDependency: {
      'CN-OLD': 'OLD DRIVER',
      'CN-CURRENT': 'CURRENT DRIVER',
    },
  },
  {
    key: 'phone',
    dependsOn: 'contract_number',
    valuesByDependency: {
      'CN-OLD': '80000000',
      'CN-CURRENT': '81111111',
    },
  },
];

assert.deepEqual(getDependentFieldUpdates('contract_number', 'CN-CURRENT', fields), [
  { key: 'driver_name', value: 'CURRENT DRIVER' },
  { key: 'phone', value: '81111111' },
]);

assert.deepEqual(getDependentFieldUpdates('contract_number', 'UNKNOWN', fields), [
  { key: 'driver_name', value: '' },
  { key: 'phone', value: '' },
]);

console.log('FieldDependencySync tests passed');
