import React, { useLayoutEffect, useRef } from 'react';
import { ChevronDown, Languages, X } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { translations } from '../../i18n/translations';
import { LANGUAGES, fullLanguage, shortLanguage } from '../../config/languageConfig';
import { closeLanguagePicker, toggleLanguagePicker } from './languagePicker';
import { HOVER_TIP_ATTR, HOVER_TIP_SIDE_ATTR } from './hoverTip';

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
  clearable = true, compact = false,
}) {
  const { t, currentLanguage } = useTranslation();
  const trigger = useRef(null);
  // A previously saved locale may predate the current set of translated UI bundles.
  const selected = languages.find(lang => lang.code === value)
    || (languages === interfaceLanguages && LANGUAGES.find(lang => lang.code === value));
  const label = placeholder || t('selectLanguage');
  const title = selected ? `${label} — ${fullLanguage(selected, currentLanguage)}` : label;
  const canClear = clearable && selected && !disabled;

  useLayoutEffect(() => {
    const button = trigger.current;
    return () => closeLanguagePicker(button);
  }, [disabled, value, languages, label]);

  const toggle = () => toggleLanguagePicker(trigger.current, {
    languages, value, onChange, locale: currentLanguage,
    searchLanguages: t('searchLanguages'),
    noLanguagesFound: t('noLanguagesFound'),
  });

  // The tip sits on the wrapper because a disabled button gets no pointer events.
  return (
    <div className="relative min-w-0" {...(compact ? { [HOVER_TIP_ATTR]: title, [HOVER_TIP_SIDE_ATTR]: 'bottom' } : {})}>
      <button
        ref={trigger}
        type="button"
        title={compact ? undefined : title}
        aria-label={title}
        aria-haspopup="listbox"
        aria-expanded="false"
        disabled={disabled}
        onClick={toggle}
        className={compact ? className : `input-field flex items-center justify-between gap-2 text-sm disabled:opacity-50 disabled:cursor-not-allowed ${canClear ? 'pr-9' : ''} ${className}`}
      >
        {selected ? (
          <span className="whitespace-nowrap font-medium tabular-nums" aria-hidden="true">{shortLanguage(selected)}</span>
        ) : compact ? <Languages size={18} aria-hidden="true" /> : (
          <span className="truncate text-gray-500 dark:text-gray-400">{label}</span>
        )}
        {!compact && <ChevronDown size={16} className="shrink-0 text-gray-500 dark:text-gray-300" aria-hidden="true" />}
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
