'use client';

import {useLocale} from 'next-intl';
import {Check, Globe} from 'lucide-react';
import {useState, useRef, useEffect} from 'react';

const languages = [
  {code: 'en', name: 'English'},
  {code: 'zh', name: '中文'},
  {code: 'es', name: 'Español'},
  {code: 'pt', name: 'Português'},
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

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsOpen(false);
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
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
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="inline-flex min-h-10 items-center gap-2 rounded-full px-3 text-[0.9375rem] font-medium text-ink-soft transition-colors hover:bg-grape-50 hover:text-grape-700"
        aria-label={`Language: ${currentLanguage.name}`}
        aria-expanded={isOpen}
        aria-haspopup="menu"
      >
        <Globe className="h-4 w-4" aria-hidden="true" />
        <span>{currentLanguage.name}</span>
      </button>

      {isOpen && (
        <div className="absolute right-0 z-50 mt-2 w-48 overflow-hidden rounded-2xl border border-line bg-white p-1.5 shadow-window">
          <div role="menu">
            {languages.map((language) => (
              <button
                key={language.code}
                onClick={() => handleLanguageChange(language.code)}
                type="button"
                lang={language.code}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[0.9375rem] transition-colors hover:bg-grape-50 ${
                  locale === language.code ? 'font-semibold text-grape-700' : 'text-ink'
                }`}
                role="menuitemradio"
                aria-checked={locale === language.code}
              >
                <span>{language.name}</span>
                {locale === language.code && (
                  <Check className="ml-auto h-4 w-4 text-leaf" aria-hidden="true" />
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
