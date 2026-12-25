import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';
import { getDependentFieldUpdates, getFieldKey } from './FieldDependencySync.mjs';

/**
 * Field data structure for editable fields
 */
export interface FieldData {
  /** Field key (internal identifier) */
  key: string;
  /** Display name for the field */
  name: string;
  /** Current field value */
  value: string;
  /** Original key before transformation (optional) */
  originalKey?: string;
  /** Field input type (default: 'string') */
  type?: 'string' | 'date' | 'datetime' | 'number' | 'select' | 'textarea';
  /** Options for select type */
  options?: SelectOptionInput[];
  /** Whether field is required */
  required?: boolean;
  /** Controller field key that drives this field value */
  dependsOn?: string;
  /** Value mapping keyed by controller field value */
  valuesByDependency?: Record<string, string>;
  /** Select options keyed by controller field value */
  optionsByDependency?: Record<string, SelectOptionInput[]>;
}

type SelectOptionInput = string | { value?: string; label?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function legacyOptions(options: unknown): SelectOptionInput[] | undefined {
  if (!Array.isArray(options)) return undefined;
  const result: SelectOptionInput[] = [];
  for (const option of options) {
    if (typeof option === 'string' || typeof option === 'number') {
      result.push(String(option));
    } else if (isRecord(option) && ('value' in option || 'label' in option)) {
      // Legacy backends also return numeric IDs. DOM option values are strings.
      result.push({
        value: String(option.value ?? option.label ?? ''),
        label: String(option.label ?? option.value ?? ''),
      });
    }
  }
  return result;
}

function legacyMetadata(field: Record<string, unknown>) {
  const { type, options, required } = field;
  const dependsOn = field.depends_on || field.dependsOn;
  const values = field.values_by_dependency || field.valuesByDependency;
  const choices = field.options_by_dependency || field.optionsByDependency;
  const optionsByDependency = isRecord(choices)
    ? Object.fromEntries(Object.entries(choices).flatMap(([key, list]) => {
        const normalized = legacyOptions(list);
        return normalized ? [[key, normalized] as const] : [];
      }))
    : undefined;
  const fieldType: FieldData['type'] = type === 'select' || type === 'date' || type === 'datetime'
    || type === 'textarea' || type === 'number' ? type : 'string';
  return {
    type: fieldType,
    options: legacyOptions(options),
    required: required === true,
    dependsOn: typeof dependsOn === 'string' ? dependsOn : undefined,
    valuesByDependency: isRecord(values)
      ? Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v ?? '')])) : undefined,
    optionsByDependency,
  };
}

/**
 * Editable field with input element reference
 */
export interface EditableField extends FieldData {
  /** HTML input element for the field */
  inputElement: HTMLInputElement | HTMLTextAreaElement;
  /** HTML select element (for select type fields) */
  selectElement?: HTMLSelectElement;
}

/**
 * Result of createEditableFields method
 */
export interface EditableFieldsResult {
  /** Container element with all fields */
  fieldsContainer: HTMLElement;
  /** Array of editable fields with input references */
  fields: EditableField[];
  /** Original field data for reference */
  originalData: FieldData[];
}

/**
 * FieldEditor - Manages creation, editing, and formatting of form fields

Handles parsing of result data into editable fields, field creation,
value collection, and formatting for different output formats.
*/
export class FieldEditor extends Singleton<FieldEditor> {
  constructor() {
    super();
  }

