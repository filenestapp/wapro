import { t } from '../i18nService';

const URGENT_CONTRACT_DAYS = 7;
const NEAR_CONTRACT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ContractStatus =
  | { kind: 'none' }
  | { kind: 'overdue'; days: number }
  | { kind: 'today' }
  | { kind: 'soon'; days: number }
  | { kind: 'later'; date: string };

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function formatDate(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

/** How far away a contract end date is, in whole calendar days. */
export function getContractStatus(ced: unknown, now: Date = new Date()): ContractStatus {
  if (!ced) return { kind: 'none' };
  const end = new Date(ced as any);
  if (Number.isNaN(end.getTime())) return { kind: 'none' };
  const days = Math.round((startOfDay(end) - startOfDay(now)) / DAY_MS);
  if (days < 0) return { kind: 'overdue', days: -days };
  if (days === 0) return { kind: 'today' };
  if (days <= NEAR_CONTRACT_DAYS) return { kind: 'soon', days };
  return { kind: 'later', date: formatDate(end) };
}

export function isContractUrgent(status: ContractStatus): boolean {
  return status.kind === 'overdue' || status.kind === 'today'
    || (status.kind === 'soon' && status.days <= URGENT_CONTRACT_DAYS);
}

export function contractText(status: ContractStatus): string {
  switch (status.kind) {
    case 'overdue': return t('contractOverdue').replace('{0}', String(status.days));
    case 'today': return t('contractDueToday');
    case 'soon': return t('contractDueIn').replace('{0}', String(status.days));
    case 'later': return t('contractDueOn').replace('{0}', status.date);
    default: return '';
  }
}
