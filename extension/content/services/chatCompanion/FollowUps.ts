import type { CompanionFollowUp, FollowUpChange } from '../../../src/types/chatCompanion';
import { contentI18n, t } from '../i18nService';
import { button, element } from './dom';
import { describeTime, timeChoices, toLocalInput } from './followUpTime';

const MAX_TITLE = 200;
const UNDO_MS = 8000;

/** What somebody has started to write. It stays with its customer when the chat changes. */
export interface FollowUpDraft {
  id: string;
  isNew?: boolean;
  title: string;
  /** The title was changed here. Otherwise it is not sent: another device can have changed it. */
  newTitle?: boolean;
  time: string;
  /** The time that is stored. */
  storedTime?: string;
  /** Another time was sent, and nobody knows whether it is stored. */
  timeSent?: boolean;
  /** What was sent last. */
  sent?: { title: string; time: string; change: FollowUpChange };
}

/** By customer. The last one is in the form, the others come back after it. */
type Drafts = Map<string, FollowUpDraft[]>;

function drop(drafts: Drafts, contactId: string, draft: FollowUpDraft): void {
  const rest = (drafts.get(contactId) || []).filter(other => other !== draft);
  if (rest.length) drafts.set(contactId, rest);
  else drafts.delete(contactId);
}

/** This change is saved. What was typed since stays in the form. */
export function settleDraft(drafts: Drafts, contactId: string, change: FollowUpChange): void {
  const draft = drafts.get(contactId)?.find(other => other.id === change.id);
  // Something newer was sent. Its own answer counts.
  if (draft?.sent?.change !== change) return;
  const { title, time } = draft.sent;
  if (draft.title === title && draft.time === time) drop(drafts, contactId, draft);
  else {
    draft.storedTime = time;
    draft.timeSent = false;
  }
}

export interface FollowUpsHost {
  mayCreate: boolean;
  mayUpdate: boolean;
  /** The name for a reminder without a text. */
  customer(): string;
  save(change: FollowUpChange): Promise<void>;
  /** Opens the to-do in the panel, for what cannot be changed here. */
  openList(): void;
  drafts: Drafts;
}

export const dueText = (due: number, now = new Date()): string => {
  const time = describeTime(new Date(due), now, contentI18n.getCurrentLanguage(), { today: t('companionTodayWord'), tomorrow: t('companionTomorrowWord') });
  return due < +now ? t('companionOverdue').replace('{0}', () => time) : time;
};

/** The open to-dos with this customer. */
export class FollowUps {
  readonly element = element('section', 'wa-pro-companion-section');
  private addButton: HTMLButtonElement | null = null;
  private list = element('div', 'wa-pro-companion-follow-ups');
  private undo = element('div', 'wa-pro-companion-undo');
  private form: HTMLFormElement | null = null;
  private formDraft: FollowUpDraft | null = null;
  private fitForm = () => {};
  private items: CompanionFollowUp[] = [];
  private undoTimer?: ReturnType<typeof setTimeout>;
  private shownTimes = '';

  constructor(private contactId: string, private host: FollowUpsHost) {
    const head = element('div', 'wa-pro-companion-section-head');
    const title = element('h3', '', t('companionFollowUps'));
    title.id = 'wa-pro-companion-follow-ups';
    this.element.setAttribute('aria-labelledby', title.id);
    head.append(title);
    if (host.mayCreate) {
      this.addButton = button('wa-pro-companion-link', t('companionAddFollowUp'), () => this.openForm(this.newDraft()));
      head.append(this.addButton);
    }
    this.undo.setAttribute('role', 'status');
    this.element.append(head, this.list, this.undo);
    this.openNext(false);
  }

  update(items: CompanionFollowUp[]): void {
    for (const draft of [...this.drafts]) {
      const item = items.find(({ id }) => id === draft.id);
      const change = draft.sent?.change;
      // The answer to a save can be late or missing.
      if (draft.isNew && change && item?.title === change.title && item?.due === change.due) settleDraft(this.host.drafts, this.contactId, change);
      // It was completed or deleted.
      else if (!draft.isNew && !item) drop(this.host.drafts, this.contactId, draft);
    }
    this.checkForm();
    if (this.formDraft && !this.formDraft.isNew && !items.some(({ id }) => id === this.formDraft!.id)) this.closeForm();
    const title = this.form?.querySelector('textarea');
    if (title) title.placeholder = this.defaultTitle();
    this.fitForm();
    this.show(items);
  }

