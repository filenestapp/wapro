import React, { useEffect, useState } from 'react';
import { X, Sparkles, Loader2, AlertCircle } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { authService } from '../../services/authService';
import { billingService } from '../../services/billingService';
import whatsappService from '../../services/whatsapp';

const AuthModal = () => {
  const { t, currentLanguage } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [pendingUpgrade, setPendingUpgrade] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const handleOpen = (event) => {
      const detail = event?.detail || {};
      setMode(detail.mode === 'register' ? 'register' : 'login');
      setPendingUpgrade(detail.pendingUpgrade || null);
      setErrorMsg('');
      setIsOpen(true);
    };

    window.addEventListener('billing:open-auth', handleOpen);
    return () => window.removeEventListener('billing:open-auth', handleOpen);
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !submitting) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting]);

  if (!isOpen) return null;

  const resolveActiveWhatsAppUser = async () => {
    let timer = null;
    try {
      const lookupPromise = (async () => {
        const cachedUser = await whatsappService.getCurrentUser(false);
        if (cachedUser?.id) {
          return cachedUser;
        }
        const status = await whatsappService.checkStatus();
        if (status?.ready && status.user?.id) {
          return status.user;
        }
        const user = await whatsappService.getCurrentUser(true);
        return user?.id ? user : null;
      })();
      const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), 2500);
      });
      return await Promise.race([lookupPromise, timeoutPromise]);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setErrorMsg('');
    setSubmitting(true);

    try {
      if (mode === 'register') {
        await authService.register({
          email: email.trim(),
          password,
          displayName: displayName.trim() || undefined,
          workspaceName: workspaceName.trim() || undefined,
          locale: currentLanguage || 'en',
        });
      } else {
        await authService.login({
          email: email.trim(),
          password,
        });
      }

      const activeWaUser = await resolveActiveWhatsAppUser();
      if (activeWaUser?.id) {
        try {
          await authService.bindWhatsApp(activeWaUser, currentLanguage || 'en');
        } catch (bindErr) {
          if (bindErr?.code === 'SEAT_LIMIT_REACHED') {
            setIsOpen(false);
            return;
          }
          throw bindErr;
        }
      }

      await billingService.getSubscription().catch(() => null);
      setIsOpen(false);

      if (pendingUpgrade?.planCode) {
        const checkoutUrl = await billingService.createCheckoutSession({
          planCode: pendingUpgrade.planCode,
          interval: pendingUpgrade.interval || 'month',
        });
        billingService.openExternalUrl(checkoutUrl);
      }
    } catch (err) {
      setErrorMsg(err?.message || t('billingAuthErrorFallback'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wapro-auth-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-gray-700 bg-[#FAF9FF] dark:bg-gray-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#5B3BEA] text-white flex items-center justify-center">
              <Sparkles size={16} />
            </div>
            <div>
              <h2 id="wapro-auth-modal-title" className="text-base font-semibold text-[#16132B] dark:text-gray-100">
                WAPro Account
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('billingAuthSubtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => !submitting && setIsOpen(false)}
            aria-label={t('close')}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6">
          <div
            role="radiogroup"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F3F0FF] dark:bg-gray-900 mb-5"
          >
            {[
              { id: 'login', label: t('billingAuthSignInTab') },
              { id: 'register', label: t('billingAuthRegisterTab') },
            ].map((tab) => {
              const selected = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    setMode(tab.id);
                    setErrorMsg('');
                  }}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                    selected
                      ? 'bg-[#5B3BEA] text-white shadow-sm'
                      : 'text-[#4A2BC9] dark:text-[#B9A8FF] hover:bg-white/60 dark:hover:bg-gray-800'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {errorMsg && (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 py-2.5 text-xs text-[#B42318] dark:text-red-300">
              <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {t('billingAuthDisplayNameLabel')}
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-[#5B3BEA] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {t('billingAuthWorkspaceNameLabel')}
                  </label>
                  <input
                    type="text"
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    placeholder="Acme Sales"
                    className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-[#5B3BEA] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('billingAuthEmailLabel')}
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-[#5B3BEA] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('billingAuthPasswordLabel')}
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-[#5B3BEA] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20"
              />
              {mode === 'register' && (
                <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                  {t('billingAuthPasswordHint')}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-[#5B3BEA] hover:bg-[#4A2BC9] disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white transition-colors"
            >
              {submitting && <Loader2 size={16} className="animate-spin" />}
              <span>
                {submitting
                  ? t('billingAuthSubmitting')
                  : mode === 'register'
                    ? t('billingAuthRegisterSubmit')
                    : t('billingAuthSignInSubmit')}
              </span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

export default AuthModal;
