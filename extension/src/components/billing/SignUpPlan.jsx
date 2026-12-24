import React from 'react';
import { LABEL_CLASS } from './emailCode';

// Business prices in dollars (contract §1.1). Stripe shows the amount again before the payment.
export const BUSINESS_PRICES = { month: ['$49', 'billingPerMonth'], year: ['$470', 'billingPerYear'] };

export const RadioRow = ({ label, options, value, onChange, className, optionClass }) => (
  <div role="radiogroup" aria-label={label} className={className}>
    {options.map(({ id, content }, index) => {
      const selected = value === id;
      return (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={selected}
          tabIndex={selected ? 0 : -1}
          onClick={() => onChange(id)}
          onKeyDown={(event) => {
            const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
            if (!step) return;
            event.preventDefault();
            const next = (index + step + options.length) % options.length;
            onChange(options[next].id);
            event.currentTarget.parentElement.children[next].focus();
          }}
          className={optionClass(selected)}
        >
          {content}
        </button>
      );
    })}
  </div>
);

/** The plan choice in the sign-up form: { planCode: 'pro' | 'business', interval: 'month' | 'year' }. */
export default function SignUpPlan({ value, onChange, t }) {
  const [price, period] = BUSINESS_PRICES[value.interval];
  const card = (name, ...lines) => (
    <>
      <span className="block text-sm font-semibold text-[#16132B] dark:text-gray-100">{name}</span>
      {lines.map((line) => <span key={line} className="block text-[11px] text-gray-600 dark:text-gray-300">{line}</span>)}
    </>
  );
  return (
    <div className="space-y-3">
      <div>
        <span className={LABEL_CLASS}>{t('authPlanLabel')}</span>
        <RadioRow
          label={t('authPlanLabel')}
          value={value.planCode}
          onChange={(planCode) => onChange({ ...value, planCode })}
          options={[
            { id: 'pro', content: card('Pro', t('authPlanProUse'), t('authPlanProTrial')) },
            { id: 'business', content: card('Business', t('authPlanBusinessUse'), t('authPlanBusinessPrice')) },
          ]}
          className="grid grid-cols-2 gap-2"
          optionClass={(selected) => `flex flex-col rounded-xl border-2 px-2.5 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5B3BEA] ${
            selected
              ? 'border-[#5B3BEA] bg-[#FAF9FF] dark:border-[#7C63F7] dark:bg-[#7C63F7]/10'
              : 'border-gray-200 hover:border-gray-300 dark:border-gray-600'
          }`}
        />
      </div>
      {value.planCode === 'business' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RadioRow
            label={t('billingIntervalLabel')}
            value={value.interval}
            onChange={(interval) => onChange({ ...value, interval })}
            options={[
              { id: 'month', content: t('billingMonthly') },
              { id: 'year', content: `${t('billingYearly')} · ${t('billingSave20')}` },
            ]}
            className="inline-flex gap-1 rounded-xl bg-[#F3F0FF] p-1 dark:bg-gray-900"
            optionClass={(selected) => `rounded-lg px-3 py-1.5 text-xs font-semibold ${
              selected ? 'bg-[#5B3BEA] text-white shadow-sm' : 'text-[#4A2BC9] hover:bg-white/60 dark:text-[#B9A8FF] dark:hover:bg-gray-800'
            }`}
          />
          <span className="text-sm font-semibold text-[#16132B] dark:text-gray-100">{price}{t(period)}</span>
        </div>
      )}
    </div>
  );
}