  /**
   * Parse result data into field structure
   *
   * Handles various data formats:
   * - Extended format with type/options/required: {name, value, type, options, required}
   * - Objects with name/value properties: {name: "Label", value: "data"}
   * - Nested objects: stringified as JSON
   * - Simple key-value pairs: direct mapping
   * - JSON strings: parsed and processed
   * - Primitive values: wrapped in single field
   *
   * @param resultData - Raw result data from API or workflow
   * @returns Array of field data structures
   */
  parseResultDataToFields(resultData: any): FieldData[] {
    const fields: FieldData[] = [];
    let fieldOrder: string[] | undefined;

    try {
      // Try to parse as JSON
      let data = resultData;

      // If resultData has a data property, use that
      if (resultData?.data) {
        data = resultData.data;
      }
      fieldOrder = this.parseFieldOrder(data?.field_order || data?.fieldOrder);

      // Check if this is the new object type format
      if (data?.type === 'object' && data?.properties) {
        // New format: {type: "object", properties: {...}}
        Object.entries(data.properties).forEach(([key, fieldDef]: [string, any]) => {
          const field: FieldData = {
            key: key,
            name: fieldDef?.name || key,
            value: String(fieldDef?.value ?? ''),
            originalKey: key,
            type: fieldDef?.type || 'string',
            options: fieldDef?.options,
            required: fieldDef?.required || false,
            dependsOn: fieldDef?.depends_on || fieldDef?.dependsOn,
            valuesByDependency: fieldDef?.values_by_dependency || fieldDef?.valuesByDependency,
            optionsByDependency: fieldDef?.options_by_dependency || fieldDef?.optionsByDependency
          };
          fields.push(field);
        });
      } else if (typeof data === 'object' && data !== null) {
        // Legacy format handling
        Object.entries(data).forEach(([key, value]) => {
          if (isRecord(value) && 'name' in value && 'value' in value) {
            // Format: {name: xxx, value: xxx} (with optional type/options/required)
            fields.push({
              key: key,
              name: String(value.name),
              value: String(value.value ?? ''),
              originalKey: key,
              ...legacyMetadata(value),
            });
          } else if (typeof value === 'object' && value !== null) {
            // Nested object - stringify it
            fields.push({
              key: key,
              name: key,
              value: JSON.stringify(value),
              originalKey: key,
              type: 'string'
            });
          } else {
            // Simple key-value format
            fields.push({
              key: key,
              name: key,
              value: String(value ?? ''),
              originalKey: key,
              type: 'string'
            });
          }
        });
      } else if (typeof data === 'string') {
        // Try to parse string as JSON
        try {
          const parsed = JSON.parse(data);
          if (typeof parsed === 'object' && parsed !== null) {
            return this.parseResultDataToFields(parsed);
          } else {
            // Single value
            fields.push({
              key: 'result',
              name: 'Result',
              value: String(parsed),
              originalKey: 'result',
              type: 'string'
            });
          }
        } catch {
          // Not JSON, treat as single value
          fields.push({
            key: 'result',
            name: 'Result',
            value: data,
            originalKey: 'result',
            type: 'string'
          });
        }
      } else {
        // Primitive value
        fields.push({
          key: 'result',
          name: 'Result',
          value: String(data ?? ''),
          originalKey: 'result',
          type: 'string'
        });
      }
    } catch (error) {
      debugLogger.error('[FieldEditor] Error parsing result data:', error);
      // Fallback to raw string
      fields.push({
        key: 'result',
        name: 'Result',
        value: String(resultData ?? ''),
        originalKey: 'result',
        type: 'string'
      });
    }

    const normalizedFields = this.normalizeFieldLayout(fields, fieldOrder);
    debugLogger.log(`[FieldEditor] Parsed ${normalizedFields.length} fields from result data`);
    return normalizedFields;
  }

