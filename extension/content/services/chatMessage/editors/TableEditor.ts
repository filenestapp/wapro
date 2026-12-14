import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';
import { toast } from '../../../utils/toastUtils';
import { contentI18n } from '../../../services/i18nService';

/**
 * Cell type definitions for different input controls
 */
export type CellType = 'text' | 'select' | 'object' | 'table' | 'date' | 'datetime';

/**
 * Cell definition with type-specific configuration
 */
export interface CellDefinition {
  /** Type of input control */
  type: CellType;
  /** For select type: available options as key-value pairs */
  options?: Record<string, string>;
  /** For select type: default selected value */
  default?: string;
  /** For object/table type: nested structure definition */
  nestedKeys?: string[];
  nestedNames?: string[];
  nestedItems?: any[][];
}

/**
 * Table data structure for editable tables
 */
export interface TableData {
  /** Field keys (internal identifiers) */
  keys: string[];
  /** Display names for columns */
  names: string[];
  /** 2D array of cell values (can be strings, objects, or arrays) */
  items: any[][];
  /** Optional metadata fields */
  extra?: Record<string, any>;
  /** Optional cell type definitions per column key */
  cellTypes?: Record<string, CellDefinition>;
  /** Optional ordered metadata field keys */
  extraFieldOrder?: string[];
  /** Optional metadata display labels keyed by metadata field key */
  extraFieldNames?: Record<string, string>;
  /** Metadata keys that should be displayed as read-only */
  readonlyExtraKeys?: string[];
  /** Metadata keys that are editable but cannot be deleted */
  requiredExtraKeys?: string[];
  /** Metadata keys that should be hidden in UI but preserved when collecting JSON */
  hiddenExtraKeys?: string[];
  /** Item column keys that should be displayed as read-only */
  readonlyItemKeys?: string[];
}

/**
 * Result of createExtraTable method
 */
export interface ExtraTableResult {
  /** Table body element */
  tbody: HTMLTableSectionElement;
  /** Add button element */
  addBtn: HTMLButtonElement;
}

/**
 * Comprehensive table editor class for creating and managing editable tables
 * in WhatsApp extension modals. Supports both main content tables and extra
 * metadata tables with full CRUD operations.
 */
export class TableEditor extends Singleton<TableEditor> {
  /**
   * Create appropriate input control based on cell type definition
   * @param cellValue - Current cell value
   * @param cellDefinition - Type definition for the cell
   * @param rowIndex - Row index for data attributes
   * @param colIndex - Column index for data attributes
   * @param keyName - Field key for data attributes
   * @returns HTML element for the input control
   */
  private createCellInput(
    cellValue: any,
    cellDefinition: CellDefinition | undefined,
    rowIndex: number,
    colIndex: number,
    keyName: string
  ): HTMLElement {
    const cellType = cellDefinition?.type || 'text';

    switch (cellType) {
      case 'select':
        return this.createSelectInput(cellValue, cellDefinition, rowIndex, colIndex, keyName);

      case 'date':
      case 'datetime':
        return this.createDateTimeInput(cellValue, cellType, rowIndex, colIndex, keyName);

      case 'object':
      case 'table':
        return this.createNestedCell(cellValue, cellDefinition, rowIndex, colIndex, keyName);

      case 'text':
      default:
        return keyName === 'item_description'
          ? this.createLongTextInput(cellValue, rowIndex, colIndex, keyName)
          : this.createTextInput(cellValue, rowIndex, colIndex, keyName);
    }
  }

  /**
   * Create text input control
   */
  private createTextInput(
    cellValue: any,
    rowIndex: number,
    colIndex: number,
    keyName: string
  ): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = String(cellValue ?? '');
    input.dataset.row = rowIndex.toString();
    input.dataset.col = colIndex.toString();
    input.dataset.key = keyName;
    input.dataset.cellType = 'text';
    input.style.cssText = `
      width: 100%;
      padding: 6px 8px;
      border: none;
      background: transparent;
      font-size: 14px;
      color: #333;
      outline: none;
    `;

    // Add hover effect
    input.addEventListener('mouseenter', () => {
      input.style.background = '#e9ecef';
    });
    input.addEventListener('mouseleave', () => {
      input.style.background = 'transparent';
    });

