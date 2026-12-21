/**
 * Script to split large translations.js file into smaller module files
 * Usage: node split-translations.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Define module sections based on comments in the original file
const MODULE_DEFINITIONS = [
  { name: 'navigation', startComment: '// Navigation', endComment: '// Common' },
  { name: 'common', startComment: '// Common', endComment: '// Calendar' },
  { name: 'calendar', startComment: '// Calendar', endComment: '// Dashboard' },
  { name: 'dashboard', startComment: '// Dashboard', endComment: '// Contacts' },
  { name: 'contacts', startComment: '// Contacts', endComment: '// Bulk Message' },
  { name: 'bulkMessage', startComment: '// Bulk Message', endComment: '// CSV Upload' },
  { name: 'csv', startComment: '// CSV Upload', endComment: '// Message Templates' },
  { name: 'messageTemplates', startComment: '// Message Templates', endComment: '// Settings' },
  { name: 'settings', startComment: '// Settings', endComment: '// Messages' },
  { name: 'messages', startComment: '// Messages', endComment: '// Errors' },
  { name: 'errors', startComment: '// Errors', endComment: '// Batch Operations' },
  { name: 'batchOperations', startComment: '// Batch Operations', endComment: '// WhatsApp specific' },
  { name: 'whatsapp', startComment: '// WhatsApp specific', endComment: '// Placeholders' },
  { name: 'placeholders', startComment: '// Placeholders', endComment: '// Dashboard specific' },
  { name: 'dashboardSpecific', startComment: '// Dashboard specific', endComment: '// Settings specific' },
  { name: 'settingsSpecific', startComment: '// Settings specific', endComment: '// Todo List' },
  { name: 'todos', startComment: '// Todo List', endComment: '// BulkMessage specific' },
  { name: 'bulkMessageSpecific', startComment: '// BulkMessage specific', endComment: '// Contact related' },
  { name: 'contactRelated', startComment: '// Contact related', endComment: '// Smart Reply and Translation' },
  { name: 'smartReply', startComment: '// Smart Reply and Translation', endComment: '// Knowledge Base' },
  { name: 'knowledge', startComment: '// Knowledge Base', endComment: '// Time-based Auto Reply' },
  { name: 'timeBasedReply', startComment: '// Time-based Auto Reply', endComment: '// Translation Management' },
  { name: 'translationManagement', startComment: '// Translation Management', endComment: '// Phone Input Features' },
  { name: 'phoneInput', startComment: '// Phone Input Features', endComment: '// BulkMessage additional strings' },
  { name: 'bulkMessageAdditional', startComment: '// BulkMessage additional strings', endComment: '// Pause/Resume functionality' },
  { name: 'pauseResume', startComment: '// Pause/Resume functionality', endComment: '// Translation Widget' },
  { name: 'translationWidget', startComment: '// Translation Widget', endComment: '// Language Selector' },
  { name: 'languageSelector', startComment: '// Language Selector', endComment: '// Chat Button Settings' },
  { name: 'chatButton', startComment: '// Chat Button Settings', endComment: '// Sync System' },
  { name: 'sync', startComment: '// Sync System', endComment: '// Sync Settings' },
  { name: 'syncSettings', startComment: '// Sync Settings', endComment: '// Additional sync UI text' },
  { name: 'syncUI', startComment: '// Additional sync UI text', endComment: '// Tenant Management' },
  { name: 'tenant', startComment: '// Tenant Management', endComment: '// Contact Sync' },
  { name: 'contactSync', startComment: '// Contact Sync', endComment: '// Incremental Sync' },
  { name: 'incrementalSync', startComment: '// Incremental Sync', endComment: '// Sync Errors' },
  { name: 'syncErrors', startComment: '// Sync Errors', endComment: '// Progress Templates' },
  { name: 'progressTemplates', startComment: '// Progress Templates', endComment: '// Sync Time Management' },
  { name: 'syncTime', startComment: '// Sync Time Management', endComment: '// Cloud Sync Toggle' },
  { name: 'cloudSync', startComment: '// Cloud Sync Toggle', endComment: '// Workflows' },
  { name: 'workflows', startComment: '// Workflows', endComment: '// Credentials' },
  { name: 'credentials', startComment: '// Credentials', endComment: '// Birthday' },
  { name: 'birthday', startComment: '// Birthday', endComment: '// Calendar Module' },
  { name: 'calendarModule', startComment: '// Calendar Module', endComment: '// Year Progress' },
  { name: 'yearProgress', startComment: '// Year Progress', endComment: '// Destiny' },
  { name: 'destiny', startComment: '// Destiny', endComment: null } // Last module
];

function readOriginalFile() {
  const filePath = path.join(__dirname, 'translations.js');
  return fs.readFileSync(filePath, 'utf-8');
}

function extractLanguageContent(fileContent, language) {
  const langRegex = new RegExp(`${language}:\\s*{([\\s\\S]*?)(?=\\n\\s*(?:zh|en):|\\n};)`, 'g');
  const match = langRegex.exec(fileContent);
  return match ? match[1] : '';
}

function extractModuleContent(langContent, startComment, endComment) {
  const startIndex = langContent.indexOf(startComment);
  if (startIndex === -1) return '';

  let endIndex;
  if (endComment) {
    endIndex = langContent.indexOf(endComment, startIndex + 1);
    if (endIndex === -1) endIndex = langContent.length;
  } else {
    endIndex = langContent.length;
  }

  const content = langContent.substring(startIndex, endIndex);

  // Remove the comment line itself
  return content.replace(/^\s*\/\/.*\n/, '').trim();
}

function writeModuleFile(moduleName, enContent, zhContent) {
  const enDir = path.join(__dirname, 'locales', 'en');
  const zhDir = path.join(__dirname, 'locales', 'zh');

  // Ensure directories exist
  if (!fs.existsSync(enDir)) fs.mkdirSync(enDir, { recursive: true });
  if (!fs.existsSync(zhDir)) fs.mkdirSync(zhDir, { recursive: true });

  // Write English file
  const enFilePath = path.join(enDir, `${moduleName}.js`);
  const enFileContent = `export default {\n  ${enContent}\n};\n`;
  fs.writeFileSync(enFilePath, enFileContent, 'utf-8');

  // Write Chinese file
  const zhFilePath = path.join(zhDir, `${moduleName}.js`);
  const zhFileContent = `export default {\n  ${zhContent}\n};\n`;
  fs.writeFileSync(zhFilePath, zhFileContent, 'utf-8');

  console.log(`✓ Created ${moduleName}.js for both languages`);
}

function createIndexFiles() {
  const modules = MODULE_DEFINITIONS.map(m => m.name);

  // Create English index
  const enIndexPath = path.join(__dirname, 'locales', 'en', 'index.js');
  const enImports = modules.map(m => `import ${m} from './${m}.js';`).join('\n');
  const enExport = `export default {\n  ${modules.map(m => `...${m}`).join(',\n  ')}\n};\n`;
  fs.writeFileSync(enIndexPath, `${enImports}\n\n${enExport}`, 'utf-8');

  // Create Chinese index
  const zhIndexPath = path.join(__dirname, 'locales', 'zh', 'index.js');
  const zhImports = modules.map(m => `import ${m} from './${m}.js';`).join('\n');
  const zhExport = `export default {\n  ${modules.map(m => `...${m}`).join(',\n  ')}\n};\n`;
  fs.writeFileSync(zhIndexPath, `${zhImports}\n\n${zhExport}`, 'utf-8');

  console.log('✓ Created index files');
}

function createMainTranslationsFile() {
  const mainFilePath = path.join(__dirname, 'translations-new.js');
  const content = `import en from './locales/en/index.js';
import zh from './locales/zh/index.js';

export const translations = {
  en,
  zh
};
`;
  fs.writeFileSync(mainFilePath, content, 'utf-8');
  console.log('✓ Created new translations.js file (saved as translations-new.js)');
}

function main() {
  console.log('Starting translation file split...\n');

  const fileContent = readOriginalFile();
  const enContent = extractLanguageContent(fileContent, 'en');
  const zhContent = extractLanguageContent(fileContent, 'zh');
  if (!enContent || !zhContent) {
    console.log('No legacy translation blocks found. Existing locale files are unchanged.');
    return;
  }


  MODULE_DEFINITIONS.forEach(module => {
    const enModuleContent = extractModuleContent(enContent, module.startComment, module.endComment);
    const zhModuleContent = extractModuleContent(zhContent, module.startComment, module.endComment);

    if (enModuleContent || zhModuleContent) {
      writeModuleFile(module.name, enModuleContent, zhModuleContent);
    }
  });

  createIndexFiles();
  createMainTranslationsFile();

  console.log('\n✓ Translation file split complete!');
  console.log('\nNext steps:');
  console.log('1. Review the generated files in locales/en/ and locales/zh/');
  console.log('2. Backup your original translations.js file');
  console.log('3. Replace translations.js with translations-new.js');
  console.log('4. Update any imports if needed');
}

main();
