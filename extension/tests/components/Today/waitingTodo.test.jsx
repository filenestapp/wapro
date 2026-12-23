import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ session: 's1', db: {}, allowed: true, todos: [], create: null }));
vi.mock('../../../src/services/smartFollowUp', () => ({
  account: () => ({ owner: '100@c.us', key: 'k', session: env.session }),
}));
vi.mock('../../../src/services/authService', () => ({
  authService: { getState: () => ({ lastPermissions: { operations: { 'todolist:create': env.allowed } } }) },
}));
vi.mock('../../../src/services/todoService', () => ({
  todoService: { list: async () => [...env.todos], create: (payload) => env.create(payload) },
}));
vi.mock('../../../src/utils/database', () => ({
  getCurrentDatabase: () => env.db, getDatabaseForUser: () => env.own,
}));
vi.mock('../../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock('../../../content/utils/smartFollowUp', () => ({}));

import { WaitingTodoDialog } from '../../../src/pages/Today/WaitingTodoDialog';
import { saveWaitingTodo, waitingTodo } from '../../../src/pages/Today/waitingTodo';

const at = Date.UTC(2026, 11, 18, 2);
const chat = { chatId: '500@c.us', name: 'Test Customer', timestamp: at / 1000 };
const scope = { owner: '100@c.us', key: 'k', session: 's1' };
const due = new Date(at + 7200000);
const row = (patch = {}) => ({ id: 't1', contactIds: [chat.chatId], completed: false, createdAt: new Date(at + 1000), ...patch });

beforeEach(() => {
  env.session = 's1';
  env.db = env.own = {};
  env.allowed = true;
  env.todos = [];
  env.create = vi.fn(async (payload) => {
    const todo = { ...payload, id: 'new', createdAt: new Date(at + 1000) };
    env.todos.push(todo);
    return todo;
  });
});

describe('waitingTodo', () => {
  it('finds only an open to-do for this chat, added after the last message', () => {
    expect(waitingTodo([row()], chat)?.id).toBe('t1');
    for (const patch of [
      { completed: true }, { contactIds: ['501@c.us'] }, { contactIds: [chat.chatId, '501@c.us'] },
      { contactIds: undefined }, { createdAt: new Date(at - 1000) },
    ]) expect(waitingTodo([row(patch)], chat)).toBeUndefined();
  });
});

describe('saveWaitingTodo', () => {
  it('saves one normal to-do linked to the chat, with automatic execution off', async () => {
    await saveWaitingTodo(scope, chat, '  Call back  ', due);
    expect(env.create).toHaveBeenCalledExactlyOnceWith({
      title: 'Call back', dueDate: due, contactIds: [chat.chatId], completed: false, autoExecute: false,
    });
    await expect(saveWaitingTodo(scope, chat, 'Call back', due)).rejects.toThrow('duplicate');
    expect(env.create).toHaveBeenCalledTimes(1);
  });

  it('refuses without the permission, after an account change or with another database', async () => {
    env.allowed = false;
    await expect(saveWaitingTodo(scope, chat, 'x', due)).rejects.toThrow('denied');
    env.allowed = true;
    env.session = 's2';
    await expect(saveWaitingTodo(scope, chat, 'x', due)).rejects.toThrow('account');
    env.session = 's1';
    env.own = {};
    await expect(saveWaitingTodo(scope, chat, 'x', due)).rejects.toThrow('account');
    expect(env.create).not.toHaveBeenCalled();
  });

  it('reports a save that returns nothing', async () => {
    env.create = async () => null;
    await expect(saveWaitingTodo(scope, chat, 'x', due)).rejects.toThrow('saveFailed');
  });
});

describe('WaitingTodoDialog', () => {
  let root;
  let host;
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const find = (selector) => host.querySelector(selector);
  const submit = () => find('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close ??= function close() { this.open = false; };
    onClose.mockClear();
    onSaved.mockClear();
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => root.render(
      <WaitingTodoDialog chat={chat} preview="Is it in stock?" scope={scope} onClose={onClose} onSaved={onSaved} />,
    ));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('saves the edited text once on a double submit', async () => {
    const input = find('input:not([type])');
    expect(input.value).toBe('Test Customer · Is it in stock?');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Check stock');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(env.create).not.toHaveBeenCalled();
    await act(async () => { submit(); submit(); });
    expect(env.create).toHaveBeenCalledTimes(1);
    expect(env.create.mock.calls[0][0].title).toBe('Check stock');
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('closes without saving', async () => {
    await act(async () => find('[aria-label=sf_close]').click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(env.create).not.toHaveBeenCalled();
  });

  it('keeps the text after a failure and allows another try', async () => {
    const create = env.create;
    env.create = vi.fn(async () => { throw new Error('disk'); });
    await act(async () => submit());
    expect(find('[role=alert]').textContent).toBe('sf_saveFailed');
    expect(find('input:not([type])').value).toBe('Test Customer · Is it in stock?');
    expect(onSaved).not.toHaveBeenCalled();
    env.create = create;
    await act(async () => submit());
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});
