// Import directly from modular translation files
import { en } from './translations/en.js';
import { zh } from './translations/zh.js';
import { ja } from './translations/ja.js';
import { ko } from './translations/ko.js';
import { es } from './translations/es.js';
import { pt } from './translations/pt.js';

export const translations = {
  en,
  zh,
  ja,
  ko,
  es,
  pt
};

// Re-export individual languages for backward compatibility
export { en, zh, ja, ko, es, pt };
