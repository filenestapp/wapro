import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import { STARTED_EMPTY_KEY } from '../services/accountDatabase';
import { settingService } from '../services/settingService';
import { db } from '../utils/database';
import { debugLogger } from '../utils/debug';

/** Says why the content is not there, until the person closes it. */
export default function NewDatabaseNotice() {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);

  useEffect(() => {
    let mounted = true;
    settingService.getSetting(STARTED_EMPTY_KEY).then(value => { if (mounted) setShown(value === true); });
    return () => { mounted = false; };
  }, []);

  if (!shown) return null;

  const close = () => {
    setShown(false);
    db.settings.delete(STARTED_EMPTY_KEY).catch(error => debugLogger.warn('The notice comes again:', error));
  };

  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-[#D9D0FF] bg-[#F7F5FF] px-4 py-1.5 text-xs text-[#4A2BC9] dark:border-gray-700 dark:bg-gray-800 dark:text-[#B9A8FF]">
      <span role="status" className="min-w-0 flex-1">{t('accessStartedEmpty')}</span>
      <button
        type="button"
        onClick={close}
        aria-label={t('close')}
        className="rounded p-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-wa-green"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
