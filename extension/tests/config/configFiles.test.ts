import { describe, it, expect } from 'vitest';

// ── Inline replication of config file pure logic ──

// --- iconConfig ---
const ICON_MAP_CONFIG: Record<string, string> = {
  Zap: 'Zap', Copy: 'Copy', Languages: 'Languages', FileText: 'FileText',
  Mail: 'Mail', MessageSquare: 'MessageSquare', Bot: 'Bot', Settings: 'Settings',
  CheckSquare: 'CheckSquare', ContactIcon: 'ContactIcon', ListTodo: 'ListTodo',
  CircleDollarSign: 'CircleDollarSign', Plus: 'Plus', Workflow: 'Workflow',
  Ban: 'Ban', CalendarDays: 'CalendarDays', Camera: 'Camera', Video: 'Video',
  AlarmClock: 'AlarmClock', Mic: 'Mic', Book: 'Book', Puzzle: 'Puzzle',
  PieChart: 'PieChart', Pencil: 'Pencil', Database: 'Database',
};

const getIconComponent = (iconName: string) => {
  if (!iconName) return null;
  return ICON_MAP_CONFIG[iconName] || null;
};

const getIcon = (iconName: string) => {
  return getIconComponent(iconName) || ICON_MAP_CONFIG['Settings'];
};

const iconExists = (iconName: string) => {
  return iconName && ICON_MAP_CONFIG.hasOwnProperty(iconName);
};

const getAllIconNames = () => Object.keys(ICON_MAP_CONFIG);

// --- languageConfig ---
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
  { code: 'eo', name: 'Esperanto', nativeName: 'Esperanto' },
];

const DEFAULT_LANGUAGES = LANGUAGES.slice(0, 4);

const getLanguageName = (code: string) => {
  const language = LANGUAGES.find((lang: any) => lang.code === code);
  return language ? language.nativeName : code;
};

// ── Tests ──

describe('iconConfig - ICON_MAP_CONFIG', () => {
  it('contains Zap icon', () => {
    expect(ICON_MAP_CONFIG).toHaveProperty('Zap');
  });

  it('contains Settings icon', () => {
    expect(ICON_MAP_CONFIG).toHaveProperty('Settings');
  });

  it('contains Database icon', () => {
    expect(ICON_MAP_CONFIG).toHaveProperty('Database');
  });

  it('has 25 icons', () => {
    expect(Object.keys(ICON_MAP_CONFIG)).toHaveLength(25);
  });

  it('does not contain non-existent icon', () => {
    expect(ICON_MAP_CONFIG).not.toHaveProperty('NonExistent');
  });
});

describe('iconConfig - getIconComponent', () => {
  it('returns component for valid icon name', () => {
    expect(getIconComponent('Zap')).toBe('Zap');
  });

  it('returns null for empty string', () => {
    expect(getIconComponent('')).toBeNull();
  });

  it('returns null for null input', () => {
    expect(getIconComponent(null as any)).toBeNull();
  });

  it('returns null for undefined input', () => {
    expect(getIconComponent(undefined as any)).toBeNull();
  });

  it('returns null for unknown icon name', () => {
    expect(getIconComponent('Unknown')).toBeNull();
  });

  it('returns component for all known icons', () => {
    const icons = getAllIconNames();
    for (const name of icons) {
      expect(getIconComponent(name)).not.toBeNull();
    }
  });
});

describe('iconConfig - getIcon', () => {
  it('returns requested icon when it exists', () => {
    expect(getIcon('Zap')).toBe('Zap');
  });

  it('returns Settings as fallback for unknown icon', () => {
    expect(getIcon('Unknown')).toBe('Settings');
  });

  it('returns Settings as fallback for empty string', () => {
    expect(getIcon('')).toBe('Settings');
  });

  it('returns Settings as fallback for null', () => {
    expect(getIcon(null as any)).toBe('Settings');
  });
});