  /**
   * Create editable fields container with input elements
   *
   * Creates a styled container with labeled input fields for each field.
   * Each input is editable and stores its metadata in dataset attributes.
   * Supports different input types: string, date, datetime, number, select
   *
   * @param fieldData - Array of field data structures
   * @returns Object containing container, fields array, and original data
   */
  createEditableFields(fieldData: FieldData[]): EditableFieldsResult {
    const fieldsContainer = document.createElement('div');
    fieldsContainer.style.cssText = `
      background: #f8f9fa;
      border: 1px solid #e9ecef;
      border-radius: 5px;
      padding: 15px;
      max-height: 60vh;
      overflow-y: auto;
      margin-bottom: 15px;
    `;

    const fields: EditableField[] = [];

    fieldData.forEach((field) => {
      const fieldRow = document.createElement('div');
      fieldRow.style.cssText = `
        display: flex;
        align-items: center;
        gap: 10px;
        margin-bottom: 10px;
        padding: 8px;
        background: #fff;
        border-radius: 4px;
        border: 1px solid #dee2e6;
      `;

      // Field name/label with required marker
      const nameLabel = document.createElement('label');
      if (field.required) {
        const requiredMarker = document.createElement('span');
        requiredMarker.style.cssText = 'color: #dc3545; margin-right: 4px;';
        requiredMarker.textContent = '*';
        nameLabel.appendChild(requiredMarker);
      }
      // The name can come from an external system: text only.
      nameLabel.append(`${field.name}:`);
      nameLabel.style.cssText = `
        min-width: 120px;
        font-weight: 500;
        color: #495057;
        font-size: 14px;
        flex-shrink: 0;
      `;

      // Create input element based on type
      if (field.type === 'select' && field.options && field.options.length > 0) {
        // Select dropdown
        const select = document.createElement('select') as HTMLSelectElement;
        select.dataset.key = field.key;
        select.dataset.originalKey = field.originalKey || field.key;
        select.dataset.name = field.name;
        select.style.cssText = `
          flex: 1;
          padding: 6px 10px;
          border: 1px solid #ced4da;
          border-radius: 4px;
          font-size: 14px;
          color: #333;
          background: #fff;
          cursor: pointer;
        `;

        // Add options
        field.options.forEach((option) => {
          const normalizedOption = this.normalizeSelectOption(option);
          const optElement = document.createElement('option');
          optElement.value = normalizedOption.value;
          optElement.textContent = normalizedOption.label;
          if (normalizedOption.value === field.value) {
            optElement.selected = true;
          }
          select.appendChild(optElement);
        });

        // Store with both inputElement (dummy) and selectElement
        const dummyInput = document.createElement('input');
        dummyInput.type = 'hidden';
        dummyInput.value = field.value;

        fields.push({
          ...field,
          inputElement: dummyInput,
          selectElement: select
        });

        fieldRow.appendChild(nameLabel);
        fieldRow.appendChild(select);
      } else if (field.type === 'textarea') {
        const textarea = document.createElement('textarea');
        textarea.dataset.key = field.key;
        textarea.dataset.originalKey = field.originalKey || field.key;
        textarea.dataset.name = field.name;
        textarea.value = field.value;
        textarea.rows = 4;
        textarea.style.cssText = `
          flex: 1;
          padding: 6px 10px;
          border: 1px solid #ced4da;
          border-radius: 4px;
          font-size: 14px;
          color: #333;
          background: #fff;
          resize: vertical;
          min-height: 88px;
          font-family: inherit;
        `;

        fields.push({
          ...field,
          inputElement: textarea
        });

        fieldRow.style.alignItems = 'flex-start';
        fieldRow.appendChild(nameLabel);
        fieldRow.appendChild(textarea);
      } else {
        // Input element
        const input = document.createElement('input');
        input.dataset.key = field.key;
        input.dataset.originalKey = field.originalKey || field.key;
        input.dataset.name = field.name;

        // Set input type based on field type
        switch (field.type) {
          case 'date':
            input.type = 'date';
            break;
          case 'datetime':
            input.type = 'datetime-local';
            break;
          case 'number':
            input.type = 'number';
            break;
          case 'string':
          default:
            input.type = 'text';
            break;
        }

        input.value = field.value;
        input.style.cssText = `
          flex: 1;
          padding: 6px 10px;
          border: 1px solid #ced4da;
          border-radius: 4px;
          font-size: 14px;
          color: #333;
          background: #fff;
        `;

        // Store input reference
        fields.push({
          ...field,
          inputElement: input
        });

        fieldRow.appendChild(nameLabel);
        fieldRow.appendChild(input);
      }

      fieldsContainer.appendChild(fieldRow);
    });

    this.bindDependentSelectFields(fields);

    debugLogger.log(`[FieldEditor] Created editable container with ${fields.length} fields`);
    return { fieldsContainer, fields, originalData: fieldData };
  }

