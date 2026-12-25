/**
 * CSV utilities for knowledge base import/export
 */

import { debugLogger } from '../../../utils/debug';
import Papa from 'papaparse';
import { errorText, shownError } from '../../../utils/failureText';

/**
 * Export knowledge entries to CSV
 * Handles multi-line answers and special characters
 * @param {Array} knowledgeEntries - Array of knowledge entries
 * @param {Function} t - Translation function
 */
export const exportToCSV = (knowledgeEntries, t) => {
  if (knowledgeEntries.length === 0) {
    throw shownError(t('noKnowledgeEntries'));
  }

  // CSV header with 4 columns
  const headers = ['Title', 'Answer', 'Answer Type', 'Workflow Name'];

  const csvContent = [
    headers,
    ...knowledgeEntries.map(entry => [
      entry.title,
      entry.answer,
      entry.answerType || 'text',
      entry.workflowId || 'N/A'
    ])
  ];

  // Use PapaParse to serialize to CSV
  const csv = Papa.unparse(csvContent, {
    quotes: true,       // Quote all fields
    delimiter: ',',     // Comma delimiter
    header: false,      // We already added the header
    newline: '\n',      // Unix line endings
    escapeChar: '"',    // Escape quote with double quote
    quoteChar: '"'
  });

  return csv;
};

/**
 * Parse CSV file content for knowledge entries
 * Uses PapaParse library for robust CSV parsing
 *
 * @param {string} text - CSV file content
 * @returns {Array} - Parsed knowledge entries
 */
export const parseCSV = (text, t) => {
  return new Promise((resolve, reject) => {
    const entries = [];

    Papa.parse(text, {
      header: false,           // No header row, we'll skip it manually
      delimiter: ',',          // Comma delimiter
      quoteChar: '"',          // Quote character
      escapeChar: '"',         // Escape character
      skipEmptyLines: true,    // Skip empty lines
      newline: '\n',           // Detect newlines
      step: (row) => {
        // This callback is called for each row
        const data = row.data;

        // Skip header row (first row with Title/Answer headers)
        if (row.data[0] === 'Title') {
          return;
        }

        // We expect 4 fields: Title, Answer, Answer Type, Workflow Name
        if (data.length >= 2 && data[0] && data[1]) {
          const title = String(data[0] || '').trim();
          const answer = String(data[1] || '').trim();
          const answerType = String(data[2] || 'text').trim();
          const workflowName = String(data[3] || 'N/A').trim();

          if (title && answer) {
            entries.push({
              title,
              answer,
              answerType,
              workflowId: workflowName !== 'N/A' ? workflowName : undefined,
              createdAt: new Date(),
              tags: []
            });
          }
        }
      },
      complete: () => {
        debugLogger.log(`[CSV Import] Total entries parsed: ${entries.length}`);

        if (entries.length === 0) {
          reject(shownError(t('noValidEntriesFound')));
        } else {
          resolve(entries);
        }
      },
      error: (error) => {
        debugLogger.error('[CSV Import] PapaParse error:', error);
        reject(shownError(t('importFailed')));
      }
    });
  });
};


/**
 * Handle CSV file import
 * @param {File} file - CSV file to import
 * @param {Function} onSuccess - Success callback with entries
 * @param {Function} onError - Error callback
 * @param {Function} t - Translation function
 */
export const handleCSVImport = (file, onSuccess, onError, t) => {
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (e) => {
    const text = e.target.result;

    // parseCSV now returns a Promise
    parseCSV(text, t)
      .then(entries => {
        if (entries.length === 0) {
          throw shownError(t('noValidEntriesFound'));
        }
        onSuccess(entries);
      })
      .catch(err => {
        debugLogger.error('Failed to import CSV:', err);
        onError(errorText(err, t, t('importFailed')));
      });
  };

  reader.onerror = () => {
    onError(t('importFailed'));
  };

  reader.readAsText(file);
};