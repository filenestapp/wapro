import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import TodoItem from '../../src/pages/TodoList/components/TodoItem';
import FlowRow from '../../src/pages/Workflows/components/FlowRow';
import { translations } from '../../src/i18n/translations';

vi.mock('../../src/services/whatsapp', () => ({ default: {}, whatsappService: {} }));
vi.mock('../../src/services/todoDevice', () => ({ runsHere: () => true }));
vi.mock('../../src/components/ContactSelector', () => ({ default: () => null }));

const t = (key, values = {}) => String(translations.zh[key] ?? key).replace(/\{(\w+)\}/g, (_match, name) => String(values[name]));
afterEach(cleanup);

const showTodo = (executionError) => render(<TodoItem
  t={t}
  item={{ id: '1', title: '待办', autoExecute: true, executed: true, executionError, executionConfig: { type: 'message' }, contactIds: [] }}
  contacts={[]}
  contactsById={new Map([['1@c.us', { contactInfo: { name: '小明' } }]])}
/>);

it('a to-do names the contact and is not called failed when the answer is missing', () => {
  showTodo('Failed to send message to 2 contact(s): 1@c.us: WhatsApp request timeout; 861_c.us: ERROR_NETWORK');
  expect(screen.getByText(/结果未确认/)).toHaveAttribute('title', '有 2 个联系人没有确认结果：小明、861。请先查看聊天，再决定是否重新发送');
  expect(screen.queryByText(/失败/)).not.toBeInTheDocument();
});

it('a to-do that failed says so', () => {
  showTodo('Failed to send message to 1 contact(s): 1@c.us: Contact not found');
  expect(screen.getByText(/失败/)).toHaveAttribute('title', '有 1 个联系人没有发送成功：小明 (未找到联系人)');
});

it.each([
  ['WhatsApp request timeout', '上次运行：没有及时收到结果，可能已经执行。请先检查，再决定是否重新运行'],
  ['Contact not found', '上次没有完成：未找到联系人'],
])('a flow shows its last run: %s', (lastError, expected) => {
  render(<FlowRow t={t} workflow={{ id: 'f', name: '流程' }} sentence={{ when: '', then: '', lastError }} />);
  expect(screen.getByText(expected)).toBeInTheDocument();
});
