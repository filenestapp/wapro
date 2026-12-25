import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X, Check, Crown, Lock, ExternalLink, Loader2, Sparkles } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { authService } from '../../services/authService';
import { ALL_NAV_GROUPS, permissionKey } from '../navGroups';
import { formatBytes } from '../../utils/formatBytes';
import AccessAction from './AccessAction';
import { reasonCopy, showsPlans } from './accessReason';
import BusinessUpgrade from './BusinessUpgrade';
import { openPaymentPage } from './paymentPage';
import { billingService } from '../../services/billingService';
import { EMAIL_VERIFICATION_REQUIRED, isPaywallErrorCode } from '../../services/apiClient';

const isHandledByGateEvent = (error) =>
  error?.code === EMAIL_VERIFICATION_REQUIRED ||
  ((error?.status === 402 || error?.status === 429) && isPaywallErrorCode(error?.code));

// Refusals of the server that name what to do first (contract §3.2).
const CHECKOUT_ERRORS = {
  OWNER_REQUIRED: 'upgradeOwnerOnly',
  SEAT_CHANGE_SCHEDULED: 'upgradeScheduled',
  SUBSCRIPTION_PAYMENT_DUE: 'upgradePaymentDue',
  BUSINESS_PLAN_ACTIVE: 'upgradeProAfterBusiness',
};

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

// A Business plan without renewal is over at its end date, also before the server has heard from Stripe.
const withoutEndedBusiness = subscription => (
  subscription?.planCode === 'business' && subscription.status === 'active' && subscription.cancelAtPeriodEnd
    && Date.parse(subscription.currentPeriodEnd) <= Date.now()
    ? { ...subscription, status: 'canceled', effectivePlanCode: 'free', hasStripeSubscription: false }
    : subscription
);

