// Languages a workspace or contact can have. Each name is written in its own language.
export const localeOptions = [
  { value: 'en', label: 'English' },
  { value: 'zh', label: '中文' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
];

export const localeName = (locale?: string) =>
  localeOptions.find(option => option.value === locale)?.label || locale || '-';
