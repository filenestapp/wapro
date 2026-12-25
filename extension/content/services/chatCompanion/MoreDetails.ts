import type { CompanionDetails } from '../../../src/types/chatCompanion';
import { contentI18n, t } from '../i18nService';
import { contractText, getContractStatus, isContractUrgent } from '../ui/contractStatus';
import { element } from './dom';

function languageName(code: string): string {
  try {
    return new Intl.DisplayNames([contentI18n.getCurrentLanguage()], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
}

function birthdayText(birthday: string): string {
  // The day that is written there, not the one of that moment here.
  const day = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/.exec(birthday.trim())?.[0];
  const date = new Date(`${day}T00:00`);
  // JavaScript makes March 2 of February 30.
  return !day || date.getDate() !== Number(day.slice(8)) ? birthday
    : date.toLocaleDateString(contentI18n.getCurrentLanguage(), { month: 'long', day: 'numeric' });
}

/** Read-only and folded at first. What is not filled in is not there. */
export class MoreDetails {
  readonly element = element('details', 'wa-pro-companion-section wa-pro-companion-more');
  private contract = element('span', 'wa-pro-companion-more-contract');
  private rows = element('dl', 'wa-pro-companion-rows');
  private shown = '';

  /** `open`: kept while the person goes through the chats. */
  constructor(open: boolean, onToggle: (open: boolean) => void) {
    const summary = element('summary', '');
    summary.append(element('span', '', t('companionDetails')), this.contract);
    this.element.open = open;
    this.element.addEventListener('toggle', () => onToggle(this.element.open));
    this.element.append(summary, this.rows);
  }

  update(details: CompanionDetails = {}): void {
    const { email, language, birthday, contractEnd } = details;
    const contract = getContractStatus(contractEnd);
    const rows = [
      ['companionEmail', email],
      ['companionLanguage', language && languageName(language)],
      ['companionBirthday', birthday && birthdayText(birthday)],
      ['companionContractEnd', contractEnd && contract.kind !== 'none'
        && new Date(contractEnd).toLocaleDateString(contentI18n.getCurrentLanguage(), { dateStyle: 'medium' })],
    ].filter((row): row is [string, string] => !!row[1]);
    this.element.hidden = rows.length === 0;
    // Folded, too: a contract that ends soon is not overlooked.
    this.contract.textContent = contract.kind === 'later' ? '' : contractText(contract);
    this.contract.classList.toggle('is-urgent', isContractUrgent(contract));
    const next = JSON.stringify(rows);
    if (next === this.shown) return;
    this.shown = next;
    this.rows.replaceChildren(...rows.flatMap(([label, value]) => {
      const text = element('dd', '', value);
      text.dir = 'auto';
      return [element('dt', '', t(label)), text];
    }));
  }
}
