# Translations

This directory contains modular translation files for the WA Pro extension.

## File Structure

```
translations/
├── index.js       # Main export file that aggregates all translations
├── en.js          # English translations
├── zh.js          # Chinese translations
├── ja.js          # Japanese translations
├── ko.js          # Korean translations
├── es.js          # Spanish translations
└── pt.js          # Portuguese translations
```

## Adding a New Language

1. Create a new file in this directory (e.g., `fr.js` for French)
2. Export a constant with the language code:
   ```javascript
   export const fr = {
     // Common
     loading: 'Chargement...',
     error: 'Erreur',
     // ... more translations
   };
   ```
3. Update `index.js` to import and export the new language:
   ```javascript
   import { fr } from './fr';

   export const translations = {
     en,
     zh,
     ja,
     ko,
     es,
     pt,
     fr  // Add new language here
   };
   ```
4. Update `i18nService.ts` to support the new language in `isValidLanguage()`:
   ```typescript
   return ['en', 'zh', 'ja', 'ko', 'es', 'pt', 'fr'].includes(lang);
   ```

## Usage

The translations are consumed by `i18nService.ts` which provides:
- `t(key)` function to get translated text
- Automatic fallback to English if translation not found
- Language switching support

## Supported Languages

- **en** - English
- **zh** - Chinese (中文)
- **ja** - Japanese (日本語)
- **ko** - Korean (한국어)
- **es** - Spanish (Español)
- **pt** - Portuguese (Português)

## Backward Compatibility

The root `translations.js` file re-exports from this directory, maintaining backward compatibility with existing imports.
