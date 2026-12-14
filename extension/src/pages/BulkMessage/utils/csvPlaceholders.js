export const normalizePlaceholderKey = (header) => {
  return String(header || '')
    .trim()
    .replace(/^\{|\}$/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_.-]/g, '')
    .toLowerCase();
};

export const parseCsvRows = (text) => {
  const rows = [];
  let row = [];
  let value = '';
  let inQuotes = false;

  for (let i = 0; i < String(text || '').length; i++) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        value += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ',' && !inQuotes) {
      row.push(value.trim());
      value = '';
      continue;
    }

    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && next === '\n') i++;
      row.push(value.trim());
      if (row.some(cell => cell !== '')) rows.push(row);
      row = [];
      value = '';
      continue;
    }

    value += char;
  }

  row.push(value.trim());
  if (row.some(cell => cell !== '')) rows.push(row);
  return rows;
};

export const parseBulkCsvWithPlaceholders = (text, normalizePhoneNumber) => {
  const rows = parseCsvRows(text);
  if (rows.length === 0) return [];

  const firstPhone = normalizePhoneNumber(rows[0]?.[0] || '');
  const hasHeader = !firstPhone || normalizePlaceholderKey(rows[0][0]) === 'phone';
  const headers = hasHeader
    ? rows[0].map(normalizePlaceholderKey)
    : rows[0].map((_, index) => (index === 0 ? 'phone' : index === 1 ? 'message' : `field_${index}`));
  const dataRows = hasHeader ? rows.slice(1) : rows;

  return dataRows.map((row) => {
    const cleanPhone = normalizePhoneNumber(row[0] || '');
    if (!cleanPhone) return null;

    const placeholders = {};
    headers.slice(1).forEach((key, offset) => {
      if (!key || key === 'phone') return;
      placeholders[key] = row[offset + 1] || '';
    });

    return {
      phone: cleanPhone,
      placeholders,
      placeholderHeaders: headers.slice(1).filter(key => key && key !== 'phone'),
    };
  }).filter(Boolean);
};
