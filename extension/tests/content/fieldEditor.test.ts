import { describe, expect, it } from 'vitest';
import { FieldEditor } from '../../content/services/chatMessage/editors/FieldEditor';

describe('FieldEditor field layout', () => {
  it('updates legacy dependent fields for both metadata formats', () => {
    const editor = new FieldEditor();
    const { fields } = editor.createEditableFields(editor.parseResultDataToFields({
      region: { name: 'Region', value: 'north', type: 'select', options: ['north', 'south'] },
      city: { name: 'City', value: 'A', type: 'select', options: ['A'], depends_on: 'region',
        values_by_dependency: { south: 'B' }, options_by_dependency: { south: [{ label: 'Beta', value: 'B' }] } },
      zone: { name: 'Zone', value: '7', dependsOn: 'region', valuesByDependency: { south: '9' } },
    }));
    const region = fields[0].selectElement!;
    region.value = 'south';
    region.dispatchEvent(new Event('change'));
    expect(fields[1].selectElement?.value).toBe('B');
    expect(fields[1].selectElement?.options[0].text).toBe('Beta');
    expect(fields[2].inputElement.value).toBe('9');
  });

  it('shows a field name as text, with a marker for required fields', () => {
    const editor = new FieldEditor();
    const name = '<img src=x onerror=alert(1)>';
    const { fieldsContainer: container } = editor.createEditableFields(editor.parseResultDataToFields({
      first: { name, value: 'a', required: true },
      second: { name: 'Plain', value: 'b' },
    }));
    const [first, second] = container.querySelectorAll('label');
    expect(container.querySelector('img')).toBeNull();
    expect(first.textContent).toBe(`*${name}:`);
    expect(first.querySelector('span')?.textContent).toBe('*');
    expect(second.textContent).toBe('Plain:');
  });

  it('keeps numeric IDs selectable with their original labels', () => {
    const editor = new FieldEditor();
    const data = editor.parseResultDataToFields({
      product: { name: 'Product', value: 2, type: 'select', options: [1, { label: 'Second', value: 2 }] },
    });
    const select = editor.createEditableFields(data).fields[0].selectElement!;
    expect(select.value).toBe('2');
    expect(select.selectedOptions[0].text).toBe('Second');
  });

  it('discards malformed legacy options without dropping the field value', () => {
    const [field] = new FieldEditor().parseResultDataToFields({
      status: { name: 'Status', value: 'draft', options: 'bad', type: 'select' },
    });
    expect(field.options).toBeUndefined();
    expect(field.value).toBe('draft');
  });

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
