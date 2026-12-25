import { translations } from './translations';

/** The language of the browser when WA Pro has it, otherwise English. */
export const browserLanguage = (): string => {
  const code = ((typeof navigator !== 'undefined' && navigator.language) || 'en').split('-')[0].toLowerCase();
  return code in translations ? code : 'en';
};

let current: string | undefined;

/** The language on the screen. The React provider sets it; services and shared components read it. */
export const getCurrentLanguage = (): string => current ?? browserLanguage();
export const setCurrentLanguage = (languageCode: string): void => { current = languageCode; };
