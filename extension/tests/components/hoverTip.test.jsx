import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { attachHoverTips } from '../../src/components/ui/hoverTip';

let root;
let detach;
const tip = () => document.querySelector('[role=tooltip]');
const fire = (el, type, init = {}) => {
  const event = new Event(type, { bubbles: true });
  el.dispatchEvent(Object.assign(event, init));
};

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="root"><button data-wa-pro-tip="First"><span>1</span></button><button data-wa-pro-tip="<b>Second</b>">2</button><p>plain</p></div>';
  root = document.getElementById('root');
  detach = attachHoverTips(root);
});
afterEach(() => {
  detach();
  vi.useRealTimers();
});

it('shows one tip for the hovered entry as plain text and follows the pointer', () => {
  const [first, second] = root.querySelectorAll('button');
  fire(first.firstChild, 'pointerover');
  expect(tip()).toBeNull();
  vi.advanceTimersByTime(200);
  expect(tip().lastChild.textContent).toBe('First');
  fire(second, 'pointerover');
  vi.advanceTimersByTime(200);
  expect(document.querySelectorAll('[role=tooltip]')).toHaveLength(1);
  expect(tip().lastChild.textContent).toBe('<b>Second</b>');
  fire(root.querySelector('p'), 'pointerover');
  expect(tip()).toBeNull();
});

it('shows for keyboard focus only, and hides on blur and Escape', () => {
  const first = root.querySelector('button');
  let keyboard = true;
  const matches = first.matches.bind(first);
  first.matches = selector => (selector === ':focus-visible' ? keyboard : matches(selector));
  first.focus();
  vi.advanceTimersByTime(200);
  expect(tip().lastChild.textContent).toBe('First');
  first.blur();
  expect(tip()).toBeNull();
  first.focus();
  vi.advanceTimersByTime(200);
  fire(document, 'keydown', { key: 'Escape' });
  expect(tip()).toBeNull();
  first.blur();
  keyboard = false;
  first.focus();
  vi.advanceTimersByTime(200);
  expect(tip()).toBeNull();
});

it('stays away while the language list of the entry is open', () => {
  root.insertAdjacentHTML('beforeend', '<div data-wa-pro-tip="Language"><button aria-haspopup="listbox" aria-expanded="true">EN</button></div>');
  const language = root.querySelector('[aria-haspopup]');
  fire(language, 'pointerover');
  vi.advanceTimersByTime(200);
  expect(tip()).toBeNull();
  language.setAttribute('aria-expanded', 'false');
  fire(language, 'pointerover');
  vi.advanceTimersByTime(200);
  expect(tip()).not.toBeNull();
});

it('hides on click, Escape and detach, and ignores touch', () => {
  const first = root.querySelector('button');
  const open = () => {
    fire(root.querySelector('p'), 'pointerover');
    fire(first, 'pointerover');
    vi.advanceTimersByTime(200);
    expect(tip()).not.toBeNull();
  };
  open();
  first.click();
  expect(tip()).toBeNull();
  open();
  fire(document, 'keydown', { key: 'Escape' });
  expect(tip()).toBeNull();
  fire(root.querySelector('p'), 'pointerover');
  fire(first, 'pointerover', { pointerType: 'touch' });
  vi.advanceTimersByTime(200);
  expect(tip()).toBeNull();
  open();
  detach();
  expect(tip()).toBeNull();
});
