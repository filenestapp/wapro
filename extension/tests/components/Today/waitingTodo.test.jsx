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
  todoService: { list: async () => { env.onList?.(); return [...env.todos]; }, create: (payload) => env.create(payload) },
}));
vi.mock('../../../src/utils/database', () => ({
  getCurrentDatabase: () => env.db,
}));
vi.mock('../../../src/services/accountDatabase', () => ({ isDatabaseOf: () => env.db === env.own }));
vi.mock('../../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t: (key) => key }) }));

import { WaitingTodoDialog } from '../../../src/pages/Today/WaitingTodoDialog';
import { readWaitingLinks, saveWaitingTodo, waitingTodo } from '../../../src/pages/Today/waitingTodo';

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
  env.onList = null;
  localStorage.clear();
  env.create = vi.fn(async (payload) => {
    const todo = { ...payload, id: 'new', createdAt: new Date(at + 1000) };
    env.todos.push(todo);
    return todo;
  });
});

describe('waitingTodo', () => {
  const links = { [chat.chatId]: { todo: 't1', at: chat.timestamp } };

  it('finds the open to-do added for the last message, whatever its creation time says', () => {
    for (const createdAt of [new Date(at - 120000), new Date(at + 1000), undefined]) {
      expect(waitingTodo([row({ createdAt })], chat, links)?.id).toBe('t1');
    }
  });

  it('ignores other, completed and deleted to-dos, and lets a newer message have its own', () => {
    expect(waitingTodo([row()], chat, {})).toBeUndefined();
    expect(waitingTodo([row({ completed: true })], chat, links)).toBeUndefined();
    expect(waitingTodo([], chat, links)).toBeUndefined();
    expect(waitingTodo([row()], { ...chat, timestamp: chat.timestamp + 1 }, links)).toBeUndefined();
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

  it('stops when the account or the database changes while the list is read', async () => {
    env.onList = () => { env.session = 's2'; };
    await expect(saveWaitingTodo(scope, chat, 'x', due)).rejects.toThrow('account');
    env.session = 's1';
    env.onList = () => { env.db = {}; };
    await expect(saveWaitingTodo(scope, chat, 'x', due)).rejects.toThrow('account');
    expect(env.create).not.toHaveBeenCalled();
  });

  it('keeps the marks of another account apart', async () => {
    await saveWaitingTodo(scope, chat, 'x', due);
    expect(readWaitingLinks(scope)[chat.chatId]).toEqual({ todo: 'new', at: chat.timestamp });
    expect(readWaitingLinks({ ...scope, key: 'other' })).toEqual({});
  });

  it('lets two panels add only one to-do', async () => {
    let queue = Promise.resolve();
    const request = vi.fn((name, work) => {
      const run = queue.then(work);
      queue = run.catch(() => {});
      return run;
    });
    vi.stubGlobal('navigator', { locks: { request } });
    try {
      const results = await Promise.allSettled([1, 2].map(() => saveWaitingTodo(scope, chat, 'x', due)));
      expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
      expect(results[1].reason.message).toBe('duplicate');
      expect(request.mock.calls[0][0]).toBe('waiting-todo:k:500@c.us');
      expect(env.create).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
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
