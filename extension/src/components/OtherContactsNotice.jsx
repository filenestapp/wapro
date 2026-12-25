import React from 'react';
import { useChatsKnown } from '../hooks/useChatsKnown';
import { useTranslation } from '../hooks/useTranslation';

/** Says how many contacts a list leaves out, and switches to them and back. */
const OtherContactsNotice = ({ count, showing, onChange, className = '' }) => {
  const { t } = useTranslation();
  const chatsKnown = useChatsKnown();
  if (!count && !showing && chatsKnown) return null;
  return (
    <div className={`text-xs text-gray-600 dark:text-gray-300 ${className}`}>
      {!chatsKnown && <p role="status">{t('ocChatsLoading')}</p>}
      {(count > 0 || showing) && (
        <p>
          <span role="status">{t(showing ? 'ocShowing' : 'ocHidden', { count })}</span>{' '}
          {showing && <span>{t('ocWho')} </span>}
          <button type="button" onClick={() => onChange(!showing)}
            className="font-medium text-[#4A2BC9] underline dark:text-[#B9A8FF]">
            {t(showing ? 'ocBack' : 'ocShow')}
          </button>
        </p>
      )}
    </div>
  );
};

export default OtherContactsNotice;
