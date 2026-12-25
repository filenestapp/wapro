import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {localePath} from '@/lib/locale-path';
import {PLANS} from '@/lib/plans';

/** The three plans in a few lines each. The pricing page has the details. */
export default function PlanSummary({locale}: {locale: string}) {
  const t = useTranslations('pricing');

  return (
    <ul className="grid gap-4 md:grid-cols-3">
      {PLANS.map((plan) => (
        <li
          key={plan.code}
          className={`relative rounded-[1.75rem] bg-white p-6 transition duration-200 hover:-translate-y-1 hover:border-grape-200 ${
            plan.featured ? 'ring-2 ring-grape-600' : 'border border-line shadow-tile'
          }`}
        >
          <div className="flex items-baseline justify-between gap-3 md:block">
            <h3 className="text-[1.375rem] font-bold leading-tight">
              <Link href={localePath(locale, 'pricing')} className="after:absolute after:inset-0 after:rounded-[1.75rem]">
                {t(`${plan.code}.name`)}
              </Link>
            </h3>
            <p className="tabular-nums md:mt-3">
              <span className="font-display text-[2rem] font-bold leading-none tracking-[-0.03em]">${plan.priceMonthly}</span>
              <span className="ml-1 text-ink-mute">{t('perMonth')}</span>
            </p>
          </div>
          <p className="mt-3 text-ink-soft">{t(`${plan.code}.description`)}</p>
          <p className="mt-4 text-[0.9375rem] font-semibold tabular-nums">
            <span className="block">{t('limits.seats', {count: plan.seats})}</span>
            <span className="block">{t('limits.aiCredits', {count: plan.aiCreditsMonthly})}</span>
          </p>
        </li>
      ))}
    </ul>
  );
}
