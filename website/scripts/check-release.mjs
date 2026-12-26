import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {normalizeCompany} from '../lib/company-fields.mjs';

// Run separately before release because CI builds with empty company details.
const path = process.argv[2] ?? fileURLToPath(new URL('../config/company.json', import.meta.url));
let config;
try {
  config = JSON.parse(readFileSync(path, 'utf8'));
} catch (error) {
  console.error(error.message);
}

const company = normalizeCompany(config);
const missing = Object.keys(company).filter((key) => !company[key]);
if (missing.length) {
  console.error(`Missing or invalid fields: ${missing.join(', ')}. Edit ${path}.`);
  process.exitCode = 1;
}