  private show(items: CompanionFollowUp[]): void {
    this.items = items;
    this.shownTimes = this.times();
    const focused = this.list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.focus : undefined;
    this.list.replaceChildren(...items.map(item => this.row(item)));
    if (!items.length) this.list.append(element('p', 'wa-pro-companion-mute', t('companionNoFollowUps')));
    if (focused) {
      const again = [...this.list.querySelectorAll<HTMLElement>('[data-focus]')].find(node => node.dataset.focus === focused);
      (again || this.addButton)?.focus();
    }
  }

  /** Time goes on: a reminder gets due while the chat stays open. */
  tick(): void {
    if (this.times() !== this.shownTimes) this.show(this.items);
  }

  private times(): string {
    return this.items.map(({ due }) => (due ? dueText(due) : '')).join('|');
  }

  private row(item: CompanionFollowUp): HTMLElement {
    const row = element('div', 'wa-pro-companion-follow-up');
    const done = element('input', '');
    done.type = 'checkbox';
    done.disabled = !this.host.mayUpdate;
    done.dataset.focus = `done ${item.id}`;
    done.setAttribute('aria-label', t('companionComplete').replace('{0}', () => item.title));
    done.addEventListener('change', () => void this.complete(item));

    const text = element('div', 'wa-pro-companion-follow-up-text');
    text.append(element('span', '', item.title));
    const storedTime = item.due ? toLocalInput(new Date(item.due)) : '';
    const when = item.due ? dueText(item.due) : t('companionNoTime');
    let time: HTMLElement;
    if (this.host.mayUpdate) {
      // A to-do that sends something by itself is only changed where one sees what it sends.
      time = button('wa-pro-companion-time', when, () => (item.automatic ? this.host.openList() : this.openForm(
        this.drafts.find(({ id }) => id === item.id) ?? { id: item.id, title: item.title, time: storedTime, storedTime },
      )));
      time.dataset.focus = `time ${item.id}`;
      time.setAttribute('aria-label', `${when}, ${t('companionChangeTime')}`);
      time.title = t('companionChangeTime');
    } else {
      time = element('span', 'wa-pro-companion-time', when);
    }
    time.classList.toggle('is-late', !!item.due && item.due < Date.now());
    text.append(time);
    if (item.automatic) text.append(element('span', 'wa-pro-companion-mute', t('companionAutomatic')));
    row.append(done, text);
    return row;
  }

  private async complete(item: CompanionFollowUp): Promise<void> {
    this.show(this.items.filter(other => other.id !== item.id));
    clearTimeout(this.undoTimer);
    this.undo.replaceChildren();
    try {
      await this.host.save({ id: item.id, completed: true });
    } catch {
      return;
    }
    // An automatic one could start at once if it was opened again.
    if (item.automatic) return;
    this.undo.replaceChildren(
      element('span', '', t('companionCompleted').replace('{0}', () => item.title)),
      button('', t('companionUndo'), () => {
        this.undo.replaceChildren();
        void this.host.save({ id: item.id, completed: false }).catch(() => undefined);
      }),
    );
    this.undoTimer = setTimeout(() => this.undo.replaceChildren(), UNDO_MS);
  }

  private get drafts(): FollowUpDraft[] {
    return this.host.drafts.get(this.contactId) || [];
  }

  private newDraft(): FollowUpDraft {
    const tomorrow = timeChoices(new Date()).find(({ key }) => key === 'companionTomorrow')!;
    return { id: `todo_${crypto.randomUUID()}`, isNew: true, title: '', time: toLocalInput(tomorrow.due) };
  }

  private defaultTitle(): string {
    const name = this.host.customer();
    return name ? t('companionFollowUpTitle').replace('{0}', () => name) : t('companionFollowUps');
  }

  /** Closes the form of a reminder that is saved or gone. */
  checkForm(): void {
    if (this.formDraft?.sent && !this.drafts.includes(this.formDraft)) this.closeForm();
  }

  /** What was started before, as far as it may still be saved. */
  private openNext(focus: boolean): void {
    const next = this.drafts.filter(({ isNew }) => (isNew ? this.host.mayCreate : this.host.mayUpdate)).at(-1);
    if (next) this.openForm(next, focus);
  }

