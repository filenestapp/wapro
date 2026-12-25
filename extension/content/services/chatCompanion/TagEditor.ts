import type { CompanionTag } from '../../../src/types/chatCompanion';
import { t } from '../i18nService';

const MAX_OPTIONS = 50;
const MAX_TAG_LENGTH = 50;
const HEX = /^#[0-9a-f]{6}$/i;

interface Option extends CompanionTag {
  isNew?: boolean;
}

export interface TagEditorHost {
  add(names: string[]): void;
  remove(name: string): void;
}

const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

function dot(color: string | undefined): HTMLElement[] {
  if (!HEX.test(color || '')) return [];
  const mark = document.createElement('span');
  mark.className = 'wa-pro-companion-dot';
  mark.style.backgroundColor = color as string;
  mark.setAttribute('aria-hidden', 'true');
  return [mark];
}

/** The customer's tags, and a box that suggests the tags in use while the person types. */
export class TagEditor {
  readonly element = document.createElement('div');
  private list = document.createElement('div');
  private addButton = document.createElement('button');
  private picker = document.createElement('div');
  private input = document.createElement('input');
  private options = document.createElement('div');
  private tags: CompanionTag[] = [];
  private known: CompanionTag[] = [];
  private shown: Option[] = [];
  private active = -1;

  constructor(private host: TagEditorHost, private editable: boolean) {
    this.list.className = 'wa-pro-companion-tags';
    this.element.append(this.list, this.picker);

    this.addButton.type = 'button';
    this.addButton.className = 'wa-pro-companion-add';
    this.addButton.textContent = t('stripAddTag');
    this.addButton.setAttribute('aria-expanded', 'false');
    this.addButton.addEventListener('click', () => (this.picker.hidden ? this.openPicker() : this.closePicker(true)));

    this.picker.className = 'wa-pro-companion-picker';
    this.picker.hidden = true;
    this.options.className = 'wa-pro-companion-options';
    this.options.id = 'wa-pro-companion-tag-options';
    this.options.setAttribute('role', 'listbox');
    this.options.setAttribute('aria-label', t('companionTagInput'));
    this.input.type = 'text';
    this.input.maxLength = MAX_TAG_LENGTH;
    this.input.autocomplete = 'off';
    this.input.placeholder = t('companionTagInput');
    this.input.setAttribute('aria-label', t('companionTagInput'));
    this.input.setAttribute('role', 'combobox');
    this.input.setAttribute('aria-autocomplete', 'list');
    this.input.setAttribute('aria-controls', this.options.id);
    this.input.setAttribute('aria-expanded', 'true');
    this.input.addEventListener('input', () => this.suggest());
    this.input.addEventListener('keydown', event => this.onKey(event));
    this.picker.append(this.input, this.options);
    this.picker.addEventListener('focusout', event => {
      const next = event.relatedTarget as Node | null;
      if (!next || !(this.picker.contains(next) || next === this.addButton)) this.closePicker(false);
    });
  }

  update(tags: CompanionTag[], known: CompanionTag[]): void {
    this.tags = tags;
    this.known = known;
    const focused = this.list.contains(document.activeElement) ? document.activeElement : null;
    const untagged = (focused as HTMLElement | null)?.dataset?.tag;
    const chips = tags.map(tag => this.chip(tag));
    this.list.replaceChildren(...chips, ...(this.editable ? [this.addButton] : []));
    // The list was built again. The focus stays where it was, or goes on to the button after the last tag.
    if (focused === this.addButton) this.addButton.focus();
    else if (untagged !== undefined) {
      const button = [...this.list.querySelectorAll<HTMLElement>('[data-tag]')].find(item => item.dataset.tag === untagged);
      (button || this.addButton).focus();
    }
    if (!this.picker.hidden) this.suggest(this.active);
  }

  private chip(tag: CompanionTag): HTMLElement {
    const chip = document.createElement('span');
    chip.className = 'wa-pro-companion-tag';
    const name = document.createElement('span');
    name.textContent = tag.name;
    chip.append(...dot(tag.color), name);
    if (this.editable) {
      chip.classList.add('is-editable');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'wa-pro-companion-untag';
      remove.textContent = '×';
      remove.dataset.tag = tag.name;
      const label = t('companionRemoveTag').replace('{0}', () => tag.name);
      remove.setAttribute('aria-label', label);
      remove.title = label;
      remove.addEventListener('click', () => this.host.remove(tag.name));
      chip.append(remove);
    }
    return chip;
  }

  private openPicker(): void {
    this.picker.hidden = false;
    this.addButton.setAttribute('aria-expanded', 'true');
    this.input.value = '';
    this.suggest();
    this.input.focus();
  }

  private closePicker(returnFocus: boolean): void {
    if (this.picker.hidden) return;
    this.picker.hidden = true;
    this.addButton.setAttribute('aria-expanded', 'false');
    if (returnFocus) this.addButton.focus();
  }

  private suggest(active = -1): void {
    const typed = this.input.value.trim();
    const has = (tag: string) => this.tags.some(({ name }) => same(name, tag));
    this.shown = this.known
      .filter(({ name }) => !has(name) && name.toLocaleLowerCase().includes(typed.toLocaleLowerCase()))
      .slice(0, MAX_OPTIONS);
    if (typed && !/[,，]/.test(typed) && !has(typed) && !this.known.some(({ name }) => same(name, typed))) {
      this.shown.push({ name: typed, isNew: true });
    }
    this.options.replaceChildren(...this.shown.map((option, index) => {
      const row = document.createElement('div');
      row.className = 'wa-pro-companion-option';
      row.id = `wa-pro-companion-tag-${index}`;
      row.setAttribute('role', 'option');
      const text = document.createElement('span');
      text.textContent = option.isNew ? t('companionCreateTag').replace('{0}', () => option.name) : option.name;
      row.append(...dot(option.color), text);
      // The box keeps the focus.
      row.addEventListener('mousedown', event => event.preventDefault());
      row.addEventListener('click', () => this.pick([option.name]));
      return row;
    }));
    this.setActive(Math.min(active, this.shown.length - 1));
  }

  private setActive(index: number): void {
    this.active = index;
    [...this.options.children].forEach((row, i) => row.setAttribute('aria-selected', String(i === index)));
    if (index < 0) this.input.removeAttribute('aria-activedescendant');
    else {
      this.input.setAttribute('aria-activedescendant', `wa-pro-companion-tag-${index}`);
      this.options.children[index].scrollIntoView?.({ block: 'nearest' });
    }
  }

  private onKey(event: KeyboardEvent): void {
    // Enter also confirms a word of a Chinese or Japanese keyboard.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const count = this.shown.length;
      if (!count) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.setActive(this.active < 0 ? (step > 0 ? 0 : count - 1) : (this.active + step + count) % count);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.pick(this.active >= 0 ? [this.shown[this.active].name] : this.input.value.split(/[,，]/));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.closePicker(true);
    }
  }

  private pick(typed: string[]): void {
    const names: string[] = [];
    for (const name of typed.map(value => value.trim()).filter(Boolean)) {
      // The spelling that is in use already.
      const known = this.known.find(tag => same(tag.name, name))?.name ?? name;
      if (![...names, ...this.tags.map(tag => tag.name)].some(tag => same(tag, known))) names.push(known);
    }
    this.input.value = '';
    if (names.length) this.host.add(names);
    this.suggest();
  }
}
