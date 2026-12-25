import React, { useState } from 'react';
import { ExternalLink, Loader2, Minus, Plus } from 'lucide-react';
import { RadioRow } from './SignUpPlan';

// Contract §1.1. Stripe shows the amounts again before the payment.
const EXTRA_SEAT_CENTS = { month: 2000, year: 19200 };
// Contract §2.
const EXTRA_SEAT_AMOUNTS = { credits: 2000, storage: '2 GB' };
const MAX_SEATS = 100;
const PRO_CENTS = { month: 1900, year: 18200 };

const dollars = cents => `$${(cents / 100).toLocaleString('en-US')}`;
const priceOf = (plan, interval) => (interval === 'year' ? plan.priceYearlyCents : plan.priceMonthlyCents);

/** A Pro plan that is paid through Stripe. Stripe then charges only the difference. */
export const hasPaidPro = subscription => subscription?.planCode === 'pro' && subscription.status === 'active' && subscription.hasStripeSubscription;

const Line = ({ label, value, strong }) => (
  <div className="flex items-baseline justify-between gap-3">
    <dt className="text-gray-600 dark:text-gray-300">{label}</dt>
    <dd className={`text-right ${strong ? 'text-xl font-bold' : 'font-medium'}`}>{value}</dd>
  </div>
);

/** Interval, seats and price of a Business plan before the Stripe page. */
export default function BusinessUpgrade({ plan, pro, subscription, trialDays, initialInterval, busy, onSubmit, t, currentLanguage }) {
  const paid = hasPaidPro(subscription);
  // Stripe would apply a change from yearly to monthly only when the paid year ends.
  const yearlyOnly = paid && subscription.billingInterval === 'year';
  const [chosen, setInterval] = useState(initialInterval);
  const interval = yearlyOnly ? 'year' : chosen;
  const [seats, setSeats] = useState(plan.seatLimit);
  const extra = seats - plan.seatLimit;
  const total = priceOf(plan, interval) + extra * EXTRA_SEAT_CENTS[interval];
  const period = t(interval === 'year' ? 'billingPerYear' : 'billingPerMonth');
  const newYear = paid && interval === 'year' && !yearlyOnly;
  const oldInterval = yearlyOnly ? 'year' : 'month';
  const change = step => setSeats(value => Math.min(MAX_SEATS, Math.max(plan.seatLimit, value + step)));
  const stepButton = 'p-2 text-[#4A2BC9] hover:bg-[#F3F0FF] disabled:opacity-40 dark:text-[#B9A8FF] dark:hover:bg-gray-700';

  const note = paid
    ? t(newYear ? 'upgradeNoteNewYear' : 'upgradeNoteDifference')
    : trialDays > 0 ? t('upgradeNoteTrial', { days: trialDays }) : t('upgradeNoteStart');

  return (
    <form
      className="space-y-4 text-sm tabular-nums text-[#16132B] dark:text-gray-100"
      onSubmit={event => { event.preventDefault(); if (!busy) onSubmit({ interval, quantity: seats }); }}
    >
      {yearlyOnly ? <p className="text-gray-600 dark:text-gray-300">{t('upgradeYearlyOnly')}</p> : (
        <RadioRow
          label={t('billingIntervalLabel')}
          value={interval}
          onChange={setInterval}
          options={[
            { id: 'month', content: t('billingMonthly') },
            { id: 'year', content: `${t('billingYearly')} · ${t('billingSave20')}` },
          ]}
          className="inline-flex gap-1 rounded-xl bg-[#F3F0FF] p-1 dark:bg-gray-900"
          optionClass={selected => `rounded-lg px-3 py-1.5 text-xs font-semibold ${
            selected ? 'bg-[#5B3BEA] text-white shadow-sm' : 'text-[#4A2BC9] hover:bg-white/60 dark:text-[#B9A8FF] dark:hover:bg-gray-800'
          }`}
        />
      )}
      <div className="flex items-center justify-between gap-3">
        <span id="wapro-upgrade-seats" className="text-gray-600 dark:text-gray-300">{t('upgradeSeats', { min: plan.seatLimit })}</span>
        <div role="group" aria-labelledby="wapro-upgrade-seats" className="inline-flex shrink-0 items-center overflow-hidden rounded-lg border border-gray-300 dark:border-gray-600">
          <button type="button" aria-label={t('upgradeFewerSeats')} disabled={extra === 0} onClick={() => change(-1)} className={stepButton}><Minus size={14} aria-hidden="true" /></button>
          <output aria-live="polite" className="min-w-10 border-x border-gray-300 px-2 py-1 text-center font-medium dark:border-gray-600">{seats}</output>
          <button type="button" aria-label={t('upgradeMoreSeats')} disabled={seats === MAX_SEATS} onClick={() => change(1)} className={stepButton}><Plus size={14} aria-hidden="true" /></button>
        </div>
      </div>
      <p className="text-xs text-gray-600 dark:text-gray-300">{t('upgradeExtraAmounts', { ...EXTRA_SEAT_AMOUNTS, credits: EXTRA_SEAT_AMOUNTS.credits.toLocaleString(currentLanguage) })}</p>
      <dl className="space-y-2">
        {paid ? (
          <>
            <Line label={t('upgradeNow')} value={dollars(pro ? priceOf(pro, oldInterval) : PRO_CENTS[oldInterval]) + t(oldInterval === 'year' ? 'billingPerYear' : 'billingPerMonth')} />
            <Line label={t('upgradeAfter')} value={dollars(total) + period} />
          </>
        ) : (
          <>
            <Line label={t('upgradeBase', { seats: plan.seatLimit })} value={dollars(priceOf(plan, interval))} />
            {extra > 0 && <Line label={t('upgradeExtra', { count: extra, price: dollars(EXTRA_SEAT_CENTS[interval]) })} value={dollars(extra * EXTRA_SEAT_CENTS[interval])} />}
          </>
        )}
        <div className="space-y-2 border-t border-gray-200 pt-3 dark:border-gray-700">
          {paid ? <Line label={t('upgradeToday')} value={t(newYear ? 'upgradeTodayNewYear' : 'upgradeTodayDifference')} /> : (
            <>
              <Line label={t('upgradeToday')} value={dollars(total)} strong />
              <Line label={t(interval === 'year' ? 'upgradeThenYear' : 'upgradeThenMonth')} value={dollars(total)} />
            </>
          )}
        </div>
      </dl>
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">{note}</p>
      <button type="submit" disabled={busy}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#5B3BEA] px-4 py-2.5 font-semibold text-white hover:bg-[#4A2BC9] disabled:opacity-60">
        {busy && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
        {t(paid ? 'upgradeReview' : 'upgradePay')}
        <ExternalLink size={14} aria-hidden="true" />
      </button>
    </form>
  );
}