  private openForm(draft: FollowUpDraft, focus = true): void {
    this.removeForm();
    const keep = () => {
      drop(this.host.drafts, this.contactId, draft);
      this.host.drafts.set(this.contactId, [...this.drafts, draft]);
    };
    if (this.drafts.includes(draft)) keep();

    const form = element('form', 'wa-pro-companion-form');
    form.noValidate = true;
    // A to-do can have more than one line.
    const title = element('textarea', '');
    title.rows = 1;
    // One from the to-do page can be longer.
    title.maxLength = Math.max(MAX_TITLE, draft.title.length);
    title.value = draft.title;
    title.placeholder = this.defaultTitle();
    title.setAttribute('aria-label', t('companionFollowUpWhat'));
    const fit = () => {
      title.style.height = 'auto';
      if (title.scrollHeight) title.style.height = `${title.scrollHeight + 2}px`;
    };
    const time = element('input', '');
    time.type = 'datetime-local';
    time.value = draft.time;
    time.setAttribute('aria-label', t('companionFollowUpWhen'));
    const error = element('p', 'wa-pro-companion-error');
    error.id = 'wa-pro-companion-time-error';
    error.setAttribute('role', 'alert');

    const choices = element('div', 'wa-pro-companion-choices');
    const mark = () => choices.querySelectorAll<HTMLElement>('button').forEach(choice =>
      choice.setAttribute('aria-pressed', String(choice.dataset.time === time.value)));
    const timeChanged = () => {
      draft.time = time.value;
      keep();
      error.textContent = '';
      time.removeAttribute('aria-invalid');
      mark();
    };
    choices.append(...timeChoices(new Date()).map(({ key, due }) => {
      const choice = button('wa-pro-companion-choice', t(key), () => {
        time.value = choice.dataset.time!;
        timeChanged();
      });
      choice.dataset.time = toLocalInput(due);
      return choice;
    }));
    mark();
    title.addEventListener('input', () => {
      draft.title = title.value;
      draft.newTitle = true;
      keep();
      fit();
    });
    title.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      // The key that opened the form can still be down.
      if (!event.repeat) form.requestSubmit();
    });
    time.addEventListener('input', timeChanged);

    const save = element('button', 'wa-pro-companion-primary', t('companionSave'));
    save.type = 'submit';
    const cancel = () => {
      drop(this.host.drafts, this.contactId, draft);
      this.closeForm();
    };
    const actions = element('div', 'wa-pro-companion-actions');
    actions.append(save, button('wa-pro-companion-link', t('cancel'), cancel));
    form.append(title, choices, time, error, actions);
    form.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (save.disabled) return;
      const due = time.value ? +new Date(time.value) : NaN;
      // Somebody can correct the text of a reminder that is late already.
      const sameTime = !draft.isNew && time.value === draft.storedTime;
      if (sameTime && !draft.timeSent && !draft.newTitle) {
        cancel();
        return;
      }
      // Without a time only if it had none and none was sent: a time that is sent cannot be taken back.
      if (sameTime ? draft.timeSent && Number.isNaN(due) : !(due > Date.now())) {
        error.textContent = t('companionTimePassed');
        time.setAttribute('aria-invalid', 'true');
        time.setAttribute('aria-describedby', error.id);
        time.focus();
        return;
      }
      save.disabled = true;
      const text = title.value.trim() || title.placeholder;
      const change: FollowUpChange = {
        id: draft.id,
        ...(draft.isNew && { isNew: true }),
        ...((draft.isNew || draft.newTitle) && { title: text }),
        ...((!sameTime || draft.timeSent) && { due }),
      };
      draft.sent = { title: draft.title, time: draft.time, change };
      draft.timeSent = change.due !== undefined;
      keep();
      const again = () => { save.disabled = false; };
      void this.host.save(change).then(again, again);
    });
    this.form = form;
    this.formDraft = draft;
    this.fitForm = fit;
    this.list.before(form);
    fit();
    if (this.addButton) this.addButton.hidden = true;
    if (!focus) return;
    title.focus({ preventScroll: true });
    // With the button to save, below a long note too.
    form.scrollIntoView?.({ block: 'nearest' });
  }

  private removeForm(): void {
    this.form?.remove();
    this.form = null;
    this.formDraft = null;
    this.fitForm = () => {};
    if (this.addButton) this.addButton.hidden = false;
  }

  /** Goes on with what was started before, if there is something. */
  private closeForm(): void {
    const hadFocus = !!this.form?.contains(document.activeElement);
    this.removeForm();
    this.openNext(hadFocus);
    if (hadFocus && !this.form) this.addButton?.focus();
  }
}
