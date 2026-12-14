import Papa from 'papaparse';
import { downloadCSV, downloadJson } from './common';

const buildFileName = (filenameBase, extension) => {
  const suffix = new Date().toISOString().split('T')[0];
  return `${filenameBase}-${suffix}.${extension}`;
};

const serializeCsvValue = (value) => {
  if (value == null) return '';
  if (Array.isArray(value) || (typeof value === 'object' && value !== null)) {
    return JSON.stringify(value);
  }
  return value;
};

const stripByteOrderMark = (text) => text.replace(/^\uFEFF/, '');

const countReplacementCharacters = (text) => (text.match(/\uFFFD/g) || []).length;

const decodeText = (bytes, encoding) => {
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    return null;
  }
};

const readFileBytes = async (file) => {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => resolve(new Uint8Array(event.target?.result || new ArrayBuffer(0)));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsArrayBuffer(file);
  });
};

const readFileText = async (file) => {
  const bytes = await readFileBytes(file);
  return stripByteOrderMark(decodeText(bytes, 'utf-8') || '');
};

/**
 * Decode a CSV while supporting UTF-8 and CSV files saved by legacy versions
 * of Excel for Windows. Those files are commonly encoded as GBK/GB18030.
 */
export const decodeCsvText = (bytes) => {
  const utf8Text = decodeText(bytes, 'utf-8') || '';
  if (countReplacementCharacters(utf8Text) === 0) {
    return stripByteOrderMark(utf8Text);
  }

  const candidates = [utf8Text];
  for (const encoding of ['gb18030', 'big5']) {
    const decoded = decodeText(bytes, encoding);
    if (decoded !== null) {
      candidates.push(decoded);
    }
  }

  const bestText = candidates.reduce((best, candidate) => (
    countReplacementCharacters(candidate) < countReplacementCharacters(best) ? candidate : best
  ));

  return stripByteOrderMark(bestText);
};

export const exportRecords = ({ format, rows, columns, filenameBase }) => {
  if (format === 'json') {
    downloadJson(JSON.stringify(rows, null, 2), buildFileName(filenameBase, 'json'));
    return;
  }

  const csvRows = rows.map((row) => columns.reduce((record, column) => {
    record[column.header] = serializeCsvValue(row[column.key]);
    return record;
  }, {}));

  const csvContent = Papa.unparse(csvRows, {
    header: true,
    quotes: true,
    newline: '\n',
  });

  // Excel detects UTF-8 reliably only when the file starts with a BOM.
  downloadCSV(`\uFEFF${csvContent}`, buildFileName(filenameBase, 'csv'));
};

export const readJsonFile = async (file) => {
  const text = await readFileText(file);
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) {
    throw new Error('JSON file must contain an array');
  }
  return parsed;
};

export const readCsvFile = async (file) => {
  const text = decodeCsvText(await readFileBytes(file));

  return new Promise((resolve, reject) => {
    Papa.parse(text, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (header) => String(header || '').trim(),
      complete: ({ data, errors }) => {
        if (errors?.length) {
          reject(new Error(errors[0].message || 'Failed to parse CSV'));
          return;
        }
        resolve(data);
      },
      error: (error) => reject(new Error(error.message || 'Failed to parse CSV')),
    });
  });
};

export const parseBoolean = (value, fallback = false) => {
  if (typeof value === 'boolean') return value;
  if (value == null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n'].includes(normalized)) return false;
  return fallback;
};

export const parseNumber = (value, fallback = 0) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const parseJsonValue = (value, fallback = null) => {
  if (value == null || value === '') return fallback;
  if (typeof value !== 'string') return value;

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

export const parseStringArray = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }

  const parsed = parseJsonValue(value, null);
  if (Array.isArray(parsed)) {
    return parsed.map((item) => String(item).trim()).filter(Boolean);
  }

  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
};

export const normalizeField = (row, candidates = []) => {
  for (const candidate of candidates) {
    if (row?.[candidate] !== undefined) {
      return row[candidate];
    }
  }
  return undefined;
};
