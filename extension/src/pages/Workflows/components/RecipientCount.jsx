import React, { useEffect, useState } from 'react';
import { useChatsKnown } from '../../../hooks/useChatsKnown';

/** How many people a message step reaches now, and who is left out. */
const RecipientCount = ({ filters, countRecipients, t }) => {
  const [count, setCount] = useState(null);
  const chatsKnown = useChatsKnown();
  useEffect(() => {
    let current = true;
    setCount(null);
    countRecipients?.(filters).then((number) => { if (current) setCount(number); }).catch(() => {});
    return () => { current = false; };
  }, [filters, countRecipients, chatsKnown]);

  if (count === null) return null;
  return (
    <div className="text-sm text-gray-600 dark:text-gray-300">
      <p role="status">{t('ocFlowCount', { count })}{!chatsKnown && ` ${t('ocFlowLoading')}`}</p>
      <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{t('ocFlowWho')}</p>
    </div>
  );
};

export default RecipientCount;
