'use client';

import {useLocale} from 'next-intl';
import {Check, Globe} from 'lucide-react';
import {localePath} from '@/lib/locale-path';
import {useState, useRef, useEffect} from 'react';

const languages = [
  {code: 'en', name: 'English'},
  {code: 'zh', name: '中文'},
  {code: 'es', name: 'Español'},
  {code: 'pt', name: 'Português'},
];

export default function LanguageSwitcher({align = 'right'}: {align?: 'left' | 'right'}) {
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
    const {pathname, search, hash} = window.location;

    // Drop the current locale prefix, if any, before applying the new locale.
    const page = pathname.replace(/^\/(en|zh|es|pt)(?=\/|$)/, '').replace(/^\/+|\/+$/g, '');
    const basePath = localePath(newLocale, page);

    // Preserve query parameters and hash anchors across locale switches.
    window.location.href = `${basePath}${search}${hash}`;
  };

  const menuAlignment =
    align === 'left'
      ? 'left-0 right-auto lg:left-auto lg:right-0'
      : 'right-0 max-w-[calc(100vw-2rem)]';

  return (
    <div className="relative inline-block" ref={dropdownRef}>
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
        <div className={`absolute z-50 mt-2 w-48 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-line bg-white p-1.5 shadow-window ${menuAlignment}`}>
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
