import { expect, it } from 'vitest';
import { flowListItem } from '../../src/utils/flowListItem';

it('gives the page only what it lists', () => {
  const action = { actionId: 'act-1', contextCount: 5, nextWorkflowId: 'next', customMessage: 'Hi' };
  const item: any = { id: '1', name: 'A', icon: 'i', label: 'frontend', checked: 1, isDefault: false, priority: 2, description: 'd', userId: 7 };
  const listed = { id: '1', name: 'A', icon: 'i', label: 'frontend', checked: 1, isDefault: false, priority: 2 };
  expect(flowListItem({ ...item, action } as any)).toEqual({ ...listed, action: { contextCount: 5, nextWorkflowId: 'next' } });
  expect(flowListItem({ ...item, action: JSON.stringify(action) }).action).toBe('{"contextCount":5,"nextWorkflowId":"next"}');
  expect(flowListItem({ ...item, action: 'reply' }).action).toBe('');
});
