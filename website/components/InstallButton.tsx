'use client';

import {useTranslations} from 'next-intl';
import {useState} from 'react';
import {Check, Chrome, Copy} from 'lucide-react';
import {CHROME_WEB_STORE_URL} from '@/lib/seo';

/**
 * The main button of the site. The extension only installs on a computer, so
 * phones and tablets (`touch:` in tailwind.config.ts) get a button that copies
 * the store link instead. Both are in the HTML and CSS shows one of them.
 */
export default function InstallButton({
  className,
  label,
  icon = true,
}: {
  className: string;
  label?: string;
  icon?: boolean;
}) {
  const t = useTranslations('homeCta');
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(CHROME_WEB_STORE_URL);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <>
      <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className={`${className} touch:hidden`}>
        {icon && <Chrome className="h-5 w-5" aria-hidden="true" />}
        {label ?? t('installExtension')}
      </a>
      {state === 'failed' ? (
        // Without clipboard access the link itself can still be copied or shared.
        <a href={CHROME_WEB_STORE_URL} className={`${className} hidden touch:inline-flex`}>
          {t('copyFailed')}
        </a>
      ) : (
        <button type="button" onClick={copy} className={`${className} hidden touch:inline-flex`}>
          {state === 'copied' ? <Check className="h-5 w-5 shrink-0" aria-hidden="true" /> : <Copy className="h-5 w-5 shrink-0" aria-hidden="true" />}
          <span aria-live="polite">{state === 'copied' ? t('linkCopied') : t('copyLink')}</span>
        </button>
      )}
    </>
  );
}
