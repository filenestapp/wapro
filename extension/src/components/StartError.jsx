import React from 'react';
import { leaveAccountDatabase, AccountDatabaseError } from '../services/accountDatabase';
import { translations } from '../i18n/translations';
import { debugLogger } from '../utils/debug';

// The saved language is in the database.
const texts = () => translations[(navigator.language || 'en').split('-')[0].toLowerCase()] || translations.en;

/** The panel cannot open its database. If it is the one of the signed-in account, the person can sign out. */
export default function StartError({ error, number }) {
  const t = texts();
  // Only the missing WhatsApp account is explained by an error of our own.
  const noAccount = Boolean(error.shown);
  const signOut = async () => {
    await leaveAccountDatabase(number).catch(reason => debugLogger.warn('The last account was not forgotten:', reason));
    window.location.reload();
  };

  return (
    <main className="flex h-screen w-full items-center justify-center bg-white p-5 text-center text-gray-900 dark:bg-gray-900 dark:text-gray-100">
      <section role="alert" className="max-w-md">
        <h1 className="text-lg font-semibold">{noAccount ? t.startErrorNoAccountTitle : t.startErrorTitle}</h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{noAccount ? t.initNoUser : t.startErrorBody}</p>
        {!noAccount && <p className="mt-2 break-words text-xs text-gray-500 dark:text-gray-400">{error.message}</p>}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-sm">
          <button type="button" onClick={() => window.location.reload()} className="btn-primary">{t.accessReload}</button>
          {error instanceof AccountDatabaseError && (
            <button type="button" onClick={signOut} className="rounded-lg p-2 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-wa-green">
              {t.billingSignOut}
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