const UpgradeModal = ({ subscription: stored = null, pagePermissions, reasonFor }) => {
  const subscription = withoutEndedBusiness(stored);
  const { t, currentLanguage } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [paywallDetail, setPaywallDetail] = useState(null);
  const [interval, setInterval] = useState('month');
  const [plans, setPlans] = useState(FALLBACK_PLANS);
  const [loadingPlan, setLoadingPlan] = useState(null);
  const [errorKey, setErrorKey] = useState('');
  // The Business step: seats, interval and price before the Stripe page.
  const [businessStep, setBusinessStep] = useState(false);
  const dialog = useRef(null);
  const trigger = useRef(null);
  const heading = useRef(null);
  const feature = paywallDetail?.code === 'UPGRADE_REQUIRED' ? paywallDetail.feature : null;
  const group = feature && !paywallDetail.pageOnly && ALL_NAV_GROUPS.find(item => item.id === feature);
  const page = feature && ALL_NAV_GROUPS.flatMap(item => item.pages).find(item => item.id === feature);
  const featureReason = (group || page || feature === 'plugins_webhooks') && reasonFor?.(feature, paywallDetail.pageOnly);
  // This user cannot buy anything: more seats, or credits for the workspace, are up to the owner.
  const seatOverLimit = Boolean(subscription?.seatOverLimit) && authService.isAuthenticated();
  const reason = featureReason || (seatOverLimit && 'seat');
  const guidance = reason && !showsPlans(reason);
  // The workspace shares its credits, so another seat would not help.
  const creditsShort = reason === 'seat' && paywallDetail?.code === 'AI_QUOTA_EXCEEDED';
  const nowAllowed = !paywallDetail?.status && pagePermissions && (group?.pages || (page ? [page] : []))
    .some(item => pagePermissions[permissionKey(item.id)] === true);

  useEffect(() => {
    if (nowAllowed && !loadingPlan) setIsOpen(false);
  }, [nowAllowed, loadingPlan]);

  // The seat is covered again.
  useEffect(() => {
    if (!seatOverLimit) setIsOpen(false);
  }, [seatOverLimit]);

  useLayoutEffect(() => {
    if (!isOpen) {
      if (document.activeElement === document.body) trigger.current?.focus();
      trigger.current = null;
      return;
    }
    const node = dialog.current;
    if (node?.showModal) node.showModal();
    else node?.setAttribute('open', '');
    return () => node?.close?.();
  }, [isOpen]);

  // The button that opened the step is gone.
  useEffect(() => {
    if (isOpen && businessStep) heading.current?.focus();
  }, [isOpen, businessStep]);

  useEffect(() => {
    const handlePaywall = (event) => {
      const detail = event?.detail || null;
      if (!dialog.current) trigger.current = document.activeElement;
      setPaywallDetail(detail);
      setBusinessStep(detail?.planCode === 'business');
      setErrorKey(event?.type === 'billing:open-upgrade' && detail?.checkoutFailed ? 'billingCheckoutError' : '');
      if (event?.type === 'billing:open-upgrade' && (detail?.interval === 'month' || detail?.interval === 'year')) {
        setInterval(detail.interval);
      }
      setIsOpen(true);
    };

    const close = () => setIsOpen(false);
    window.addEventListener('auth:session-changed', close);
    window.addEventListener('billing:email-verification-required', close);
    window.addEventListener('billing:paywall-required', handlePaywall);
    window.addEventListener('billing:open-upgrade', handlePaywall);
    return () => {
      window.removeEventListener('auth:session-changed', close);
      window.removeEventListener('billing:email-verification-required', close);
      window.removeEventListener('billing:paywall-required', handlePaywall);
      window.removeEventListener('billing:open-upgrade', handlePaywall);
    };
  }, []);

  // Escape closes only this dialog (onCancel), not the window behind it.
  useEffect(() => {
    if (!isOpen) return undefined;
    const keepEscape = (event) => {
      if (event.key === 'Escape') event.stopPropagation();
    };
    window.addEventListener('keydown', keepEscape, true);
    return () => window.removeEventListener('keydown', keepEscape, true);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    if (!guidance) billingService.listPlans()
      .then((serverPlans) => {
        if (!active || !Array.isArray(serverPlans) || serverPlans.length === 0) return;
        const paid = serverPlans.filter((p) => p.code === 'pro' || p.code === 'business');
        if (paid.length > 0) setPlans(paid);
      })
      .catch(() => null);

    return () => { active = false; };
  }, [isOpen, guidance]);

  if (!isOpen || (nowAllowed && !loadingPlan)) return null;

  const isAuthenticated = authService.isAuthenticated();
  const effectivePlan = subscription?.effectivePlanCode || 'free';
  const currentPlan = { free: 'billingFreePlan', pro: 'billingProPlan', business: 'billingBusinessPlan' }[effectivePlan];
  const showPlan = reason && !['signIn', 'verify', 'retry', 'seat'].includes(reason) && currentPlan;
  const trialDays = subscription?.status === 'trialing'
    ? Math.ceil((Date.parse(subscription.trialEndsAt) - Date.now()) / 86400000) : null;
  const trialEnded = effectivePlan === 'free' && (
    (trialDays !== null && trialDays <= 0) || (subscription?.status === 'expired' && subscription.trialEndsAt)
  );

  // Without a known role the server decides.
  const role = isAuthenticated && authService.getState?.()?.userAuth?.user?.role;
  const isOwner = !role || role === 'owner';
  const paymentDue = isAuthenticated && subscription?.hasStripeCustomer
    && ['past_due', 'unpaid', 'incomplete'].includes(subscription.status);
  // A running Business plan cannot change to Pro (contract §4.2 item 3).
  const hasBusiness = isAuthenticated && effectivePlan === 'business';
  const businessEnd = Date.parse(subscription?.currentPeriodEnd || '');
  const businessEnds = subscription?.cancelAtPeriodEnd || subscription?.status === 'canceled';
  const showBusiness = isAuthenticated && effectivePlan !== 'business' && (businessStep || reason === 'business');

  const getHeaderCopy = () => {
    const code = paywallDetail?.code;
    if (creditsShort) return { title: t('billingCreditsLabel'), subtitle: t('billingSharedCreditsLow') };
    if (reason === 'seat') {
      return {
        title: t(group?.labelKey || page?.labelKey || 'billingModalTitleSeatLimit'),
        subtitle: t(paywallDetail?.noticeKey || reasonCopy.seat[0], paywallDetail?.noticeParams),
      };
    }
    if (businessStep) return { title: t('billingSelectBusiness') };
    if (paywallDetail?.noticeKey) {
      return {
        title: t('billingModalTitleUpgradeRequired'),
        subtitle: t(paywallDetail.noticeKey, paywallDetail.noticeParams),
      };
    }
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
    if (code === 'STORAGE_LIMIT_REACHED') {
      const { usedBytes, limitBytes } = paywallDetail.data ?? {};
      return {
        title: t('billingModalTitleStorageFull'),
        subtitle: t('billingModalSubtitleStorageFull', { used: formatBytes(usedBytes), limit: formatBytes(limitBytes) }),
      };
    }
    if (reason) {
      const labelKey = group?.labelKey || page?.labelKey;
      return {
        title: t(labelKey || 'accessIntegrations'),
        subtitle: t(reasonCopy[reason][0]),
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

  const availablePlans = reason === 'business' ? plans.filter(plan => plan.code === 'business') : plans;
  const handleSelectPlan = async (planCode) => {
    setErrorKey('');
    if (planCode === 'business' && isAuthenticated && effectivePlan !== 'business') {
      setBusinessStep(true);
      return;
    }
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

    await openCheckout({ planCode, interval });
  };

  const openCheckout = async (choice) => {
    setErrorKey('');
    setLoadingPlan(choice.planCode);
    try {
      openPaymentPage(await billingService.createCheckoutSession(choice));
      setIsOpen(false);
    } catch (err) {
      if (!isHandledByGateEvent(err)) {
        setErrorKey(CHECKOUT_ERRORS[err?.code] || 'billingCheckoutError');
      }
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleManagePortal = async () => {
    setErrorKey('');
    setLoadingPlan('portal');
    try {
      const portalUrl = await billingService.createPortalSession();
      openPaymentPage(portalUrl);
      setIsOpen(false);
    } catch (err) {
      if (!isHandledByGateEvent(err)) {
        setErrorKey(CHECKOUT_ERRORS[err?.code] || 'billingPortalError');
      }
    } finally {
      setLoadingPlan(null);
    }
  };

  return (
    <dialog
      ref={dialog}
      onCancel={event => {
        event.preventDefault();
        if (!loadingPlan) setIsOpen(false);
      }}
      // The browser closes the dialog on a second Escape, also while a checkout is starting.
      onClose={event => {
        if (!event.currentTarget.open) setIsOpen(false);
      }}
      className={`m-auto max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl bg-transparent p-0 backdrop:bg-black/50 backdrop:backdrop-blur-sm ${guidance || showBusiness || reason === 'business' || !isOwner ? 'max-w-md' : 'max-w-2xl'}`}
      role="dialog"
      aria-modal="true"
      aria-describedby={subtitle ? 'wapro-access-description' : undefined}
      aria-labelledby="wapro-upgrade-modal-title"
    >
      <div className="overflow-hidden rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-xl">
        <div className="flex items-start justify-between px-6 py-5 border-b border-gray-100 dark:border-gray-700 bg-[#FAF9FF] dark:bg-gray-800/80">
          <div className={`flex gap-3 ${subtitle ? 'items-start' : 'items-center'}`}>
            <div className="w-9 h-9 rounded-xl bg-[#5B3BEA] text-white flex items-center justify-center flex-shrink-0">
              {reason ? <Lock size={18} aria-hidden="true" /> : <Crown size={18} />}
            </div>
            <div>
              <h2 ref={heading} tabIndex={-1} id="wapro-upgrade-modal-title" className="focus:outline-none text-lg font-semibold text-[#16132B] dark:text-gray-100">
                {title}
              </h2>
              {subtitle && (
                <p id="wapro-access-description" className="text-sm text-gray-600 dark:text-gray-300 mt-1">
                  {subtitle}
                </p>
              )}
              {showPlan && (
                <p className="mt-2 text-xs font-medium text-wa-green-dark dark:text-[#B9A8FF]">
                  {t('billingCurrentPlanBadge')} · {t(currentPlan)}
                  {trialDays > 0 && <> · {t('billingTrialBadge', { days: trialDays })}</>}
                  {trialEnded && <> · {t('accountCenterExpired')}</>}
                </p>
              )}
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

        {creditsShort ? null : guidance ? (
          <div className="p-5">
            <AccessAction key={reason} reason={reason} onClose={() => setIsOpen(false)} />
          </div>
        ) : !isOwner ? (
          <p className="p-6 text-sm text-[#16132B] dark:text-gray-100">{t('upgradeOwnerOnly')}</p>
        ) : (
          <div className="p-6">
            {errorKey && (
              <div role="alert" className="mb-4 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 py-2 text-xs text-[#B42318] dark:text-red-300">
                {t(errorKey, { link: t('billingManageBillingInvoices') })}
              </div>
            )}

            {showBusiness ? (paymentDue ? (
              <p className="text-sm text-[#16132B] dark:text-gray-100">{t('upgradePaymentDue', { link: t('billingManageBillingInvoices') })}</p>
            ) : (
              <BusinessUpgrade
                plan={plans.find(plan => plan.code === 'business') || FALLBACK_PLANS[1]}
                pro={plans.find(plan => plan.code === 'pro')}
                subscription={subscription}
                trialDays={trialDays}
                initialInterval={interval}
                busy={Boolean(loadingPlan)}
                onSubmit={choice => openCheckout({ planCode: 'business', ...choice })}
                t={t}
                currentLanguage={currentLanguage}
              />
            )) : (<>
            <div className="flex items-center justify-between gap-4 mb-5 flex-wrap">
              <div
                role="radiogroup"
                aria-label={t('billingInterval')}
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

            {!availablePlans.length && <p role="status" className="text-sm dark:text-gray-200">{t('accessUnknown')}</p>}
            <div className={availablePlans.length === 1 ? 'grid' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
              {availablePlans.map((plan) => {
                const isPro = plan.code === 'pro';
                const isCurrent = isPro ? isAuthenticated && effectivePlan === 'pro' && subscription?.status === 'active' : hasBusiness;
                const unavailable = isCurrent || (isPro && hasBusiness);
                const priceCents = interval === 'year' ? plan.priceYearlyCents : plan.priceMonthlyCents;
                const priceLabel = interval === 'year' ? t('billingPerYear') : t('billingPerMonth');
                const isBusy = loadingPlan === plan.code;

                return (
                  <div
                    key={plan.code}
                    className={`rounded-xl border p-5 flex flex-col justify-between transition-all ${
                      isPro !== hasBusiness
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
                        {isPro && !isAuthenticated && <> · {t('billingTrialOffer')}</>}
                      </p>

                      <ul className="space-y-1.5 mb-5 text-xs text-gray-700 dark:text-gray-300">
                        <li className="flex items-center gap-2">
                          <Check size={14} className="text-[#5B3BEA] dark:text-[#B9A8FF] flex-shrink-0" />
                          <span>{t('billingPlanSeats', { count: plan.seatLimit })}</span>
                        </li>
                        <li className="flex items-center gap-2">
                          <Check size={14} className="text-[#5B3BEA] dark:text-[#B9A8FF] flex-shrink-0" />
                          <span>{plan.aiCreditsMonthly.toLocaleString(currentLanguage)} {t('billingCreditsLabel')} / {t('billingMonthly')}</span>
                        </li>
                      </ul>
                      {isPro && hasBusiness && (
                        <p id="wapro-pro-later" className="mb-4 text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                          {businessEnd > Date.now() && (
                            <>{t('upgradeBusinessUntil', { date: new Date(businessEnd).toLocaleDateString(currentLanguage, { dateStyle: 'medium' }) })} </>
                          )}
                          {t(businessEnds ? 'upgradeAfterBusinessEnds' : 'upgradeProAfterBusiness', { link: t('billingManageBillingInvoices') })}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(loadingPlan) || unavailable}
                      aria-describedby={isPro && hasBusiness ? 'wapro-pro-later' : undefined}
                      onClick={() => handleSelectPlan(plan.code)}
                      className={`w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                        unavailable
                          ? 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400 cursor-not-allowed'
                          : isPro
                            ? 'bg-[#5B3BEA] hover:bg-[#4A2BC9] text-white'
                            : 'bg-[#F3F0FF] hover:bg-[#E7E0FF] text-[#4A2BC9] dark:bg-[#7C63F7]/25 dark:hover:bg-[#7C63F7]/35 dark:text-[#B9A8FF]'
                      }`}
                    >
                      {isBusy && <Loader2 size={15} className="animate-spin" />}
                      <span>{t(isCurrent ? 'billingCurrentPlanBadge' : unavailable ? 'upgradeNotNow' : isPro ? 'billingSelectPro' : 'billingSelectBusiness')}</span>
                      {!unavailable && <ExternalLink size={14} />}
                    </button>
                  </div>
                );
              })}
            </div>

            </>)}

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
        )}
      </div>
    </dialog>
  );
};

export default UpgradeModal;
