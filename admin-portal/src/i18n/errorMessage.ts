interface Language {
  locale: string;
  t: (id: string) => string;
  /** The Chinese of fixed English texts of the server. */
  chinese: Record<string, string>;
}

/** Fixed English texts of the server, such as the built-in actions, in the language of the page. */
export const serverMessage = (text: string, { locale, chinese }: Pick<Language, 'locale' | 'chinese'>): string =>
  (locale.startsWith('zh') && Object.hasOwn(chinese, text) ? chinese[text] : text);

// These say in no language what to do next, also when the server has no text for the key.
const ownTexts: Record<string, string> = {
  'missing.translation.error.role.inUse': 'error.roleInUse',
  'This role is still in use.': 'error.roleInUse',
  '该角色仍在使用中。': 'error.roleInUse',
};

// Missing translations of the server and the reports of its input checks say nothing to users.
const isTechnical = (text: string) => /^missing\.translation\.|^Key: '|^json: |^invalid character |^EOF$/.test(text);

const statusTexts: Record<number, string> = {
  403: 'error.forbidden',
  404: 'error.notFound',
  408: 'error.timeout',
  409: 'error.conflict',
  429: 'auth.error.RATE_LIMITED',
};

/** What went wrong, in the language of the page. The fallback names what was tried. */
export const errorMessage = (error: unknown, fallbackId: string, language: Language): string => {
  const { locale, t } = language;
  const { name, message, code, status: ownStatus, response, isAxiosError } = (error || {}) as {
    name?: string; message?: string; code?: unknown; status?: number; response?: { status?: number }; isAxiosError?: boolean;
  };
  if (isAxiosError && !response) return t(code === 'ECONNABORTED' ? 'error.timeout' : 'auth.error.NETWORK');
  const fromServer = name === 'ApiError';
  if (fromServer && message) {
    if (Object.hasOwn(ownTexts, message)) return t(ownTexts[message]);
    if (!isTechnical(message)) {
      const text = serverMessage(message, language);
      if (!locale.startsWith('zh') || /[\u4e00-\u9fff]/.test(text)) return text;
    }
  }
  const status = fromServer ? ownStatus ?? Number(code) : response?.status;
  if (status === 400 || status === 422) return t('error.input');
  if (status && statusTexts[status]) return t(statusTexts[status]);
  return t(status && status >= 500 ? 'error.server' : fallbackId);
};