describe('iconConfig - iconExists', () => {
  it('returns true for existing icon', () => {
    expect(iconExists('Zap')).toBe(true);
  });

  it('returns false for non-existing icon', () => {
    expect(iconExists('NonExistent')).toBe(false);
  });

  it('returns falsy for empty string', () => {
    expect(iconExists('')).toBeFalsy();
  });

  it('returns falsy for null', () => {
    expect(iconExists(null as any)).toBeFalsy();
  });
});

describe('iconConfig - getAllIconNames', () => {
  it('returns an array of strings', () => {
    const names = getAllIconNames();
    expect(Array.isArray(names)).toBe(true);
    names.forEach(n => expect(typeof n).toBe('string'));
  });

  it('contains Zap', () => {
    expect(getAllIconNames()).toContain('Zap');
  });

  it('contains Settings', () => {
    expect(getAllIconNames()).toContain('Settings');
  });

  it('returns 25 icon names', () => {
    expect(getAllIconNames()).toHaveLength(25);
  });
});

describe('languageConfig - LANGUAGES', () => {
  it('contains 47 languages', () => {
    expect(LANGUAGES).toHaveLength(47);
  });

  it('first language is English', () => {
    expect(LANGUAGES[0]).toEqual({ code: 'en', name: 'English', nativeName: 'English' });
  });

  it('second language is Chinese', () => {
    expect(LANGUAGES[1].code).toBe('zh');
    expect(LANGUAGES[1].name).toBe('Chinese');
  });

  it('all entries have code, name, and nativeName', () => {
    LANGUAGES.forEach((lang: any) => {
      expect(lang).toHaveProperty('code');
      expect(lang).toHaveProperty('name');
      expect(lang).toHaveProperty('nativeName');
      expect(lang.code).toBeTruthy();
      expect(lang.name).toBeTruthy();
      expect(lang.nativeName).toBeTruthy();
    });
  });

  it('all codes are unique', () => {
    const codes = LANGUAGES.map((l: any) => l.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('includes Arabic', () => {
    expect(LANGUAGES.find((l: any) => l.code === 'ar')).toBeDefined();
  });

  it('includes Esperanto as last entry', () => {
    expect(LANGUAGES[LANGUAGES.length - 1].code).toBe('eo');
  });
});

describe('languageConfig - DEFAULT_LANGUAGES', () => {
  it('contains first 4 languages', () => {
    expect(DEFAULT_LANGUAGES).toHaveLength(4);
  });

  it('includes English', () => {
    expect(DEFAULT_LANGUAGES[0].code).toBe('en');
  });

  it('includes Chinese', () => {
    expect(DEFAULT_LANGUAGES[1].code).toBe('zh');
  });

  it('includes Malay', () => {
    expect(DEFAULT_LANGUAGES[2].code).toBe('ms');
  });

  it('includes Tamil', () => {
    expect(DEFAULT_LANGUAGES[3].code).toBe('ta');
  });

  it('does not include Spanish', () => {
    expect(DEFAULT_LANGUAGES.find((l: any) => l.code === 'es')).toBeUndefined();
  });
});

describe('languageConfig - getLanguageName', () => {
  it('returns native name for known language code', () => {
    expect(getLanguageName('en')).toBe('English');
  });

  it('returns Chinese native name for zh', () => {
    expect(getLanguageName('zh')).toBe('中文');
  });

  it('returns Malay native name for ms', () => {
    expect(getLanguageName('ms')).toBe('Bahasa Melayu');
  });

  it('returns the code itself for unknown language', () => {
    expect(getLanguageName('xx')).toBe('xx');
  });

  it('returns code for empty string', () => {
    expect(getLanguageName('')).toBe('');
  });

  it('returns Japanese native name for ja', () => {
    expect(getLanguageName('ja')).toBe('日本語');
  });

  it('returns Korean native name for ko', () => {
    expect(getLanguageName('ko')).toBe('한국어');
  });

  it('returns Arabic native name for ar', () => {
    expect(getLanguageName('ar')).toBe('العربية');
  });

  it('returns Spanish native name for es', () => {
    expect(getLanguageName('es')).toBe('Español');
  });

  it('returns Esperanto native name for eo', () => {
    expect(getLanguageName('eo')).toBe('Esperanto');
  });
});
