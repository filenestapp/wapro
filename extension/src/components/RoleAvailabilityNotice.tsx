import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import { authService } from '../services/authService';

export default function RoleAvailabilityNotice({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function retry() {
    setBusy(true);
    setFailed(false);
    try {
      // The permission event updates the panel and its background consumers together.
      const result = await authService.getPermissions();
      setFailed(Boolean(result.roleUnavailable));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex h-screen items-center justify-center overflow-y-auto bg-white p-5 text-gray-900 dark:bg-gray-900 dark:text-gray-100">
      <section className="max-w-sm text-center" aria-labelledby="role-unavailable">
        <ShieldAlert size={28} className="mx-auto mb-4 text-wa-green" aria-hidden="true" />
        <h1 id="role-unavailable" className="text-lg font-semibold">{t('roleUnavailableTitle')}</h1>
        <p role="status" className="mt-2 text-sm text-gray-600 dark:text-gray-300">
          {t(failed ? 'roleUnavailableRetryFailed' : 'roleUnavailableBody')}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3 text-sm">
          <button type="button" disabled={busy} onClick={retry} className="rounded-lg bg-wa-green px-4 py-2 font-semibold text-white disabled:opacity-60">
            {t(busy ? 'roleUnavailableRetrying' : 'accountEmailRetry')}
          </button>
          <button type="button" onClick={() => authService.logout()} className="p-2 underline">{t('billingSignOut')}</button>
          <button type="button" onClick={onClose} className="p-2 underline">{t('close')}</button>
        </div>
      </section>
    </main>
  );
}
