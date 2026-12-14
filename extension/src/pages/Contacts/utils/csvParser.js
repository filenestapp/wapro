/**
 * CSV Parser utility
 * Parses CSV text into structured contact data
 */

import { debugLogger } from '../../../utils/debug';

/**
 * Parse and normalize date from various formats
 * Supports: dd/MM/yyyy, MM/dd/yyyy, yyyy-MM-dd, ISO dates, etc.
 * @param {string} dateString - The date string to parse
 * @returns {string} - Normalized date in ISO format (YYYY-MM-DD) or original string if parsing fails
 */
const parseDate = (dateString) => {
  if (!dateString || typeof dateString !== 'string') {
    return dateString || '';
  }

  const cleanDate = dateString.trim();

  // Return if already in ISO format or empty
  if (!cleanDate || /^\d{4}-\d{2}-\d{2}/.test(cleanDate)) {
    return cleanDate;
  }

  // Try dd/MM/yyyy format first (most common for the reported issue: 19/11/1992)
  const ddmmyyyyMatch = cleanDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (ddmmyyyyMatch) {
    const [, day, month, year] = ddmmyyyyMatch;
    const fullYear = year.length === 2 ? (parseInt(year) > 50 ? `19${year}` : `20${year}`) : year;
    const isoDate = `${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;

    // Validate the date
    const date = new Date(isoDate);
    if (!isNaN(date.getTime()) && date.getDate() === parseInt(day) && date.getMonth() + 1 === parseInt(month) && date.getFullYear() === parseInt(fullYear)) {
      return isoDate;
    }
  }

  // Try MM/dd/yyyy format (US format: 11/19/1992)
  const mmddyyyyMatch = cleanDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (mmddyyyyMatch) {
    const [, month, day, year] = mmddyyyyMatch;
    const fullYear = year.length === 2 ? (parseInt(year) > 50 ? `19${year}` : `20${year}`) : year;
    const isoDate = `${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;

    // Validate the date
    const date = new Date(isoDate);
    if (!isNaN(date.getTime()) && date.getDate() === parseInt(day) && date.getMonth() + 1 === parseInt(month) && date.getFullYear() === parseInt(fullYear)) {
      return isoDate;
    }
  }

  // Try dd-MM-yyyy format (19-11-1992)
  const ddmmyyyyDashMatch = cleanDate.match(/^(\d{1,2})-(\d{1,2})-(\d{2,4})$/);
  if (ddmmyyyyDashMatch) {
    const [, day, month, year] = ddmmyyyyDashMatch;
    const fullYear = year.length === 2 ? (parseInt(year) > 50 ? `19${year}` : `20${year}`) : year;
    const isoDate = `${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;

    // Validate the date
    const date = new Date(isoDate);
    if (!isNaN(date.getTime()) && date.getDate() === parseInt(day) && date.getMonth() + 1 === parseInt(month) && date.getFullYear() === parseInt(fullYear)) {
      return isoDate;
    }
  }

  // Try yyyy/MM/dd format (1992/11/19)
  const yyyymmmddSlashMatch = cleanDate.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (yyyymmmddSlashMatch) {
    const [, year, month, day] = yyyymmmddSlashMatch;
    const isoDate = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;

    // Validate the date
    const date = new Date(isoDate);
    if (!isNaN(date.getTime())) {
      return isoDate;
    }
  }

  // Try JavaScript's built-in date parsing as last resort
  const fallbackDate = new Date(cleanDate);
  if (!isNaN(fallbackDate.getTime())) {
    const year = fallbackDate.getFullYear();
    const month = String(fallbackDate.getMonth() + 1).padStart(2, '0');
    const day = String(fallbackDate.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  // If all parsing fails, return original string
  debugLogger.warn(`Unable to parse date: "${dateString}"`);
  return dateString;
};

export const parseCsv = (csvText) => {
  const lines = csvText.split('\n').filter(line => line.trim());
  if (!lines.length) return [];

  const result = [];

  // Skip header line if present
  const startIndex = lines[0].toLowerCase().includes('name') ? 1 : 0;

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // Handle comma-separated values with optional quotes
    const values = [];
    let current = '';
    let inQuotes = false;

    for (let j = 0; j < line.length; j++) {
      const char = line[j];

      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        values.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    values.push(current.trim());

    // Parse expected columns: Name, Phone, Email, Link ID, Tags, Birthday, Notes, WhatsApp ID, Server
    if (values.length >= 2) {
      const name = values[0]?.replace(/^"|"$/g, '');
      const phone = values[1]?.replace(/^"|"$/g, '').replace(/[^\d+]/g, '');
      const email = values[2]?.replace(/^"|"$/g, '') || '';
      const linkId = values[3]?.replace(/^"|"$/g, '') || '';
      const tagsStr = values[4]?.replace(/^"|"$/g, '') || '';
      const birthdayRaw = values[5]?.replace(/^"|"$/g, '') || '';
      const birthday = parseDate(birthdayRaw);
      const notes = values[6]?.replace(/^"|"$/g, '') || '';
      const whatsappId = values[7]?.replace(/^"|"$/g, '') || '';
      const server = values[8]?.replace(/^"|"$/g, '') || '';

      if (whatsappId || (name && phone)) {
        result.push({
          name,
          phone,
          email,
          linkId,
          tags: tagsStr ? tagsStr.split(';').map(tag => tag.trim()).filter(Boolean) : [],
          birthday,
          notes,
          whatsappId,
          server
        });
      }
    }
  }

  return result;
};
