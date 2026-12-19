import React, { useEffect, useState } from 'react';
import { X, Check, Crown, ExternalLink, Loader2, Sparkles } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { authService } from '../../services/authService';
import { billingService } from '../../services/billingService';

const FALLBACK_PLANS = [
  {
    code: 'pro',
    name: 'Pro',
    priceMonthlyCents: 1900,
    priceYearlyCents: 18200,
    seatLimit: 1,
    aiCreditsMonthly: 2000,
    storageLimitMb: 2048,
  },
  {
    code: 'business',
    name: 'Business',
    priceMonthlyCents: 4900,
    priceYearlyCents: 47000,
    seatLimit: 3,
    aiCreditsMonthly: 10000,
    storageLimitMb: 10240,
  },
];

const formatDollars = (cents) => {
  const amount = Math.round((Number(cents) || 0) / 100);
  return `$${amount}`;
};

const UpgradeModal = ({ subscription = null }) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [paywallDetail, setPaywallDetail] = useState(null);
  const [interval, setInterval] = useState('month');
  const [plans, setPlans] = useState(FALLBACK_PLANS);
  const [loadingPlan, setLoadingPlan] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const handlePaywall = (event) => {
      setPaywallDetail(event?.detail || null);
      setErrorMsg('');
      setIsOpen(true);
    };
    const handleOpenUpgrade = (event) => {
      setPaywallDetail(event?.detail || null);
      setErrorMsg('');
      setIsOpen(true);
    };

    window.addEventListener('billing:paywall-required', handlePaywall);
    window.addEventListener('billing:open-upgrade', handleOpenUpgrade);
    return () => {
      window.removeEventListener('billing:paywall-required', handlePaywall);
      window.removeEventListener('billing:open-upgrade', handleOpenUpgrade);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    billingService.listPlans()
      .then((serverPlans) => {
        if (!active || !Array.isArray(serverPlans) || serverPlans.length === 0) return;
        const paid = serverPlans.filter((p) => p.code === 'pro' || p.code === 'business');
        if (paid.length > 0) setPlans(paid);
      })
      .catch(() => null);

    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !loadingPlan) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, loadingPlan]);

  if (!isOpen) return null;

  const isAuthenticated = authService.isAuthenticated();
  const effectivePlan = subscription?.effectivePlanCode || 'free';

  const getHeaderCopy = () => {
    const code = paywallDetail?.code;
    if (code === 'SIGN_IN_REQUIRED') {
      return { title: t('billingTranslationAccess'), subtitle: t('authRequiredAi') };
    }
    if (code === 'SEAT_LIMIT_REACHED') {
      return {
        title: t('billingModalTitleSeatLimit'),
        subtitle: paywallDetail?.message || t('billingModalSubtitleSeatLimit'),
      };
    }
    if (code === 'AI_QUOTA_EXCEEDED') {
      return {
        title: t('billingModalTitleQuotaExceeded'),
        subtitle: t('billingModalSubtitleQuotaExceeded', {
          remaining: paywallDetail?.remaining ?? 0,
          limit: paywallDetail?.limit ?? 50,
        }),
      };
    }
    if (code === 'UPGRADE_REQUIRED') {
      return {
        title: t('billingModalTitleUpgradeRequired'),
        subtitle: paywallDetail?.message || t('billingModalSubtitleUpgradeRequired'),
      };
    }
    return {
      title: t('billingModalTitleDefault'),
      subtitle: t('billingModalSubtitleDefault'),
    };
  };

  const { title, subtitle } = getHeaderCopy();

  const handleSelectPlan = async (planCode) => {
    setErrorMsg('');
    if (!isAuthenticated) {
      setIsOpen(false);
      window.dispatchEvent(new CustomEvent('billing:open-auth', {
        detail: {
          mode: 'register',
          pendingUpgrade: { planCode, interval },
        },
      }));
      return;
    }

    setLoadingPlan(planCode);
    try {
      const checkoutUrl = await billingService.createCheckoutSession({
        planCode,
        interval,
      });
      billingService.openExternalUrl(checkoutUrl);
      setIsOpen(false);
    } catch (err) {
      setErrorMsg(err?.message || t('billingCheckoutError'));
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleManagePortal = async () => {
    setErrorMsg('');
    setLoadingPlan('portal');
    try {
      const portalUrl = await billingService.createPortalSession();
      billingService.openExternalUrl(portalUrl);
      setIsOpen(false);
    } catch (err) {
      setErrorMsg(err?.message || t('billingCheckoutError'));
    } finally {
      setLoadingPlan(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wapro-upgrade-modal-title"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between px-6 py-5 border-b border-gray-100 dark:border-gray-700 bg-[#FAF9FF] dark:bg-gray-800/80">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#5B3BEA] text-white flex items-center justify-center flex-shrink-0">
              <Crown size={18} />
            </div>
            <div>
              <h2 id="wapro-upgrade-modal-title" className="text-lg font-semibold text-[#16132B] dark:text-gray-100">
                {title}
              </h2>
              <p className="text-xs text-gray-600 dark:text-gray-300 mt-0.5">
                {subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => !loadingPlan && setIsOpen(false)}
            aria-label={t('close')}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6">
          <div className="flex items-center justify-between gap-4 mb-5 flex-wrap">
            <div
              role="radiogroup"
              aria-label="Billing interval"
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F3F0FF] dark:bg-gray-900"
            >
              {[
                { id: 'month', label: t('billingMonthly') },
                { id: 'year', label: `${t('billingYearly')} · ${t('billingSave20')}` },
              ].map((opt) => {
                const selected = interval === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setInterval(opt.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      selected
                        ? 'bg-[#5B3BEA] text-white shadow-sm'
                        : 'text-[#4A2BC9] dark:text-[#B9A8FF] hover:bg-white/60 dark:hover:bg-gray-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {!isAuthenticated && (
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  window.dispatchEvent(new CustomEvent('billing:open-auth', { detail: { mode: 'login' } }));
                }}
                className="text-xs font-medium text-[#5B3BEA] dark:text-[#B9A8FF] flex items-center gap-1 hover:underline"
              >
                <Sparkles size={13} />
                {t('billingAuthSignInTab')}
              </button>
            )}
          </div>

          {errorMsg && (
            <div className="mb-4 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 py-2 text-xs text-[#B42318] dark:text-red-300">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {plans.map((plan) => {
              const isPro = plan.code === 'pro';
              const isCurrent = isAuthenticated && effectivePlan === plan.code && subscription?.status === 'active';
              const priceCents = interval === 'year' ? plan.priceYearlyCents : plan.priceMonthlyCents;
              const priceLabel = interval === 'year' ? t('billingPerYear') : t('billingPerMonth');
              const isBusy = loadingPlan === plan.code;

              return (
                <div
                  key={plan.code}
                  className={`rounded-xl border p-5 flex flex-col justify-between transition-all ${
                    isPro
                      ? 'border-[#5B3BEA] bg-[#FAF9FF] dark:bg-[#7C63F7]/10 shadow-sm'
                      : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h3 className="text-base font-bold text-[#16132B] dark:text-gray-100">
                        {plan.name}
                      </h3>
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#F3F0FF] text-[#4A2BC9] dark:bg-[#7C63F7]/30 dark:text-[#B9A8FF]">
                          {t('billingCurrentPlanBadge')}
                        </span>
                      )}
                    </div>

                    <div className="flex items-baseline gap-1 mb-3">
                      <span className="text-2xl font-bold text-[#16132B] dark:text-gray-100">
                        {formatDollars(priceCents)}
                      </span>
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        {priceLabel}
                      </span>
                    </div>

                    <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed mb-4">
                      {isPro ? t('billingProSummary') : t('billingBusinessSummary')}
                    </p>

                    <ul className="space-y-1.5 mb-5 text-xs text-gray-700 dark:text-gray-300">
                      <li className="flex items-center gap-2">
                        <Check size={14} className="text-[#5B3BEA] dark:text-[#B9A8FF] flex-shrink-0" />
                        <span>{t('billingSeatsCount', { used: plan.seatLimit, limit: plan.seatLimit })}</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check size={14} className="text-[#5B3BEA] dark:text-[#B9A8FF] flex-shrink-0" />
                        <span>{plan.aiCreditsMonthly.toLocaleString()} {t('billingCreditsLabel')} / {t('billingMonthly')}</span>
                      </li>
                    </ul>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(loadingPlan) || isCurrent}
                    onClick={() => handleSelectPlan(plan.code)}
                    className={`w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                      isCurrent
                        ? 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400 cursor-not-allowed'
                        : isPro
                          ? 'bg-[#5B3BEA] hover:bg-[#4A2BC9] text-white'
                          : 'bg-[#F3F0FF] hover:bg-[#E7E0FF] text-[#4A2BC9] dark:bg-[#7C63F7]/25 dark:hover:bg-[#7C63F7]/35 dark:text-[#B9A8FF]'
                    }`}
                  >
                    {isBusy && <Loader2 size={15} className="animate-spin" />}
                    <span>{isPro ? t('billingSelectPro') : t('billingSelectBusiness')}</span>
                    <ExternalLink size={14} />
                  </button>
                </div>
              );
            })}
          </div>

          {isAuthenticated && subscription?.hasStripeCustomer && (
            <div className="mt-5 pt-4 border-t border-gray-100 dark:border-gray-700 flex justify-end">
              <button
                type="button"
                disabled={Boolean(loadingPlan)}
                onClick={handleManagePortal}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5B3BEA] hover:text-[#4A2BC9] dark:text-[#B9A8FF]"
              >
                {loadingPlan === 'portal' && <Loader2 size={13} className="animate-spin" />}
                <span>{t('billingManageBillingInvoices')}</span>
                <ExternalLink size={13} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default UpgradeModal;