  private parseFieldOrder(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) {
      return undefined;
    }
    const order = value
      .map(item => String(item ?? '').trim())
      .filter(Boolean);
    return order.length > 0 ? order : undefined;
  }

  private normalizeFieldLayout(fields: FieldData[], fieldOrder?: string[]): FieldData[] {
    const normalizedFields = fields.map(field => this.normalizeFieldType(field));
    if (!fieldOrder) {
      return normalizedFields;
    }

    const orderByKey = new Map(fieldOrder.map((key, index) => [key, index]));
    return normalizedFields
      .map((field, index) => ({ field, index }))
      .sort((left, right) => {
        const leftOrder = orderByKey.get(getFieldKey(left.field));
        const rightOrder = orderByKey.get(getFieldKey(right.field));
        if (leftOrder === undefined && rightOrder === undefined) {
          return left.index - right.index;
        }
        if (leftOrder === undefined) {
          return 1;
        }
        if (rightOrder === undefined) {
          return -1;
        }
        if (leftOrder !== rightOrder) {
          return leftOrder - rightOrder;
        }
        return left.index - right.index;
      })
      .map(item => item.field);
  }

  private normalizeFieldType(field: FieldData): FieldData {
    if (getFieldKey(field) === 'description') {
      return { ...field, type: 'textarea' };
    }
    return field;
  }

  private bindDependentSelectFields(fields: EditableField[]): void {
    fields.forEach(field => {
      if (!field.selectElement) {
        return;
      }

      field.selectElement.addEventListener('change', () => {
        const changedKey = getFieldKey(field);
        const updates: Pick<FieldData, 'key' | 'value' | 'options'>[] =
          getDependentFieldUpdates(changedKey, field.selectElement!.value, fields);
        updates.forEach(update => {
          const target = fields.find(item => getFieldKey(item) === update.key);
          if (!target) {
            return;
          }
          if (update.options && target.selectElement) {
            this.setSelectOptions(target, update.options);
          }
          this.setFieldCurrentValue(target, update.value);
        });
      });
    });
  }

  private setSelectOptions(field: EditableField, options: SelectOptionInput[]): void {
    if (!field.selectElement) {
      return;
    }
    field.selectElement.innerHTML = '';
    options.forEach(optionValue => {
      const normalizedOption = this.normalizeSelectOption(optionValue);
      const option = document.createElement('option');
      option.value = normalizedOption.value;
      option.textContent = normalizedOption.label;
      field.selectElement!.appendChild(option);
    });
    field.options = options;
  }

  private normalizeSelectOption(option: SelectOptionInput): { value: string; label: string } {
    if (typeof option === 'string') {
      return { value: option, label: option };
    }
    const value = String(option?.value ?? option?.label ?? '');
    const label = String(option?.label ?? option?.value ?? '');
    return { value, label };
  }

  private setFieldCurrentValue(field: EditableField, value: string): void {
    if (field.selectElement) {
      const hasOption = Array.from(field.selectElement.options).some(option => option.value === value);
      if (!hasOption) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        field.selectElement.appendChild(option);
      }
      field.selectElement.value = value;
    }
    field.inputElement.value = value;
  }

  /**
   * Format fields as text for message sending
   *
   * Reads current values from input elements and formats as:
   * FieldName1: value1
   * FieldName2: value2
   *
   * @param fields - Array of editable fields with input references
   * @returns Formatted text string ready for WhatsApp message
   */
  formatFieldsAsText(fields: EditableField[]): string {
    const lines = fields.flatMap(field => {
      const currentValue = field.selectElement?.value || field.inputElement.value;
      return currentValue.trim() ? [`${field.name}: ${currentValue}`] : [];
    });

    const result = lines.join('\n');
    debugLogger.log('[FieldEditor] Formatted fields as text');
    return result;
  }

  /**
   * Collect field values and reconstruct as JSON for workflow execution
   *
   * Detects original data structure and rebuilds it accordingly:
   * - If original had {name, value} structure → rebuild as {key: {name, value}}
   * - Otherwise → rebuild as simple {key: value}
   *
   * @param fields - Array of editable fields with input references
   * @param originalData - Original field data for structure detection
   * @returns JSON string of reconstructed data
   */
  collectFieldsAsJSON(fields: EditableField[], originalData: FieldData[]): string {
    // Try to detect original structure and rebuild it
    // Check if any field has a value that looks like a JSON object with name/value structure
    const hasNameValueStructure = originalData.some((field: FieldData) => {
      try {
        // Try to parse the value as JSON to check for name/value structure
        const parsed = JSON.parse(field.value);
        return typeof parsed === 'object' && parsed !== null && 'name' in parsed && 'value' in parsed;
      } catch {
        return false;
      }
    });

    let result: any;

    if (hasNameValueStructure) {
      // Rebuild as {key: {name, value}} format
      result = {};
      fields.forEach(field => {
        const currentValue = field.selectElement?.value || field.inputElement.value;
        result[field.originalKey || field.key] = {
          name: field.name,
          value: currentValue
        };
      });
      debugLogger.log('[FieldEditor] Collected fields as name/value structure JSON');
    } else {
      // Rebuild as simple {key: value} format
      result = {};
      fields.forEach(field => {
        const currentValue = field.selectElement?.value || field.inputElement.value;
        result[field.originalKey || field.key] = currentValue;
      });
      debugLogger.log('[FieldEditor] Collected fields as simple key/value JSON');
    }

    return JSON.stringify(result);
  }

  /**
   * Validate field values
   *
   * Checks if required fields have non-empty values.
   *
   * @param fields - Array of editable fields to validate
   * @returns Object with validation result and error messages
   */
  validateFields(fields: EditableField[]): { isValid: boolean; errors: string[] } {
    const errors: string[] = [];

    fields.forEach(field => {
      // Only validate required fields
      const currentValue = field.selectElement?.value || field.inputElement.value;
      if (field.required && !currentValue.trim()) {
        errors.push(`${field.name} is required`);
      }
    });

    const isValid = errors.length === 0;
    if (!isValid) {
      debugLogger.warn('[FieldEditor] Field validation failed:', errors);
    } else {
      debugLogger.log('[FieldEditor] All required fields validated successfully');
    }

    return { isValid, errors };
  }

  /**
   * Update field values from data object
   *
   * Updates input element values based on provided data object.
   *
   * @param fields - Array of editable fields to update
   * @param data - Data object with new values
   */
  updateFieldValues(fields: EditableField[], data: Record<string, any>): void {
    let updatedCount = 0;

    fields.forEach(field => {
      const key = field.originalKey || field.key;
      if (key in data) {
        const newValue = String(data[key]);
        if (field.selectElement) {
          // Update select element
          field.selectElement.value = newValue;
        } else {
          // Update input element
          field.inputElement.value = newValue;
        }
        updatedCount++;
      }
    });

    debugLogger.log(`[FieldEditor] Updated ${updatedCount} field values`);
  }

  /**
   * Reset fields to original values
   *
   * Resets all input elements to their initial values.
   *
   * @param fields - Array of editable fields to reset
   */
  resetFields(fields: EditableField[]): void {
    fields.forEach(field => {
      field.inputElement.value = field.value;
    });
    debugLogger.log(`[FieldEditor] Reset ${fields.length} fields to original values`);
  }

  /**
   * Get field count summary
   *
   * @param fields - Array of editable fields
   * @returns Summary object with field statistics
   */
  getFieldSummary(fields: EditableField[]): { total: number; filled: number; empty: number } {
    const total = fields.length;
    const filled = fields.filter(f => f.inputElement.value.trim().length > 0).length;
    const empty = total - filled;

    return { total, filled, empty };
  }
}
