import { translations } from '../i18n/translations.js';
import { debugLogger } from '../utils/debug';
import { postMessageToWindow } from '../utils/utils.js';

export class ContentI18n {
  private currentLanguage: string = 'en';
  private initialized: boolean = false;

  constructor() {
    this.initializeLanguage();
  }

  private initializeLanguage(): void {
    // Try to get language from localStorage first
    const savedLanguage = localStorage.getItem('wa-plus-language');
    if (savedLanguage && this.isValidLanguage(savedLanguage)) {
      this.currentLanguage = savedLanguage;
    }

    // Request current language setting from parent window to ensure we have the latest saved value
    this.requestLanguageSetting();
    this.initialized = true;
  }

  private isValidLanguage(lang: string): boolean {
    return ['en', 'zh', 'ja', 'ko', 'es', 'pt'].includes(lang);
  }

  public requestLanguageSetting(): void {
    // Send request to get current language setting
    // window.postMessage({
    //   type: 'GET_LANGUAGE_SETTING_REQUEST'
    // }, '*');
    postMessageToWindow({
      type: 'GET_LANGUAGE_SETTING_REQUEST'
    });
  }

  public getCurrentLanguage(): string {
    return this.currentLanguage;
  }

  public setLanguage(language: string): void {
    debugLogger.log('Setting language to:', language);
    this.currentLanguage = language;
    localStorage.setItem('wa-plus-language', language);
  }

  public t(key: string): string {
    const translationsTyped = translations as Record<string, Record<string, string>>;
    const languageTranslations = translationsTyped[this.currentLanguage];
    
    if (languageTranslations && key in languageTranslations) {
      return languageTranslations[key];
    }
    
    // Fallback to English if key not found in current language
    if (translationsTyped.en && key in translationsTyped.en) {
      return translationsTyped.en[key];
    }
    
    // Return empty string if key not found
    return key;
  }

  public isInitialized(): boolean {
    return this.initialized;
  }
}

// Create singleton instance
export const contentI18n = new ContentI18n();

// Export convenience function
export function t(key: string): string {
  return contentI18n.t(key);
}