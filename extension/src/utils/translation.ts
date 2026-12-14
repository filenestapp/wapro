import { translations } from '../i18n/translations';
import { debugLogger } from '../utils/debug';
import { dbUtils } from './database';

/**
 * Translation utility for non-React contexts
 * Reuses the same translation system as useTranslation hook
 */
class TranslationUtil {
  private currentLanguage = 'en';
  private initialized = false;

  // Ensure the language key is one of the supported languages
  private getSupportedLang(lang: string): keyof typeof translations {
    return (lang in translations ? (lang as keyof typeof translations) : 'en');
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      this.currentLanguage = await dbUtils.getSetting('language', 'en');
      this.initialized = true;
    } catch (error: any) {
      // Database not ready yet - silently use default language
      if (error?.message?.includes('not initialized')) {
        debugLogger.log('Database not initialized yet, using default language (en)');
      } else {
        debugLogger.warn('Failed to load language setting:', error);
      }
      this.currentLanguage = 'en';
      this.initialized = true;
    }
  }

  async setLanguage(languageCode: string): Promise<void> {
    try {
      await dbUtils.setSetting('language', languageCode);
      this.currentLanguage = languageCode;
    } catch (error) {
      debugLogger.error('Failed to save language setting:', error);
    }
  }

  t(key: string, variables: Record<string, string | number> = {}, defaultValue?: string): string {
    // Ensure we have a language loaded (fallback to 'en' if not initialized)
    const lang = this.initialized ? this.currentLanguage : 'en';
    const safeLang = this.getSupportedLang(lang);
    const translation = translations[safeLang];
    let text: string;

    if (!translation) {
      const enMap = translations.en as Record<string, string | string[]>;
      text = (enMap[key] as string) || defaultValue || key;
    } else {
      const tMap = translation as Record<string, string | string[]>;
      const enMap = translations.en as Record<string, string | string[]>;
      text = (tMap[key] as string) || (enMap[key] as string) || defaultValue || key;
    }

    // Replace variables in the format {variableName}
    if (typeof text === 'string' && Object.keys(variables).length > 0) {
      return text.replace(/\{(\w+)\}/g, (match, varName) => {
        return variables[varName] !== undefined ? variables[varName].toString() : match;
      });
    }

    return text;
  }

  getCurrentLanguage(): string {
    return this.currentLanguage;
  }
}

// Export singleton instance
export const translationUtil = new TranslationUtil();

// Note: Don't auto-initialize - let App.tsx initialize after database is ready
// translationUtil.initialize() will be called from App.tsx

// Export convenience function
export const t = (key: string, variables?: Record<string, string | number>, defaultValue?: string) =>
  translationUtil.t(key, variables, defaultValue);