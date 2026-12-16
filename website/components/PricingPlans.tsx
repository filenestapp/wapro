'use client';

import Link from 'next/link';
import {useLocale, useTranslations} from 'next-intl';
import {useState} from 'react';
import {Check, HardDrive, Sparkles, Users} from 'lucide-react';
import {CHROME_WEB_STORE_URL} from '@/lib/seo';
import {PLANS, registerUrl, type BillingInterval, type Plan} from '@/lib/plans';

export default function PricingPlans() {
  const t = useTranslations('pricing');
  const [interval, setBillingInterval] = useState<BillingInterval>('month');

  return (
    <>
      <div className="flex justify-center">
        <div
          role="group"
          aria-label={t('billing.label')}
          className="inline-flex items-center gap-1 rounded-full border border-line bg-white p-1 shadow-tile"
        >
          {(['month', 'year'] as const).map((value) => {
            const selected = interval === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                onClick={() => setBillingInterval(value)}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-[0.9375rem] font-semibold transition-colors ${
                  selected ? 'bg-ink text-white' : 'text-ink-soft hover:bg-grape-50 hover:text-grape-700'
                }`}
              >
                {value === 'month' ? t('billing.monthly') : t('billing.yearly')}
                {value === 'year' && (
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${selected ? 'bg-sun text-ink' : 'bg-grape-50 text-grape-700'}`}>
                    {t('billing.save')}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-10 grid items-start gap-4 lg:grid-cols-3">
        {PLANS.map((plan) => (
          <PlanCard key={plan.code} plan={plan} interval={interval} />
        ))}
      </div>
    </>
  );
}

function PlanCard({plan, interval}: {plan: Plan; interval: BillingInterval}) {
  const t = useTranslations('pricing');
  const locale = useLocale();
  const isFree = plan.code === 'free';
  const yearly = interval === 'year' && !isFree;
  const price = yearly ? plan.priceYearly : plan.priceMonthly;

  let billingNote: string;
  if (isFree) billingNote = t('freeNote');
  else if (yearly) billingNote = t('yearlyNote', {price: `$${(plan.priceYearly / 12).toFixed(2)}`});
  else billingNote = t('monthlyNote');

  const limits = [
    {
      icon: Users,
      text: plan.extraSeats
        ? t('limits.extraSeats', {count: plan.seats})
        : t('limits.seats', {count: plan.seats}),
    },
    {icon: Sparkles, text: t('limits.aiCredits', {count: plan.aiCreditsMonthly})},
    {icon: HardDrive, text: t('limits.storage', {size: plan.storage})},
  ];

  return (
    <article
      className={`relative flex h-full flex-col rounded-[1.75rem] bg-white p-7 sm:p-8 ${
        plan.featured ? 'shadow-window ring-2 ring-grape-600' : 'border border-line shadow-tile'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[1.5rem] font-bold leading-tight">{t(`${plan.code}.name`)}</h2>
        {plan.featured && (
          <span className="rounded-full bg-sun px-3 py-1 text-sm font-semibold text-ink">{t('popular')}</span>
        )}
      </div>
      <p className="mt-2 min-h-[3.3em] text-ink-soft">{t(`${plan.code}.description`)}</p>

      <p className="mt-6 flex items-baseline gap-1">
        <span className="font-display text-[3.5rem] font-bold leading-none tracking-[-0.04em]">${price}</span>
        <span className="text-ink-mute">{yearly ? t('perYear') : t('perMonth')}</span>
      </p>
      <p className="mt-2 text-[0.9375rem] text-ink-mute">{billingNote}</p>

      {plan.code === 'free' ? (
        <>
          <a
            href={CHROME_WEB_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary mt-7 w-full"
          >
            {t('free.cta')}
          </a>
          <Link
            href={`/${locale}/download`}
            className="mt-3 text-center text-[0.9375rem] font-semibold text-grape-700 underline decoration-grape-200 decoration-2 underline-offset-4 hover:decoration-grape-600"
          >
            {t('free.altCta')}
          </Link>
        </>
      ) : (
        <>
          <a
            href={registerUrl(plan.code, interval)}
            className={`mt-7 w-full ${plan.featured ? 'btn-primary' : 'btn-secondary'}`}
          >
            {t(`${plan.code}.cta`)}
          </a>
          {plan.trialDays > 0 && (
            <p className="mt-3 text-center text-[0.9375rem] font-semibold text-leaf-ink">
              {t('trial', {days: plan.trialDays})}
            </p>
          )}
        </>
      )}

      <ul aria-label={t('limitsLabel')} className="mt-7 space-y-3 rounded-[1.25rem] bg-paper p-5">
        {limits.map(({icon: Icon, text}) => (
          <li key={text} className="flex items-start gap-2.5 text-[0.9375rem] font-semibold">
            <Icon className="mt-0.5 h-5 w-5 shrink-0 text-grape-600" aria-hidden="true" />
            {text}
          </li>
        ))}
      </ul>

      <ul className="mt-6 space-y-3">
        {t(`${plan.code}.features`)
          .split('|')
          .map((feature) => (
            <li key={feature} className="flex items-start gap-2.5 text-[0.9375rem]">
              <Check className="mt-0.5 h-5 w-5 shrink-0 text-leaf" aria-hidden="true" />
              {feature}
            </li>
          ))}
      </ul>
    </article>
  );
}
