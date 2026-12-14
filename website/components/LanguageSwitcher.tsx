'use client';

import {useLocale} from 'next-intl';
import {Globe} from 'lucide-react';
import {useState, useRef, useEffect} from 'react';

const languages = [
  {code: 'en', name: 'English', flag: '🇺🇸'},
  {code: 'zh', name: '中文', flag: '🇨🇳'},
  {code: 'es', name: 'Español', flag: '🇪🇸'},
  {code: 'pt', name: 'Português', flag: '🇵🇹'},
];

export default function LanguageSwitcher() {
  const locale = useLocale();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const currentLanguage = languages.find(lang => lang.code === locale) || languages[0];

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const handleLanguageChange = (newLocale: string) => {
    // 获取当前路径，移除现有的语言前缀，然后添加新的语言前缀
    const pathname = window.location.pathname;

    // 移除开头的 /en, /zh, /es, /pt
    const pathWithoutLocale = pathname.replace(/^\/(en|zh|es|pt)(\/|$)/, '/');

    // 构建新路径：/新语言/路径
    const newPath = `/${newLocale}${pathWithoutLocale === '/' ? '' : pathWithoutLocale}`;

    // 使用原生导航
    window.location.href = newPath;
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-emerald-700"
        aria-label="Select language"
      >
        <Globe className="h-4 w-4" />
        <span>{currentLanguage.flag}</span>
        <span>{currentLanguage.name}</span>
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-48 rounded-lg bg-white shadow-lg ring-1 ring-black ring-opacity-5 z-50">
          <div className="py-1" role="menu">
            {languages.map((language) => (
              <button
                key={language.code}
                onClick={() => handleLanguageChange(language.code)}
                className={`w-full text-left px-4 py-2 text-sm flex items-center gap-3 hover:bg-gray-100 transition-colors ${
                  locale === language.code
                    ? 'bg-emerald-50 text-emerald-700 font-semibold'
                    : 'text-gray-700'
                }`}
                role="menuitem"
              >
                <span className="text-xl">{language.flag}</span>
                <span>{language.name}</span>
                {locale === language.code && (
                  <span className="ml-auto text-emerald-700">✓</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
