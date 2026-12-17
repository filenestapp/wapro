'use client';

import { Globe } from 'lucide-react';
import { useI18n } from '@/components/I18nProvider';

interface LanguageOption {
  code: string;
  name: string;
}

const languages: LanguageOption[] = [
  { code: 'en', name: 'English' },
  { code: 'zh', name: '中文' },
];

interface LanguageSwitcherProps {
  variant?: 'default' | 'subtle';
}

export default function LanguageSwitcher({ variant = 'default' }: LanguageSwitcherProps) {
  const { i18n, t } = useI18n();
  const currentLang = (i18n.resolvedLanguage || i18n.language || 'en').split('-')[0] === 'zh' ? 'zh' : 'en';

  const handleLanguageChange = async (langCode: string) => {
    await i18n.changeLanguage(langCode);
  };

  return (
    <div className="relative inline-flex items-center flex-shrink-0">
      <Globe className="w-3.5 h-3.5 text-[#6B6882] absolute left-2.5 pointer-events-none" />
      <select
        value={currentLang}
        onChange={(e) => handleLanguageChange(e.target.value)}
        aria-label={t('language.switch')}
        title={t('language.switch')}
        className={`text-xs font-medium pl-7 pr-2.5 py-1.5 rounded-lg border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] ${
          variant === 'subtle'
            ? 'bg-[#F5F3FC] text-[#16132B] border-[#E8E6F2] hover:bg-[#F3F0FF]'
            : 'bg-white text-[#16132B] border-[#E8E6F2] hover:border-[#5B3BEA]/40 shadow-xs'
        }`}
      >
        {languages.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {lang.name}
          </option>
        ))}
      </select>
    </div>
  );
}
