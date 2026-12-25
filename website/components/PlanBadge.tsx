import {useTranslations} from 'next-intl';
import type {PlanCode} from '@/lib/plans';

const styles: Record<PlanCode, string> = {
  free: 'bg-mint text-leaf-ink',
  pro: 'bg-grape-100 text-grape-800',
  business: 'bg-ink text-white',
};

/** The first plan that includes a feature; higher plans include it too. */
export default function PlanBadge({plan, className = ''}: {plan: PlanCode; className?: string}) {
  const t = useTranslations('planBadge');
  return (
    <span className={`inline-flex w-fit shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.8125rem] font-semibold ${styles[plan]} ${className}`}>
      {t(plan)}
    </span>
  );
}