    return input;
  }

  /**
   * Create long text control for item descriptions
   */
  private createLongTextInput(
    cellValue: any,
    rowIndex: number,
    colIndex: number,
    keyName: string
  ): HTMLTextAreaElement {
    const textarea = document.createElement('textarea');
    textarea.value = String(cellValue ?? '');
    textarea.dataset.row = rowIndex.toString();
    textarea.dataset.col = colIndex.toString();
    textarea.dataset.key = keyName;
    textarea.dataset.cellType = 'text';
    textarea.rows = 1;
    textarea.style.cssText = `
      width: 100%;
      min-width: 260px;
      max-width: 520px;
      padding: 7px 9px;
      border: none;
      background: transparent;
      font-size: 14px;
      line-height: 1.35;
      color: #333;
      outline: none;
      resize: none;
      overflow: hidden;
      white-space: pre-wrap;
      word-break: break-word;
      overflow-wrap: anywhere;
      font-family: inherit;
    `;

    const resize = () => {
      textarea.style.height = 'auto';
      textarea.style.height = `${Math.max(34, textarea.scrollHeight)}px`;
    };
    textarea.addEventListener('input', resize);
    requestAnimationFrame(resize);

    textarea.addEventListener('mouseenter', () => {
      textarea.style.background = '#e9ecef';
    });
    textarea.addEventListener('mouseleave', () => {
      textarea.style.background = 'transparent';
    });

    return textarea;
  }

  /**
   * Create select dropdown control
   */
  private createSelectInput(
    cellValue: any,
    cellDefinition: CellDefinition | undefined,
    rowIndex: number,
    colIndex: number,
    keyName: string
  ): HTMLSelectElement {
    const select = document.createElement('select');
    select.dataset.row = rowIndex.toString();
    select.dataset.col = colIndex.toString();
    select.dataset.key = keyName;
    select.dataset.cellType = 'select';
    select.style.cssText = `
      width: 100%;
      padding: 6px 8px;
      border: none;
      background: transparent;
      font-size: 14px;
      color: #333;
      outline: none;
      cursor: pointer;
    `;

    // Add options
    const options = cellDefinition?.options || {};
    Object.entries(options).forEach(([key, label]) => {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = label;
      select.appendChild(option);
    });

    // Set selected value
    const currentValue = String(cellValue ?? cellDefinition?.default ?? '');
    select.value = Object.keys(options).includes(currentValue) ? currentValue : '';

    // Add hover effect
    select.addEventListener('mouseenter', () => {
      select.style.background = '#e9ecef';
    });
    select.addEventListener('mouseleave', () => {
      select.style.background = 'transparent';
    });

    return select;
  }

  /**
   * Create date/datetime input control
   */
  private createDateTimeInput(
    cellValue: any,
    cellType: 'date' | 'datetime',
    rowIndex: number,
    colIndex: number,
    keyName: string
  ): HTMLInputElement {
    const input = document.createElement('input');
    input.type = cellType;
    input.dataset.row = rowIndex.toString();
    input.dataset.col = colIndex.toString();
    input.dataset.key = keyName;
    input.dataset.cellType = cellType;

    // Format value for datetime-local input
    if (cellValue) {
      if (cellType === 'datetime') {
        // Convert to ISO string format for datetime-local input (YYYY-MM-DDTHH:mm)
        const date = new Date(cellValue);
        if (!isNaN(date.getTime())) {
          const year = date.getFullYear();
          const month = String(date.getMonth() + 1).padStart(2, '0');
          const day = String(date.getDate()).padStart(2, '0');
          const hours = String(date.getHours()).padStart(2, '0');
          const minutes = String(date.getMinutes()).padStart(2, '0');
          input.value = `${year}-${month}-${day}T${hours}:${minutes}`;
        }
      } else {
        // Date only format (YYYY-MM-DD)
        const date = new Date(cellValue);
        if (!isNaN(date.getTime())) {
          const year = date.getFullYear();
          const month = String(date.getMonth() + 1).padStart(2, '0');
          const day = String(date.getDate()).padStart(2, '0');
          input.value = `${year}-${month}-${day}`;
        }
      }
    }

    input.style.cssText = `
      width: 100%;
      padding: 6px 8px;
      border: none;
      background: transparent;
      font-size: 14px;
      color: #333;
      outline: none;
      cursor: pointer;
    `;

    // Add hover effect
    input.addEventListener('mouseenter', () => {
      input.style.background = '#e9ecef';
    });
    input.addEventListener('mouseleave', () => {
      input.style.background = 'transparent';
    });

    // Add calendar icon on focus
    input.addEventListener('focus', () => {
      input.style.background = '#f0f0f0';
    });
    input.addEventListener('blur', () => {
      input.style.background = 'transparent';
    });

    return input;
  }

  /**
   * Create nested object/table cell with expandable view
   */
  private createNestedCell(
    cellValue: any,
    cellDefinition: CellDefinition | undefined,
    rowIndex: number,
    colIndex: number,
    keyName: string
  ): HTMLElement {
    const container = document.createElement('div');
    container.style.cssText = `
      position: relative;
      width: 100%;
      padding: 4px 0;
    `;

    // Create summary display
    const summary = document.createElement('div');
    summary.dataset.cellType = 'nested';
    summary.dataset.row = rowIndex.toString();
    summary.dataset.col = colIndex.toString();
    summary.dataset.key = keyName;
    summary.dataset.expanded = 'false';

    // Store actual value
    (summary as any)._nestedValue = cellValue;
    (summary as any)._nestedDefinition = cellDefinition;

    const displayValue = this.formatNestedValue(cellValue, cellDefinition);
    summary.textContent = displayValue;
    summary.style.cssText = `
      padding: 6px 8px;
      cursor: pointer;
      font-size: 14px;
      color: #333;
      background: #f8f9fa;
      border-radius: 4px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      user-select: none;
    `;

    // Add expand icon
    const icon = document.createElement('span');
    icon.textContent = '▶';
    icon.style.cssText = `
      font-size: 10px;
      transition: transform 0.2s;
      margin-right: 8px;
    `;
    summary.prepend(icon);

    // Add click handler to expand/collapse
    summary.addEventListener('click', () => {
      const isExpanded = summary.dataset.expanded === 'true';
      summary.dataset.expanded = isExpanded ? 'false' : 'true';
      icon.style.transform = isExpanded ? 'rotate(0deg)' : 'rotate(90deg)';

      let detailContainer = container.querySelector('.nested-detail') as HTMLElement;
      if (!isExpanded && !detailContainer) {
        detailContainer = this.createNestedDetail(cellValue, cellDefinition, summary);
        container.appendChild(detailContainer);
      } else if (detailContainer) {
        detailContainer.remove();
      }
    });

    // Add hover effect
    summary.addEventListener('mouseenter', () => {
      summary.style.background = '#e9ecef';
    });
    summary.addEventListener('mouseleave', () => {
      summary.style.background = '#f8f9fa';
    });

    container.appendChild(summary);
    return container as any;
  }

  /**
   * Format nested value for display summary
   */
  private formatNestedValue(value: any, definition: CellDefinition | undefined): string {
    if (!value) return 'Empty';

    if (Array.isArray(value)) {
      return `[${value.length} items]`;
    }

    if (typeof value === 'object') {
      const keys = Object.keys(value);
      return `{${keys.length} fields}`;
    }

    return String(value);
  }

  /**
   * Create detail view for nested object/table
   */
  private createNestedDetail(
    value: any,
    definition: CellDefinition | undefined,
    summaryElement: HTMLElement
  ): HTMLElement {
    const detail = document.createElement('div');
    detail.className = 'nested-detail';
    detail.style.cssText = `
      margin-top: 8px;
      padding: 12px;
      background: #fff;
      border: 1px solid #dee2e6;
      border-radius: 4px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.1);
    `;

    if (Array.isArray(value) && definition?.nestedKeys) {
      // Table format
      const table = document.createElement('table');
      table.style.cssText = `
        width: 100%;
        border-collapse: collapse;
        font-size: 13px;
      `;

      // Header
      const thead = document.createElement('thead');
      const headerRow = document.createElement('tr');
      headerRow.style.cssText = 'background: #e9ecef;';
      definition.nestedNames?.forEach((name, i) => {
        const th = document.createElement('th');
        th.textContent = name;
        th.style.cssText = 'padding: 8px; text-align: left; border: 1px solid #dee2e6;';
        headerRow.appendChild(th);
      });
      thead.appendChild(headerRow);
      table.appendChild(thead);

      // Body
      const tbody = document.createElement('tbody');
      value.forEach((row: any) => {
        const tr = document.createElement('tr');
        definition.nestedKeys?.forEach((key, i) => {
          const td = document.createElement('td');
          td.textContent = row[key] ?? '';
          td.style.cssText = 'padding: 8px; border: 1px solid #dee2e6;';
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);

      detail.appendChild(table);
    } else if (typeof value === 'object' && value !== null) {
      // Object format
      const list = document.createElement('div');
      list.style.cssText = 'display: flex; flex-direction: column; gap: 6px;';

      Object.entries(value).forEach(([key, val]) => {
        const item = document.createElement('div');
        item.style.cssText = 'display: flex; gap: 8px; font-size: 13px;';

        const keySpan = document.createElement('span');
        keySpan.textContent = `${key}:`;
        keySpan.style.cssText = 'font-weight: 600; color: #495057; min-width: 100px;';

        const valSpan = document.createElement('span');
        valSpan.textContent = typeof val === 'object' ? JSON.stringify(val) : String(val);
        valSpan.style.cssText = 'color: #6c757d;';

        item.appendChild(keySpan);
        item.appendChild(valSpan);
        list.appendChild(item);
      });

      detail.appendChild(list);
    } else {
      const text = document.createElement('div');
      text.textContent = String(value);
      text.style.cssText = 'padding: 8px; font-size: 13px; color: #6c757d;';
      detail.appendChild(text);
    }

    return detail;
  }

  /**
   * Get cell value from input control
   */
  private getCellValue(cell: HTMLElement): any {
    const cellType = cell.dataset.cellType || 'text';

    if (cellType === 'nested') {
      return (cell as any)._nestedValue;
    }

    if (cell.tagName === 'SELECT') {
      return (cell as HTMLSelectElement).value;
    }

    const input = cell as HTMLInputElement;

    // Handle date/datetime inputs
    if (cellType === 'date' || cellType === 'datetime') {
      if (input.value) {
        // Return ISO string format for consistent date handling
        return new Date(input.value).toISOString();
      }
      return null;
    }

    return input.value;
  }

  private makeInputReadonly(inputElement: HTMLElement): void {
    if (!(inputElement instanceof HTMLInputElement) && !(inputElement instanceof HTMLTextAreaElement)) {
      return;
    }

    inputElement.readOnly = true;
    inputElement.style.background = '#f1f3f5';
    inputElement.style.color = '#6c757d';
    inputElement.style.cursor = 'not-allowed';
  }

  private getAutoCalculatedExtraAmountKey(tableData: TableData): string | null {
    if (!tableData.keys.includes('quantity') ||
        !tableData.keys.includes('unit_price') ||
        !tableData.keys.includes('amount') ||
        !tableData.extra) {
      return null;
    }

    for (const key of ['total_amount', 'amount']) {
      if (Object.prototype.hasOwnProperty.call(tableData.extra, key)) {
        return key;
      }
    }
    return null;
  }

  private shouldAutoCalculateAmounts(tableData: TableData): boolean {
    return this.getAutoCalculatedExtraAmountKey(tableData) !== null;
  }

  private bindAmountCalculation(row: HTMLTableRowElement, tableData: TableData): void {
    if (!this.shouldAutoCalculateAmounts(tableData)) {
      return;
    }

    ['quantity', 'unit_price'].forEach((key) => {
      const input = row.querySelector(`[data-key="${key}"]`) as HTMLInputElement | null;
      if (!input) {
        return;
      }
      input.addEventListener('input', () => this.updateAmounts(tableData));
      input.addEventListener('change', () => this.updateAmounts(tableData));
    });
  }

  private updateAmounts(tableData: TableData, root: ParentNode = document): void {
    const extraAmountKey = this.getAutoCalculatedExtraAmountKey(tableData);
    if (!extraAmountKey) {
      return;
    }

    const quantityIndex = tableData.keys.indexOf('quantity');
    const unitPriceIndex = tableData.keys.indexOf('unit_price');
    const amountIndex = tableData.keys.indexOf('amount');
    if (quantityIndex < 0 || unitPriceIndex < 0 || amountIndex < 0) {
      return;
    }

    const itemsTbody = root.querySelector('tbody[data-table-type="items"]');
    if (!itemsTbody) {
      return;
    }

    let totalAmount = 0;
    Array.from(itemsTbody.querySelectorAll('tr')).forEach((row) => {
      const cells = Array.from(row.children);
      const quantity = this.parseAmountNumber(this.getCellInputValue(cells[quantityIndex]));
      const unitPrice = this.parseAmountNumber(this.getCellInputValue(cells[unitPriceIndex]));
      const amountInput = cells[amountIndex]?.firstElementChild as HTMLInputElement | null;
      if (!amountInput || !Number.isFinite(quantity) || !Number.isFinite(unitPrice)) {
        return;
      }

      const amount = quantity * unitPrice;
      amountInput.value = this.formatAmount(amount);
      totalAmount += amount;
    });

    const totalAmountInput = this.findExtraValueInput(extraAmountKey, root);
    if (totalAmountInput) {
      totalAmountInput.value = this.formatAmount(totalAmount);
    }
  }

  private getCellInputValue(cell: Element | undefined): string {
    const input = cell?.firstElementChild as HTMLInputElement | null;
    return input?.value ?? '';
  }

  private parseAmountNumber(value: string): number {
    const normalized = String(value ?? '').replace(/,/g, '').replace(/[^0-9.-]/g, '');
    if (normalized === '') {
      return Number.NaN;
    }
    return Number(normalized);
  }

  private formatAmount(value: number): string {
    return Number.isFinite(value) ? value.toFixed(2) : '';
  }

  private findExtraValueInput(key: string, root: ParentNode = document): HTMLInputElement | null {
    const extraTbody = root.querySelector('tbody[data-table-type="extra"]');
    if (!extraTbody) {
      return null;
    }

    for (const row of Array.from(extraTbody.querySelectorAll('tr'))) {
      const keyInput = row.querySelector('input[data-field-type="key"]') as HTMLInputElement | null;
      const originalKey = keyInput?.dataset.originalKey?.trim();
      const displayKey = keyInput?.value.trim();
      if (originalKey === key || displayKey === key) {
        return row.querySelector('input[data-field-type="value"]') as HTMLInputElement | null;
      }
    }
    return null;
  }

  private isHiddenExtraKey(tableData: TableData | undefined, key: string): boolean {
    return Boolean(tableData?.hiddenExtraKeys?.some(hiddenKey => hiddenKey.toLowerCase() === key.toLowerCase()));
  }

  private getColumnWidthStyle(keyName: string): string {
    switch (keyName) {
      case 'item_description':
        return 'min-width: 280px; width: 42%; white-space: normal;';
      case 'quantity':
        return 'min-width: 90px; width: 12%;';
      case 'unit_price':
      case 'rate':
      case 'amount':
        return 'min-width: 120px; width: 14%;';
      default:
        return 'min-width: 120px;';
    }
  }

  /**
   * Create a complete editable table container with optional extra metadata section
   * @param tableData - Table structure data including keys, names, items, and optional extra metadata
   * @returns Complete HTML container with editable table(s)
   */
  createEditableTable(tableData: TableData): HTMLElement {
    const container = document.createElement('div');
    container.style.cssText = `
      background: #f8f9fa;
      border: 1px solid #e9ecef;
      border-radius: 5px;
      padding: 15px;
      max-height: 60vh;
      overflow: auto;
      margin-bottom: 15px;
    `;

    // Create extra metadata section if exists
    let extraTable: ExtraTableResult | null = null;
    if (tableData.extra && Object.keys(tableData.extra).length > 0) {
      const extraSection = document.createElement('div');
      extraSection.style.cssText = `
        margin-bottom: 20px;
        padding-bottom: 20px;
        border-bottom: 2px solid #dee2e6;
      `;

      const extraTitle = document.createElement('h4');
      extraTitle.textContent = '📋 ' + contentI18n.t('metaData');
      extraTitle.style.cssText = `
        margin: 0 0 15px 0;
        color: #495057;
        font-size: 16px;
        font-weight: 600;
      `;
      extraSection.appendChild(extraTitle);

      extraTable = this.createExtraTable(tableData.extra, tableData);
      extraSection.appendChild(extraTable.tbody);
      extraSection.appendChild(extraTable.addBtn);
      container.appendChild(extraSection);
    }

    // Create items section
    const itemsSection = document.createElement('div');
    const itemsTitle = document.createElement('h4');
    itemsTitle.textContent = '📦 ' + contentI18n.t('content');
    itemsTitle.style.cssText = `
      margin: 0 0 15px 0;
      color: #495057;
      font-size: 16px;
      font-weight: 600;
    `;
    itemsSection.appendChild(itemsTitle);

    const table = document.createElement('table');
    table.style.cssText = `
      width: 100%;
      border-collapse: collapse;
      background: #fff;
      border-radius: 4px;
      overflow: hidden;
    `;
    table.dataset.tableType = 'items';

    // Create table header
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    headerRow.style.cssText = `
      background: #007bff;
      color: #fff;
    `;

    tableData.names.forEach((name, index) => {
      const keyName = tableData.keys[index] || '';
      const th = document.createElement('th');
      th.textContent = name;
      th.style.cssText = `
        padding: 10px 8px;
        text-align: left;
        font-weight: 500;
        font-size: 14px;
        border-right: 1px solid rgba(255,255,255,0.2);
        ${this.getColumnWidthStyle(keyName)}
      `;
      headerRow.appendChild(th);
    });

    // Add action column header
    const actionTh = document.createElement('th');
    actionTh.textContent = contentI18n.t('actions');
    actionTh.style.cssText = `
      padding: 10px 8px;
      text-align: center;
      font-weight: 500;
      font-size: 14px;
      width: 80px;
    `;
    headerRow.appendChild(actionTh);

    thead.appendChild(headerRow);
    table.appendChild(thead);

    // Create table body with editable cells
    const tbody = document.createElement('tbody');
    tbody.dataset.tableType = 'items';

    const createRow = (rowData: string[], rowIndex: number): HTMLTableRowElement => {
      const tr = document.createElement('tr');
      tr.style.cssText = rowIndex % 2 === 0
        ? 'background: #fff;'
        : 'background: #f8f9fa;';
      tr.dataset.rowIndex = rowIndex.toString();

      // Add editable cells
      rowData.forEach((cellValue, colIndex) => {
        const keyName = tableData.keys[colIndex] || `col_${colIndex}`;
        const td = document.createElement('td');
        td.style.cssText = `
          padding: 4px;
          border: 1px solid #dee2e6;
          vertical-align: top;
          ${this.getColumnWidthStyle(keyName)}
        `;

        const cellDefinition = tableData.cellTypes?.[keyName];

        const inputElement = this.createCellInput(
          cellValue,
          cellDefinition,
          rowIndex,
          colIndex,
          keyName
        );
        if (tableData.readonlyItemKeys?.includes(keyName)) {
          this.makeInputReadonly(inputElement);
        }

        td.appendChild(inputElement);
        tr.appendChild(td);
      });

      // Add action cell with delete button
      const actionTd = document.createElement('td');
      actionTd.style.cssText = `
        padding: 4px;
        border: 1px solid #dee2e6;
        text-align: center;
      `;

      const deleteBtn = document.createElement('button');
      deleteBtn.innerHTML = '🗑️';
      deleteBtn.title = 'Delete row';
      deleteBtn.className = 'delete-row-btn';
      deleteBtn.style.cssText = `
        background: none;
        border: none;
        cursor: pointer;
        font-size: 16px;
        padding: 4px 8px;
        opacity: 0.6;
        transition: opacity 0.2s;
      `;
      deleteBtn.onmouseover = () => deleteBtn.style.opacity = '1';
      deleteBtn.onmouseout = () => deleteBtn.style.opacity = '0.6';

      deleteBtn.onclick = () => {
        // Show confirmation dialog
        const confirmed = confirm('Are you sure you want to delete this row?');
        if (!confirmed) return;

        const itemsTbody = document.querySelector('tbody[data-table-type="items"]');
        if (itemsTbody && itemsTbody.children.length > 1) {
          tbody.removeChild(tr);
          this.updateAmounts(tableData);
          // Update row indices after deletion
          Array.from(tbody.children).forEach((row, index) => {
            row.setAttribute('data-row-index', index.toString());
            const inputs = row.querySelectorAll('input, textarea, select');
            inputs.forEach(input => {
              input.setAttribute('data-row', index.toString());
            });
          });
        } else {
          toast.warning('Cannot delete the last row');
        }
      };

      actionTd.appendChild(deleteBtn);
      tr.appendChild(actionTd);
      this.bindAmountCalculation(tr, tableData);

      return tr;
    };

    // Create initial rows
    tableData.items.forEach((row, rowIndex) => {
      const tr = createRow(row, rowIndex);
      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    itemsSection.appendChild(table);
    this.updateAmounts(tableData, container);

    // Add "Add Row" button for items
    const addRowBtn = document.createElement('button');
    addRowBtn.textContent = contentI18n.t('addItemRow');
    addRowBtn.style.cssText = `
      margin-top: 10px;
      padding: 8px 16px;
      background: #28a745;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 500;
      transition: background 0.2s;
    `;
    addRowBtn.onmouseover = () => addRowBtn.style.background = '#218838';
    addRowBtn.onmouseout = () => addRowBtn.style.background = '#28a745';

    addRowBtn.onclick = () => {
      const newRowIndex = tbody.children.length;
      const emptyRow = tableData.keys.map(() => '');
      const tr = createRow(emptyRow, newRowIndex);
      tbody.appendChild(tr);
      this.updateAmounts(tableData);

      // Scroll to new row
      tr.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };

    itemsSection.appendChild(addRowBtn);
    container.appendChild(itemsSection);

    return container;
  }

  /**
   * Create editable extra metadata table
   * @param extraData - Object containing key-value pairs for metadata
   * @returns Object containing tbody element and add button
   */
  createExtraTable(extraData: Record<string, string>, tableData?: TableData): ExtraTableResult {
    const container = document.createElement('div');
    const readonlyKeys = new Set(tableData?.readonlyExtraKeys || []);
    const requiredKeys = new Set(tableData?.requiredExtraKeys || []);

    const table = document.createElement('table');
    table.style.cssText = `
      width: 100%;
      max-width: 500px;
      border-collapse: collapse;
      background: #fff;
      border-radius: 4px;
      overflow: hidden;
    `;

    // Create table header
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    headerRow.style.cssText = `
      background: #6c757d;
      color: #fff;
    `;

    const keyTh = document.createElement('th');
    keyTh.textContent = contentI18n.t('fieldName');
    keyTh.style.cssText = `
      padding: 10px 8px;
      text-align: left;
      font-weight: 500;
      font-size: 14px;
      width: 50%;
    `;
    headerRow.appendChild(keyTh);

    const valueTh = document.createElement('th');
    valueTh.textContent = contentI18n.t('value');
    valueTh.style.cssText = `
      padding: 10px 8px;
      text-align: left;
      font-weight: 500;
      font-size: 14px;
      width: 40%;
    `;
    headerRow.appendChild(valueTh);

    const actionTh = document.createElement('th');
    actionTh.textContent = contentI18n.t('actions');
    actionTh.style.cssText = `
      padding: 10px 8px;
      text-align: center;
      font-weight: 500;
      font-size: 14px;
      width: 10%;
    `;
    headerRow.appendChild(actionTh);

    thead.appendChild(headerRow);
    table.appendChild(thead);

    // Create table body
    const tbody = document.createElement('tbody');
    tbody.dataset.tableType = 'extra';

    const createExtraRow = (key: string, value: string, rowIndex: number): HTMLTableRowElement => {
      const isReadonly = readonlyKeys.has(key);
      const isRequired = requiredKeys.has(key);
      const tr = document.createElement('tr');
      tr.style.cssText = rowIndex % 2 === 0
        ? 'background: #fff;'
        : 'background: #f8f9fa;';
      tr.dataset.rowIndex = rowIndex.toString();
      if (isReadonly) {
        tr.dataset.readonly = 'true';
      }

      // Key input cell
      const keyTd = document.createElement('td');
      keyTd.style.cssText = `
        padding: 4px;
        border: 1px solid #dee2e6;
      `;

      const keyInput = document.createElement('input');
      keyInput.type = 'text';
      keyInput.value = tableData?.extraFieldNames?.[key] || key;
      keyInput.dataset.fieldType = 'key';
      keyInput.dataset.originalKey = key;
      keyInput.dataset.row = rowIndex.toString();
      keyInput.readOnly = isReadonly;
      keyInput.style.cssText = `
        width: 100%;
        padding: 6px 8px;
        border: none;
        background: ${isReadonly ? '#f1f3f5' : 'transparent'};
        font-size: 14px;
        color: ${isReadonly ? '#6c757d' : '#333'};
        outline: none;
        font-weight: 500;
        cursor: ${isReadonly ? 'not-allowed' : 'text'};
      `;
      keyInput.addEventListener('mouseenter', () => keyInput.style.background = isReadonly ? '#f1f3f5' : '#e9ecef');
      keyInput.addEventListener('mouseleave', () => keyInput.style.background = isReadonly ? '#f1f3f5' : 'transparent');

      keyTd.appendChild(keyInput);
      tr.appendChild(keyTd);

      // Value input cell
      const valueTd = document.createElement('td');
      valueTd.style.cssText = `
        padding: 4px;
        border: 1px solid #dee2e6;
      `;

      const valueInput = document.createElement('input');
      valueInput.type = 'text';
      valueInput.value = value;
      valueInput.dataset.fieldType = 'value';
      valueInput.dataset.row = rowIndex.toString();
      valueInput.readOnly = isReadonly;
      valueInput.style.cssText = `
        width: 100%;
        padding: 6px 8px;
        border: none;
        background: ${isReadonly ? '#f1f3f5' : 'transparent'};
        font-size: 14px;
        color: ${isReadonly ? '#6c757d' : '#333'};
        outline: none;
        cursor: ${isReadonly ? 'not-allowed' : 'text'};
      `;
      valueInput.addEventListener('mouseenter', () => valueInput.style.background = isReadonly ? '#f1f3f5' : '#e9ecef');
      valueInput.addEventListener('mouseleave', () => valueInput.style.background = isReadonly ? '#f1f3f5' : 'transparent');

      valueTd.appendChild(valueInput);
      tr.appendChild(valueTd);

      // Action cell
      const actionTd = document.createElement('td');
      actionTd.style.cssText = `
        padding: 4px;
        border: 1px solid #dee2e6;
        text-align: center;
      `;

      if (!isReadonly && !isRequired) {
        const deleteBtn = document.createElement('button');
        deleteBtn.textContent = 'Delete';
        deleteBtn.title = 'Delete field';
        deleteBtn.className = 'delete-extra-btn';
        deleteBtn.style.cssText = `
          background: none;
          border: none;
          cursor: pointer;
          font-size: 14px;
          padding: 4px 8px;
          opacity: 0.6;
          transition: opacity 0.2s;
        `;
        deleteBtn.onmouseover = () => deleteBtn.style.opacity = '1';
        deleteBtn.onmouseout = () => deleteBtn.style.opacity = '0.6';

        deleteBtn.onclick = () => {
          // Show confirmation dialog
          const confirmed = confirm('Are you sure you want to delete this field?');
          if (!confirmed) return;

          const extraTbody = document.querySelector('tbody[data-table-type="extra"]');
          if (extraTbody) {
            extraTbody.removeChild(tr);
            // Update row indices after deletion
            Array.from(extraTbody.children).forEach((row, index) => {
              row.setAttribute('data-row-index', index.toString());
              const inputs = row.querySelectorAll('input, textarea, select');
              inputs.forEach(input => {
                input.setAttribute('data-row', index.toString());
              });
            });
          }
        };

        actionTd.appendChild(deleteBtn);
      }

      tr.appendChild(actionTd);

      return tr;
    };

    // Create initial rows from extraData
    let rowIndex = 0;
    const orderedEntries = this.getOrderedExtraEntries(extraData, tableData?.extraFieldOrder);
    orderedEntries.forEach(([key, value]) => {
      if (this.isHiddenExtraKey(tableData, key)) {
        return;
      }
      const isExpectedField = Boolean(tableData?.extraFieldOrder?.includes(key) || readonlyKeys.has(key) || requiredKeys.has(key));
      if (String(value ?? '').trim() !== '' || isExpectedField) {
        const tr = createExtraRow(key, String(value), rowIndex++);
        tbody.appendChild(tr);
      }
    });

    table.appendChild(tbody);
    container.appendChild(table);

    // Add "Add Field" button
    const addBtn = document.createElement('button');
    addBtn.textContent = contentI18n.t('addField');
    addBtn.style.cssText = `
      margin-top: 10px;
      padding: 8px 16px;
      background: #17a2b8;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 500;
      transition: background 0.2s;
    `;
    addBtn.onmouseover = () => addBtn.style.background = '#138496';
    addBtn.onmouseout = () => addBtn.style.background = '#17a2b8';

    addBtn.onclick = () => {
      const currentRowIndex = tbody.children.length;
      const tr = createExtraRow('', '', currentRowIndex);
      tbody.appendChild(tr);

      // Focus on the key input of the new row
      const keyInput = tr.querySelector('input[data-field-type="key"]') as HTMLInputElement;
      if (keyInput) {
        keyInput.focus();
      }

      // Scroll to new row
      tr.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };

    return { tbody, addBtn };
  }

  private getOrderedExtraEntries(
    extraData: Record<string, string>,
    fieldOrder?: string[]
  ): Array<[string, string]> {
    const entries = Object.entries(extraData || {});
    if (!fieldOrder || fieldOrder.length === 0) {
      return entries;
    }

    const entryByKey = new Map(entries);
    const ordered: Array<[string, string]> = [];
    fieldOrder.forEach(key => {
      if (entryByKey.has(key)) {
        ordered.push([key, entryByKey.get(key) ?? '']);
        entryByKey.delete(key);
      }
    });

    return ordered.concat(Array.from(entryByKey.entries()));
  }

  /**
   * Format table data as text for message sending
   * Reads current state from DOM to include dynamically added/modified rows
   * @param tableData - Original table structure data
   * @returns Formatted text representation with metadata and content sections
   */
  formatTableAsText(tableData: TableData): string {
    const lines: string[] = [];

    // Collect extra metadata from DOM if exists
    const extraTbody = document.querySelector('tbody[data-table-type="extra"]');
    let hasExtraData = false;
    const extraData: { key: string; value: string }[] = [];

    if (extraTbody && extraTbody.children.length > 0) {
      Array.from(extraTbody.children).forEach((row) => {
        const keyInput = row.querySelector('input[data-field-type="key"]') as HTMLInputElement;
        const valueInput = row.querySelector('input[data-field-type="value"]') as HTMLInputElement;

        if (keyInput && valueInput) {
          const key = (keyInput.dataset.originalKey || keyInput.value).trim();
          const value = valueInput.value.trim();
          if (key && value) {
            extraData.push({ key, value });
            hasExtraData = true;
          }
        }
      });
    }

    // Add extra metadata section if there's data
    if (hasExtraData) {
      lines.push('📋 *Meta Data*');
      extraData.forEach(({ key, value }) => {
        lines.push(`• *${key}*: ${value}`);
      });
      lines.push(''); // Empty line for separation
    }

    // Get current items rows from DOM (including dynamically added rows)
    const itemsTbody = document.querySelector('tbody[data-table-type="items"]');
    if (itemsTbody) {
      const rows = Array.from(itemsTbody.querySelectorAll('tr'));

      rows.forEach((row, rowIndex) => {
        lines.push(`📦 *Content ${rowIndex + 1}*`);

        tableData.keys.forEach((key, colIndex) => {
          const td = row.children[colIndex] as HTMLElement;
          if (!td) return;

          const cellControl = td.firstElementChild as HTMLElement;
          if (!cellControl) return;

          const fieldName = tableData.names[colIndex] || `Field ${colIndex + 1}`;
          const cellType = cellControl.dataset.cellType || 'text';
          let cellValue: any;

          if (cellType === 'nested') {
            cellValue = (cellControl as any)._nestedValue;
          } else if (cellType === 'select') {
            cellValue = (cellControl as HTMLSelectElement).value;
          } else if (cellType === 'date' || cellType === 'datetime') {
            const inputValue = (cellControl as HTMLInputElement).value;
            if (inputValue) {
              const date = new Date(inputValue);
              if (!isNaN(date.getTime())) {
                // Format date for display
                if (cellType === 'date') {
                  cellValue = date.toLocaleDateString();
                } else {
                  cellValue = date.toLocaleString();
                }
              }
            }
          } else {
            cellValue = (cellControl as HTMLInputElement).value;
          }

          if (cellValue !== undefined && cellValue !== null && String(cellValue).trim() !== '') {
            if (typeof cellValue === 'object') {
              lines.push(`  • ${fieldName}: ${JSON.stringify(cellValue)}`);
            } else {
              lines.push(`  • ${fieldName}: ${cellValue}`);
            }
          }
        });

        lines.push(''); // Empty line between items
      });
    }

    return lines.join('\n').trim();
  }

  /**
   * Collect table data and format as JSON object array for workflow execution
   * Reads current state from DOM to include dynamically added/modified rows
   * @param tableData - Original table structure data
   * @returns JSON string with items array and extra metadata object
   */
  collectTableAsJSON(tableData: TableData): string {
    this.updateAmounts(tableData);
    const extra: Record<string, any> = { ...(tableData.extra || {}) };

    // Collect extra metadata from DOM if exists
    const extraTbody = document.querySelector('tbody[data-table-type="extra"]');
    if (extraTbody) {
      Array.from(extraTbody.children).forEach((row) => {
        const keyInput = row.querySelector('input[data-field-type="key"]') as HTMLInputElement;
        const valueInput = row.querySelector('input[data-field-type="value"]') as HTMLInputElement;

        if (keyInput && valueInput) {
          const key = (keyInput.dataset.originalKey || keyInput.value).trim();
          const value = valueInput.value.trim();
          if (key && value) {
            extra[key] = value;
          }
        }
      });
    }

    // Collect items from DOM (including dynamically added rows)
    const itemsTbody = document.querySelector('tbody[data-table-type="items"]');
    let items: any[] = [];

    if (itemsTbody) {
      const rows = Array.from(itemsTbody.querySelectorAll('tr'));

      rows.forEach((row) => {
        const obj: any = {};

        tableData.keys.forEach((key, colIndex) => {
          const td = row.children[colIndex] as HTMLElement;
          if (!td) return;

          const cellControl = td.firstElementChild as HTMLElement;
          if (!cellControl) return;

          const cellType = cellControl.dataset.cellType || 'text';

          if (cellType === 'nested') {
            // For nested cells, use the stored value
            obj[key] = (cellControl as any)._nestedValue;
          } else if (cellType === 'select') {
            // For select dropdowns
            obj[key] = (cellControl as HTMLSelectElement).value;
          } else if (cellType === 'date' || cellType === 'datetime') {
            // For date/datetime inputs, return ISO string
            const inputValue = (cellControl as HTMLInputElement).value;
            if (inputValue) {
              const date = new Date(inputValue);
              if (!isNaN(date.getTime())) {
                obj[key] = date.toISOString();
              } else {
                obj[key] = null;
              }
            } else {
              obj[key] = null;
            }
          } else {
            // For text inputs
            obj[key] = (cellControl as HTMLInputElement).value;
          }
        });

        items.push(obj);
      });
    }

    const result: any = {
      items: items,
      extra: extra
    };
    Object.assign(result, extra);
    return result;
  }

  /**
   * Parse and validate table data from result data
   * @param resultData - Raw result data from API response
   * @returns Parsed table data structure or null if invalid
   */
  parseTableData(resultData: any): TableData | null {
    try {
      const data = resultData?.data || resultData;

      // Validate required structure.
      // items 允许为空（如发票未识别出明细行时返回 []），
      // 此时仍以空表头+“添加行”进入编辑器，由用户手动补录。
      if (!data ||
          !Array.isArray(data.keys) ||
          !Array.isArray(data.names) ||
          !Array.isArray(data.items) ||
          data.keys.length !== data.names.length) {
        return null;
      }

      // Parse cell type definitions
      const cellTypes: Record<string, CellDefinition> = {};
      if (data.cellTypes && typeof data.cellTypes === 'object') {
        Object.entries(data.cellTypes).forEach(([key, def]: [string, any]) => {
          if (def && typeof def === 'object' && def.type) {
            cellTypes[key] = {
              type: def.type,
              options: def.options,
              default: def.default,
              nestedKeys: def.nestedKeys,
              nestedNames: def.nestedNames,
              nestedItems: def.nestedItems
            };
          }
        });
      }

      return {
        keys: data.keys || [],
        names: data.names || [],
        items: (data.items || []).map((row: any) => {
          if (Array.isArray(row)) {
            return row.map((cell, idx) => {
              const key = data.keys[idx];
              const cellType = cellTypes[key];

              // For select type, ensure value exists in options
              if (cellType?.type === 'select' && cellType.options) {
                return cell || cellType.default || Object.keys(cellType.options)[0] || '';
              }

              // For date/datetime types, ensure valid date format
              if (cellType?.type === 'date' || cellType?.type === 'datetime') {
                if (cell) {
                  const date = new Date(cell);
                  if (!isNaN(date.getTime())) {
                    return cell;
                  }
                }
                // Return empty string or current date if invalid
                return cellType?.type === 'datetime' ? new Date().toISOString() : '';
              }

              // For nested types, preserve object/array structure
              if (cellType?.type === 'object' || cellType?.type === 'table') {
                return cell ?? null;
              }

              // Default: convert to string
              return String(cell ?? '');
            });
          }
          return [];
        }),
        extra: data.extra || {},
        cellTypes: Object.keys(cellTypes).length > 0 ? cellTypes : undefined,
        extraFieldOrder: this.parseStringList(data.extra_field_order || data.extraFieldOrder),
        extraFieldNames: this.parseStringMap(data.extra_field_names || data.extraFieldNames),
        readonlyExtraKeys: this.parseStringList(data.readonly_extra_keys || data.readonlyExtraKeys),
        requiredExtraKeys: this.parseStringList(data.required_extra_keys || data.requiredExtraKeys),
        hiddenExtraKeys: this.parseStringList(data.hidden_extra_keys || data.hiddenExtraKeys),
        readonlyItemKeys: this.parseStringList(data.readonly_item_keys || data.readonlyItemKeys)
      };
    } catch (error) {
      debugLogger.error('Error parsing table data:', error);
      return null;
    }
  }

  private parseStringList(value: any): string[] | undefined {
    if (!Array.isArray(value)) {
      return undefined;
    }
    const list = value.map((item) => String(item ?? '').trim()).filter(Boolean);
    return list.length > 0 ? list : undefined;
  }

  private parseStringMap(value: any): Record<string, string> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }

    const map: Record<string, string> = {};
    Object.entries(value).forEach(([key, label]) => {
      const normalizedKey = String(key ?? '').trim();
      const normalizedLabel = String(label ?? '').trim();
      if (normalizedKey && normalizedLabel) {
        map[normalizedKey] = normalizedLabel;
      }
    });

    return Object.keys(map).length > 0 ? map : undefined;
  }

  /**
   * Check if result data is in table format
   * @param resultData - Raw result data to validate
   * @returns true if data matches table structure format (items may be empty)
   */
  isTableData(resultData: any): boolean {
    try {
      const extractedData = resultData?.data || resultData;

      return extractedData &&
             Array.isArray(extractedData.keys) &&
             Array.isArray(extractedData.names) &&
             Array.isArray(extractedData.items) &&
             extractedData.keys.length === extractedData.names.length;
    } catch {
      return false;
    }
  }

  /**
   * Add a new row to the items table
   * Dynamically creates and appends a new empty row
   * @param tableData - Table structure for column definitions
   */
  addTableRowToItems(tableData: TableData): void {
    const tbody = document.querySelector('tbody[data-table-type="items"]');
    if (!tbody) {
      debugLogger.error('Items table body not found');
      return;
    }

    const newRowIndex = tbody.children.length;
    const emptyRow = tableData.keys.map(() => '');

    // Create new row
    const tr = document.createElement('tr');
    tr.style.cssText = newRowIndex % 2 === 0
      ? 'background: #fff;'
      : 'background: #f8f9fa;';
    tr.dataset.rowIndex = newRowIndex.toString();

    // Add editable cells
    emptyRow.forEach((cellValue, colIndex) => {
      const td = document.createElement('td');
      td.style.cssText = `
        padding: 4px;
        border: 1px solid #dee2e6;
      `;

      const keyName = tableData.keys[colIndex] || `col_${colIndex}`;
      const cellDefinition = tableData.cellTypes?.[keyName];

      const inputElement = this.createCellInput(
        cellValue,
        cellDefinition,
        newRowIndex,
        colIndex,
        keyName
      );
      if (tableData.readonlyItemKeys?.includes(keyName)) {
        this.makeInputReadonly(inputElement);
      }

      td.appendChild(inputElement);
      tr.appendChild(td);
    });

    // Add action cell with delete button
    const actionTd = document.createElement('td');
    actionTd.style.cssText = `
      padding: 4px;
      border: 1px solid #dee2e6;
      text-align: center;
    `;

    const deleteBtn = document.createElement('button');
    deleteBtn.innerHTML = '🗑️';
    deleteBtn.title = 'Delete row';
    deleteBtn.className = 'delete-row-btn';
    deleteBtn.style.cssText = `
      background: none;
      border: none;
      cursor: pointer;
      font-size: 16px;
      padding: 4px 8px;
      opacity: 0.6;
      transition: opacity 0.2s;
    `;
    deleteBtn.onmouseover = () => deleteBtn.style.opacity = '1';
    deleteBtn.onmouseout = () => deleteBtn.style.opacity = '0.6';

    deleteBtn.onclick = () => {
      const confirmed = confirm('Are you sure you want to delete this row?');
      if (!confirmed) return;

      if (tbody.children.length > 1) {
        tbody.removeChild(tr);
        this.updateAmounts(tableData);
        // Update row indices after deletion
        Array.from(tbody.children).forEach((row, index) => {
          row.setAttribute('data-row-index', index.toString());
          const inputs = row.querySelectorAll('input');
          inputs.forEach(input => {
            input.setAttribute('data-row', index.toString());
          });
        });
      } else {
        toast.warning('Cannot delete the last row');
      }
    };

    actionTd.appendChild(deleteBtn);
    tr.appendChild(actionTd);
    this.bindAmountCalculation(tr, tableData);

    tbody.appendChild(tr);
    this.updateAmounts(tableData);

    // Scroll to new row
    tr.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /**
   * Add a new column to the items table
   * Note: This is a complex operation that requires updating all existing rows
   * @param tableData - Table structure to update with new column
   * @param columnKey - Key for the new column
   * @param columnName - Display name for the new column
   */
  addTableColumnToItems(tableData: TableData, columnKey: string, columnName: string): void {
    const table = document.querySelector('table[data-table-type="items"]');
    if (!table) {
      debugLogger.error('Items table not found');
      return;
    }

    // Add new column to table data structure
    tableData.keys.push(columnKey);
    tableData.names.push(columnName);

    // Update header
    const thead = table.querySelector('thead');
    if (thead) {
      const headerRow = thead.querySelector('tr');
      if (headerRow) {
        const actionTh = headerRow.querySelector('th:last-child');
        if (actionTh) {
          const th = document.createElement('th');
          th.textContent = columnName;
          th.style.cssText = `
            padding: 10px 8px;
            text-align: left;
            font-weight: 500;
            font-size: 14px;
            border-right: 1px solid rgba(255,255,255,0.2);
          `;
          headerRow.insertBefore(th, actionTh);
        }
      }
    }

    // Add new cell to each row
    const tbody = table.querySelector('tbody');
    if (tbody) {
      Array.from(tbody.querySelectorAll('tr')).forEach((row, rowIndex) => {
        const actionTd = row.querySelector('td:last-child');
        if (actionTd) {
          const td = document.createElement('td');
          td.style.cssText = `
            padding: 4px;
            border: 1px solid #dee2e6;
          `;

          const cellDefinition = tableData.cellTypes?.[columnKey];
          const inputElement = this.createCellInput(
            '',
            cellDefinition,
            rowIndex,
            tableData.keys.length - 1,
            columnKey
          );

          td.appendChild(inputElement);
          row.insertBefore(td, actionTd);

          // Update col indices for existing cells
          Array.from(row.children).forEach((cell, colIndex) => {
            if (colIndex < tableData.keys.length) { // Skip action column
              const control = cell.firstElementChild as HTMLElement;
              if (control && control.dataset) {
                control.setAttribute('data-col', colIndex.toString());
              }
            }
          });
        }
      });
    }

    debugLogger.info(`Added column "${columnName}" to table`);
  }
}
