'use client';

import Link from 'next/link';
import {useLocale, useTranslations} from 'next-intl';
import {useEffect, useRef, useState} from 'react';
import {Check, HardDrive, Minus, Sparkles, Users} from 'lucide-react';
import InstallButton from './InstallButton';
import {localePath} from '@/lib/locale-path';
import {EXTRA_SEAT_AMOUNTS, EXTRA_SEAT_PRICES, PLANS, registerUrl, type BillingInterval, type Plan, type PlanCode} from '@/lib/plans';

export default function PricingPlans() {
  const t = useTranslations('pricing');
  const [interval, setBillingInterval] = useState<BillingInterval>('year');
  const [changed, setChanged] = useState(false);
  const groupRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{left: number; width: number}>();

  // The dark pill slides to the chosen period. Until it is measured the button has its own background.
  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const measure = () => {
      const button = group.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (button) setPill({left: button.offsetLeft, width: button.offsetWidth});
    };
    measure();
    if (!('ResizeObserver' in window)) return;
    const observer = new ResizeObserver(measure);
    observer.observe(group);
    return () => observer.disconnect();
  }, [interval]);

  return (
    <>
      <div className="flex justify-center">
        <div
          ref={groupRef}
          role="group"
          aria-label={t('billing.label')}
          className="relative inline-flex items-center gap-1 rounded-full border border-line bg-white p-1 shadow-tile"
        >
          {pill && (
            <span
              className={`absolute inset-y-1 left-0 rounded-full bg-ink ${changed ? 'transition-[transform,width] duration-300 ease-out' : ''}`}
              style={{width: pill.width, transform: `translateX(${pill.left}px)`}}
              aria-hidden="true"
            />
          )}
          {(['month', 'year'] as const).map((value) => {
            const selected = interval === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setChanged(true);
                  setBillingInterval(value);
                }}
                className={`relative inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-[0.9375rem] font-semibold transition-colors ${
                  selected ? `text-white ${pill ? '' : 'bg-ink'}` : 'text-ink-soft hover:text-grape-700'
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
          <PlanCard key={plan.code} plan={plan} interval={interval} changed={changed} />
        ))}
      </div>

      <ComparisonMatrix interval={interval} />
    </>
  );
}

function PlanCard({plan, interval, changed}: {plan: Plan; interval: BillingInterval; changed: boolean}) {
  const t = useTranslations('pricing');
  const locale = useLocale();
  const isFree = plan.code === 'free';
  const yearly = interval === 'year' && !isFree;
  const displayPrice = yearly ? (plan.priceYearly / 12).toFixed(2) : String(plan.priceMonthly);

  let billingNote: string;
  if (isFree) billingNote = t('freeNote');
  else if (yearly) billingNote = t('yearlyNote', {total: `$${plan.priceYearly}`});
  else billingNote = t('monthlyNote');

  const limits = [
    {
      icon: Users,
      text: plan.extraSeat
        ? t(yearly ? 'limits.extraSeatsYearly' : 'limits.extraSeatsMonthly', {
            count: plan.seats,
            price: `$${yearly ? plan.extraSeat.priceYearly : plan.extraSeat.priceMonthly}`,
          })
        : t('limits.seats', {count: plan.seats}),
    },
    {icon: Sparkles, text: t(plan.extraSeat ? 'limits.aiCreditsExtra' : 'limits.aiCredits', {count: plan.aiCreditsMonthly, extra: EXTRA_SEAT_AMOUNTS.credits})},
    ...(plan.storage
      ? [{icon: HardDrive, text: t(plan.extraSeat ? 'limits.storageExtra' : 'limits.storage', {size: plan.storage, extra: EXTRA_SEAT_AMOUNTS.storage})}]
      : []),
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

      <p key={displayPrice} className={`mt-6 flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums ${changed ? 'swap-in' : ''}`}>
        <span className="font-display text-[3.25rem] font-bold leading-none tracking-[-0.04em]">${displayPrice}</span>
        <span className="text-ink-mute">{t('perMonth')}</span>
        {yearly && (
          <span className="text-sm font-medium text-ink-mute line-through">${plan.priceMonthly}</span>
        )}
      </p>
      <p className="mt-2 text-[0.9375rem] font-medium text-ink-soft tabular-nums">{billingNote}</p>

      {plan.code === 'free' ? (
        <>
          <InstallButton className="btn-secondary mt-7 w-full" icon={false} />
          <Link
            href={localePath(locale, 'download')}
            className="mt-3 text-center text-[0.9375rem] font-semibold text-grape-700 underline touch:hidden decoration-grape-200 decoration-2 underline-offset-4 hover:decoration-grape-600"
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

      <ul aria-label={t('limitsLabel')} className="mt-7 space-y-3 rounded-[1.25rem] bg-paper p-5 tabular-nums">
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

type CellValue = {kind: 'bool'; value: boolean} | {kind: 'text'; text: string};

function ComparisonMatrix({interval}: {interval: BillingInterval}) {
  const t = useTranslations('pricing');
  const tComp = useTranslations('pricing.comparison');
  const [mobilePlan, setMobilePlan] = useState<PlanCode>('pro');
  const [planChanged, setPlanChanged] = useState(false);
  const [freeCredits, proCredits] = PLANS.map((plan) => tComp('values.credits', {credits: plan.aiCreditsMonthly}));

  const proPrice =
    interval === 'year'
      ? tComp('yearlyCell', {total: '$182', monthly: '$15.17'})
      : tComp('monthlyCell', {price: '$19'});
  const businessPrice =
    interval === 'year'
      ? tComp('yearlyCell', {total: '$470', monthly: '$39.17'})
      : tComp('monthlyCell', {price: '$49'});

  const rows: Array<{label: string; free: CellValue; pro: CellValue; business: CellValue}> = [
    {
      label: tComp('rows.price'),
      free: {kind: 'text', text: '$0'},
      pro: {kind: 'text', text: proPrice},
      business: {kind: 'text', text: businessPrice},
    },
    {
      label: tComp('rows.trial'),
      free: {kind: 'bool', value: false},
      pro: {kind: 'text', text: tComp('values.trial14')},
      business: {kind: 'bool', value: false},
    },
    {
      label: tComp('rows.seats'),
      free: {kind: 'text', text: '1'},
      pro: {kind: 'text', text: '1'},
      business: {kind: 'text', text: tComp('values.businessSeats', EXTRA_SEAT_PRICES)},
    },
    {
      label: tComp('rows.aiCredits'),
      free: {kind: 'text', text: freeCredits},
      pro: {kind: 'text', text: proCredits},
      business: {kind: 'text', text: tComp('values.businessCredits', EXTRA_SEAT_AMOUNTS)},
    },
    {
      label: tComp('rows.storage'),
      free: {kind: 'bool', value: false},
      pro: {kind: 'text', text: '2 GB'},
      business: {kind: 'text', text: tComp('values.businessStorage', EXTRA_SEAT_AMOUNTS)},
    },
    {
      label: tComp('rows.localProductivity'),
      free: {kind: 'bool', value: true},
      pro: {kind: 'bool', value: true},
      business: {kind: 'bool', value: true},
    },
    {
      label: tComp('rows.cloudSync'),
      free: {kind: 'bool', value: false},
      pro: {kind: 'bool', value: true},
      business: {kind: 'bool', value: true},
    },
    {
      label: tComp('rows.bulkCampaigns'),
      free: {kind: 'text', text: tComp('values.freeBulk')},
      pro: {kind: 'bool', value: true},
      business: {kind: 'bool', value: true},
    },
    {
      label: tComp('rows.library'),
      free: {kind: 'bool', value: false},
      pro: {kind: 'bool', value: true},
      business: {kind: 'bool', value: true},
    },
    {
      label: tComp('rows.aiAutoReply'),
      free: {kind: 'text', text: tComp('values.freeAutoReply')},
      pro: {kind: 'bool', value: true},
      business: {kind: 'bool', value: true},
    },
    {
      label: tComp('rows.automation'),
      free: {kind: 'bool', value: false},
      pro: {kind: 'bool', value: true},
      business: {kind: 'bool', value: true},
    },
    {
      label: tComp('rows.reports'),
      free: {kind: 'bool', value: false},
      pro: {kind: 'bool', value: true},
      business: {kind: 'bool', value: true},
    },
    {
      label: tComp('rows.teamPortal'),
      free: {kind: 'bool', value: false},
      pro: {kind: 'bool', value: false},
      business: {kind: 'bool', value: true},
    },
    {
      label: tComp('rows.pluginsWebhooks'),
      free: {kind: 'bool', value: false},
      pro: {kind: 'bool', value: false},
      business: {kind: 'bool', value: true},
    },
  ];

  const renderCell = (cell: CellValue) => {
    if (cell.kind === 'bool') {
      return cell.value ? (
        <span className="inline-flex items-center justify-center text-leaf">
          <Check className="h-5 w-5" aria-hidden="true" />
          <span className="sr-only">{tComp('included')}</span>
        </span>
      ) : (
        <span className="inline-flex items-center justify-center text-ink-mute/60">
          <Minus className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">{tComp('notIncluded')}</span>
        </span>
      );
    }
    return <span className="font-semibold text-ink tabular-nums">{cell.text}</span>;
  };

  return (
    <section className="mt-16 sm:mt-20" aria-labelledby="compare-plans-title">
      <div className="text-center">
        <h2 id="compare-plans-title" className="text-h3 font-bold tracking-[-0.02em] sm:text-[1.75rem]">
          {tComp('title')}
        </h2>
        <p className="mt-2 text-ink-soft">{tComp('subtitle')}</p>
      </div>

      {/* Phones show one plan at a time instead of a table that scrolls sideways. */}
      <div className="mt-8 md:hidden">
        <div role="group" aria-label={tComp('choosePlan')} className="relative grid grid-cols-3 rounded-full border border-line bg-white p-1 shadow-tile">
          <span
            className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full bg-ink transition-transform duration-300 ease-out"
            style={{transform: `translateX(${PLANS.findIndex(({code}) => code === mobilePlan) * 100}%)`}}
            aria-hidden="true"
          />
          {PLANS.map(({code}) => (
            <button
              key={code}
              type="button"
              aria-pressed={mobilePlan === code}
              onClick={() => {
                setPlanChanged(true);
                setMobilePlan(code);
              }}
              className={`relative min-h-11 rounded-full px-2 text-[0.9375rem] font-semibold transition-colors ${
                mobilePlan === code ? 'text-white' : 'text-ink-soft'
              }`}
            >
              {t(`${code}.name`)}
            </button>
          ))}
        </div>
        <dl className="mt-4 divide-y divide-line rounded-[1.75rem] border border-line bg-white px-5 shadow-tile">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-5 py-3.5 text-[0.9375rem]">
              <dt className="font-medium text-ink-soft">{row.label}</dt>
              <dd key={mobilePlan} className={`relative max-w-[55%] shrink-0 text-right ${planChanged ? 'swap-in' : ''}`}>{renderCell(row[mobilePlan])}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="relative mt-8 hidden overflow-x-auto rounded-[1.75rem] border border-line bg-white shadow-tile md:block">
        <table className="w-full min-w-[38rem] border-collapse text-left text-[0.9375rem]">
          <thead>
            <tr className="border-b border-line bg-paper/70">
              <th scope="col" className="w-[40%] px-5 py-4 font-display text-sm font-bold text-ink-soft sm:px-6">
                {tComp('featureCol')}
              </th>
              <th scope="col" className="w-[20%] px-4 py-4 text-center font-display text-base font-bold text-ink">
                {t('free.name')}
              </th>
              <th scope="col" className="w-[20%] bg-grape-50/70 px-4 py-4 text-center font-display text-base font-bold text-grape-700">
                {t('pro.name')}
              </th>
              <th scope="col" className="w-[20%] px-4 py-4 text-center font-display text-base font-bold text-ink">
                {t('business.name')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => (
              <tr key={row.label} className="transition-colors hover:bg-paper/40">
                <th scope="row" className="px-5 py-3.5 font-medium text-ink-soft sm:px-6">
                  {row.label}
                </th>
                <td className="px-4 py-3.5 text-center">{renderCell(row.free)}</td>
                <td className="bg-grape-50/35 px-4 py-3.5 text-center">{renderCell(row.pro)}</td>
                <td className="px-4 py-3.5 text-center">{renderCell(row.business)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
