import React, { useLayoutEffect, useRef } from 'react';
import { ChevronDown, Languages, X } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { translations } from '../../i18n/translations';
import { LANGUAGES, fullLanguage, shortLanguage } from '../../config/languageConfig';
import { closeLanguagePicker, toggleLanguagePicker } from './languagePicker';

const interfaceLanguages = LANGUAGES.filter(({ code }) => Object.hasOwn(translations, code));

export function InterfaceLanguageSelector({ disabled, ...props }) {
  const { t, currentLanguage, changeLanguage } = useTranslation();
  return (
    <LanguageSelector
      {...props}
      value={currentLanguage}
      onChange={changeLanguage}
      languages={interfaceLanguages}
      placeholder={t('spUiLanguage')}
      clearable={false}
      disabled={disabled}
    />
  );
}

export default function LanguageSelector({
  value, onChange, placeholder, className = '', disabled = false, languages = LANGUAGES,
  clearable = true, sidebar = false, collapsed = false,
}) {
  const { t } = useTranslation();
  const trigger = useRef(null);
  // A previously saved locale may predate the current set of translated UI bundles.
  const selected = languages.find(lang => lang.code === value)
    || (languages === interfaceLanguages && LANGUAGES.find(lang => lang.code === value));
  const label = placeholder || t('selectLanguage');
  const title = selected ? `${label} — ${fullLanguage(selected)}` : label;
  const canClear = clearable && selected && !disabled;

  useLayoutEffect(() => {
    const button = trigger.current;
    return () => closeLanguagePicker(button);
  }, [disabled, value, languages, label]);

  const toggle = () => toggleLanguagePicker(trigger.current, {
    languages, value, onChange,
    searchLanguages: t('searchLanguages'),
    noLanguagesFound: t('noLanguagesFound'),
  });

  return (
    <div className="relative min-w-0">
      <button
        ref={trigger}
        type="button"
        title={title}
        aria-label={title}
        aria-haspopup="listbox"
        aria-expanded="false"
        disabled={disabled}
        onClick={toggle}
        className={sidebar ? className : `input-field flex items-center justify-between gap-2 text-sm disabled:opacity-50 disabled:cursor-not-allowed ${canClear ? 'pr-9' : ''} ${className}`}
      >
        {sidebar && !collapsed && (
          <>
            <Languages size={18} className="shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left leading-4">{label}</span>
          </>
        )}
        {selected ? (
          <span className="whitespace-nowrap font-medium tabular-nums" aria-hidden="true">{shortLanguage(selected)}</span>
        ) : !sidebar ? (
          <span className="truncate text-gray-500 dark:text-gray-400">{label}</span>
        ) : collapsed && <Languages size={18} aria-hidden="true" />}
        {!sidebar && <ChevronDown size={16} className="shrink-0 text-gray-500 dark:text-gray-300" aria-hidden="true" />}
      </button>
      {canClear && (
        <button
          type="button"
          aria-label={t('clearSelection')}
          title={t('clearSelection')}
          className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-lg text-gray-500 hover:text-wa-green dark:text-gray-300 focus-visible:outline-wa-green"
          onClick={() => {
            trigger.current.focus();
            onChange('');
          }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
