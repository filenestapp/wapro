import React, { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { button, field, link, localInput, muted, primary } from './SmartFollowUp';
import { saveWaitingTodo } from './waitingTodo';

const HOUR = 3600000;
const ERRORS = ['account', 'denied', 'duplicate', 'saveFailed'];

/** Confirm the text and time before a waiting chat becomes a to-do. */
export function WaitingTodoDialog({ chat, preview, scope, onClose, onSaved }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const titleRef = useRef(null);
  const saving = useRef(false);
  const [title, setTitle] = useState(Array.from(`${chat.name} · ${preview}`).slice(0, 140).join(''));
  const [when, setWhen] = useState(() => localInput(Date.now() + HOUR));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Closing before the element is removed returns the focus to the row's button.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    titleRef.current.focus();
    return () => dialog.close();
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    // The state update that disables the button can come after a second click.
    if (saving.current || !title.trim() || !when) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await saveWaitingTodo(scope, chat, title, new Date(when));
    } catch (err) {
      saving.current = false;
      setBusy(false);
      setError(ERRORS.includes(err?.message) ? err.message : 'saveFailed');
      return;
    }
    onSaved();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby="waiting-todo-heading"
      className="m-auto max-h-[90vh] w-[92%] max-w-[460px] overflow-auto rounded-2xl bg-white p-5 text-sm text-[#16132B] shadow-xl backdrop:bg-black/35 dark:bg-gray-800 dark:text-gray-100"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving.current) onClose();
      }}
    >
      <header className="mb-3 flex items-center justify-between gap-3">
        <h2 id="waiting-todo-heading" className="text-lg font-semibold">{t('todayAddTodo')}</h2>
        <button type="button" className={button} aria-label={t('sf_close')} disabled={busy} onClick={onClose}><X size={16} /></button>
      </header>
      {error && <p className="mb-3 rounded-lg bg-gray-100 p-2 text-xs dark:bg-gray-700" role="alert">{t(`sf_${error}`)}</p>}
      <form onSubmit={submit}>
        <p className="break-words font-semibold">{chat.name}</p>
        <p dir="auto" className={`break-words ${muted}`}>{preview}</p>
        <label className="mt-3 block">{t('sf_title')}
          <input ref={titleRef} className={field} required maxLength={150} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="mt-3 block">{t('sf_time')} · {Intl.DateTimeFormat().resolvedOptions().timeZone}
          <input className={field} required type="datetime-local" min={localInput(Date.now())} value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>
        <div className="mt-2 flex flex-wrap gap-3">
          {[1, 24].map((hours) => (
            <button key={hours} type="button" className={link} onClick={() => setWhen(localInput(Date.now() + hours * HOUR))}>
              {t('sf_later', { count: hours })}
            </button>
          ))}
        </div>
        <p className={`my-3 ${muted}`}>{t('sf_taskHelp')}</p>
        <button type="submit" className={primary} disabled={busy || !title.trim() || !when}>{t(busy ? 'sf_busy' : 'sf_save')}</button>
      </form>
    </dialog>
  );
}
