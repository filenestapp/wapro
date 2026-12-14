import { describe, expect, it } from 'vitest';
import { getDependentFieldUpdates } from '../../content/services/chatMessage/editors/FieldDependencySync.mjs';

describe('getDependentFieldUpdates option dependencies', () => {
  it('returns dependent select options and value for the changed dependency', () => {
    const fields = [
      { key: 'contract_number', value: 'CN-OLD' },
      {
        key: 'reference_driver_id',
        dependsOn: 'contract_number',
        valuesByDependency: { 'CN-OLD': 'driver-old', 'CN-CURRENT': 'driver-current' },
        optionsByDependency: {
          'CN-OLD': [{ value: 'driver-old', label: 'OLD DRIVER' }, { value: 'OTHER', label: 'Other' }],
          'CN-CURRENT': [
            { value: 'driver-current', label: 'CURRENT DRIVER' },
            { value: 'driver-second', label: 'SECOND DRIVER' },
            { value: 'OTHER', label: 'Other' },
          ],
        },
      },
    ];

    expect(getDependentFieldUpdates('contract_number', 'CN-CURRENT', fields)).toEqual([
      {
        key: 'reference_driver_id',
        value: 'driver-current',
        options: [
          { value: 'driver-current', label: 'CURRENT DRIVER' },
          { value: 'driver-second', label: 'SECOND DRIVER' },
          { value: 'OTHER', label: 'Other' },
        ],
      },
    ]);
  });
});
