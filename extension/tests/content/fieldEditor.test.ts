import { describe, expect, it } from 'vitest';
import { FieldEditor } from '../../content/services/chatMessage/editors/FieldEditor';

describe('FieldEditor field layout', () => {
  it('uses backend field_order and keeps description as textarea', () => {
    const editor = new FieldEditor();

    const fields = editor.parseResultDataToFields({
      type: 'object',
      field_order: ['reference_driver_id', 'driver_name', 'phone', 'description'],
      properties: {
        description: { name: 'Description', type: 'string', value: 'extra notes' },
        driver_name: { name: 'Driver Name', type: 'string', value: 'CURRENT DRIVER' },
        reference_driver_id: {
          name: 'Driver',
          type: 'select',
          value: 'driver-current',
          options: [{ value: 'driver-current', label: 'CURRENT DRIVER' }],
        },
        phone: { name: 'Phone', type: 'string', value: '81111111' },
      },
    });

    expect(fields.map(field => field.key)).toEqual([
      'reference_driver_id',
      'driver_name',
      'phone',
      'description',
    ]);
    expect(fields.at(-1)?.type).toBe('textarea');

    const editable = editor.createEditableFields(fields);
    const description = editable.fields.find(field => field.key === 'description');
    expect(description?.inputElement.tagName).toBe('TEXTAREA');
  });

  it('preserves source order when backend field_order is not provided', () => {
    const editor = new FieldEditor();

    const fields = editor.parseResultDataToFields({
      type: 'object',
      properties: {
        description: { name: 'Description', type: 'string', value: 'extra notes' },
        driver_name: { name: 'Driver Name', type: 'string', value: 'CURRENT DRIVER' },
        reference_driver_id: {
          name: 'Driver',
          type: 'select',
          value: 'driver-current',
          options: [{ value: 'driver-current', label: 'CURRENT DRIVER' }],
        },
      },
    });

    expect(fields.map(field => field.key)).toEqual([
      'description',
      'driver_name',
      'reference_driver_id',
    ]);
    expect(fields[0].type).toBe('textarea');
  });
});
