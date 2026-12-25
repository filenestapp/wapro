const LANGUAGES = [
    { code: 'en', name: 'English', nativeName: 'English' },
    { code: 'zh', name: 'Chinese', nativeName: '中文' },
    { code: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu' },
    { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்' },
    { code: 'es', name: 'Spanish', nativeName: 'Español' },
    { code: 'fr', name: 'French', nativeName: 'Français' },
    { code: 'de', name: 'German', nativeName: 'Deutsch' },
    { code: 'ja', name: 'Japanese', nativeName: '日本語' },
    { code: 'ko', name: 'Korean', nativeName: '한국어' },
    { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
    { code: 'ru', name: 'Russian', nativeName: 'Русский' },
    { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
    { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
    { code: 'th', name: 'Thai', nativeName: 'ไทย' },
    { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt' },
    { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
    { code: 'tr', name: 'Turkish', nativeName: 'Türkçe' },
    { code: 'it', name: 'Italian', nativeName: 'Italiano' },
    { code: 'nl', name: 'Dutch', nativeName: 'Nederlands' },
    { code: 'pl', name: 'Polish', nativeName: 'Polski' },
    { code: 'sv', name: 'Swedish', nativeName: 'Svenska' },
    { code: 'da', name: 'Danish', nativeName: 'Dansk' },
    { code: 'no', name: 'Norwegian', nativeName: 'Norsk' },
    { code: 'fi', name: 'Finnish', nativeName: 'Suomi' },
    { code: 'he', name: 'Hebrew', nativeName: 'עברית' },
    { code: 'cs', name: 'Czech', nativeName: 'Čeština' },
    { code: 'sk', name: 'Slovak', nativeName: 'Slovenčina' },
    { code: 'hu', name: 'Hungarian', nativeName: 'Magyar' },
    { code: 'ro', name: 'Romanian', nativeName: 'Română' },
    { code: 'bg', name: 'Bulgarian', nativeName: 'Български' },
    { code: 'hr', name: 'Croatian', nativeName: 'Hrvatski' },
    { code: 'sr', name: 'Serbian', nativeName: 'Српски' },
    { code: 'sl', name: 'Slovenian', nativeName: 'Slovenščina' },
    { code: 'et', name: 'Estonian', nativeName: 'Eesti' },
    { code: 'lv', name: 'Latvian', nativeName: 'Latviešu' },
    { code: 'lt', name: 'Lithuanian', nativeName: 'Lietuvių' },
    { code: 'el', name: 'Greek', nativeName: 'Ελληνικά' },
    { code: 'uk', name: 'Ukrainian', nativeName: 'Українська' },
    { code: 'be', name: 'Belarusian', nativeName: 'Беларуская' },
    { code: 'mt', name: 'Maltese', nativeName: 'Malti' },
    { code: 'is', name: 'Icelandic', nativeName: 'Íslenska' },
    { code: 'ga', name: 'Irish', nativeName: 'Gaeilge' },
    { code: 'cy', name: 'Welsh', nativeName: 'Cymraeg' },
    { code: 'eu', name: 'Basque', nativeName: 'Euskera' },
    { code: 'ca', name: 'Catalan', nativeName: 'Català' },
    { code: 'gl', name: 'Galician', nativeName: 'Galego' },
    { code: 'eo', name: 'Esperanto', nativeName: 'Esperanto' }
];

const DEFAULT_LANGUAGES = LANGUAGES.slice(0, 4);
const getLanguageName = (code) => {
    const language = LANGUAGES.find(lang => lang.code === code);
    return language ? language.nativeName : code;
};

export { LANGUAGES, DEFAULT_LANGUAGES, getLanguageName };

// Display hints only. Never pass a region to translation or settings storage.
const flags = {
  en: '🇬🇧', zh: '🇨🇳', ms: '🇲🇾', ta: '🇮🇳', es: '🇪🇸', fr: '🇫🇷', de: '🇩🇪', ja: '🇯🇵',
  ko: '🇰🇷', pt: '🇵🇹', ru: '🇷🇺', ar: '🇸🇦', hi: '🇮🇳', th: '🇹🇭', vi: '🇻🇳', id: '🇮🇩',
  tr: '🇹🇷', it: '🇮🇹', nl: '🇳🇱', pl: '🇵🇱', sv: '🇸🇪', da: '🇩🇰', no: '🇳🇴', fi: '🇫🇮',
  he: '🇮🇱', cs: '🇨🇿', sk: '🇸🇰', hu: '🇭🇺', ro: '🇷🇴', bg: '🇧🇬', hr: '🇭🇷', sr: '🇷🇸',
  sl: '🇸🇮', et: '🇪🇪', lv: '🇱🇻', lt: '🇱🇹', el: '🇬🇷', uk: '🇺🇦', be: '🇧🇾', mt: '🇲🇹',
  is: '🇮🇸', ga: '🇮🇪', cy: '🏴\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}',
  eu: '🇪🇸', ca: '🇪🇸', gl: '🇪🇸',
};

export const languageFlag = code => flags[code] || '🌐';
export const shortLanguage = ({ code }) => `${languageFlag(code)} ${code.toUpperCase()}`;
/** The name of a language in the language on the screen, such as "法语" for French in Chinese. */
export const localLanguageName = ({ code, name }, locale = 'en') => {
  if (locale === 'en') return name;
  try {
    return new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' }).of(code) || name;
  } catch {
    return name;
  }
};

export const fullLanguage = (language, locale) => {
  const name = localLanguageName(language, locale);
  return language.nativeName.toLowerCase() === name.toLowerCase() ? language.nativeName : `${language.nativeName} (${name})`;
};
