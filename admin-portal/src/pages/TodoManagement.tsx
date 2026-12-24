import React from 'react';
import apiService from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useFormat, useT } from '../i18n/useT';
import RecordList, { type SyncedRecord } from '../components/portal/RecordList';
import StatusBadge from '../components/portal/StatusBadge';
import { useRecordList } from '../components/portal/useRecordList';

interface Todo extends SyncedRecord {
  id: number;
  todoId: string;
  title: string;
  completed: boolean;
  contactIds: string[] | null;
  dueDate: string | null;
}

const nameOf = (record: Todo) => record.title || record.todoId;

const TodoManagement: React.FC<{ filterUserId?: string | null }> = ({ filterUserId }) => {
  const t = useT();
  const format = useFormat();
  const { hasPermission } = useAuth();
  const list = useRecordList<Todo>(
    ({ page, pageSize, search, tenantId }) => apiService.getTodos(page, pageSize, search, tenantId, filterUserId || undefined),
    filterUserId || '',
  );

  return (
    <RecordList
      list={list}
      rowKey="id"
      title={t('nav.user-todos')}
      description={t('todos.help')}
      searchLabel={t('todos.search')}
      nameOf={nameOf}
      nameTitle={t('todos.todo')}
      status={(record) => (
        <StatusBadge label={t(record.completed ? 'todos.done' : 'todos.open')} tone={record.completed ? 'success' : 'warning'} />
      )}
      columns={[
        { title: t('todos.dueDate'), key: 'dueDate', render: (_, record) => format.dateTime(record.dueDate) },
        { title: t('nav.user-contacts'), key: 'contacts', align: 'right', render: (_, record) => format.number(record.contactIds?.length) },
        { title: t('common.createdAt'), key: 'createdAt', render: (_, record) => format.date(record.createdAt) },
      ]}
      card={(record) => record.dueDate && (
        <span className="portal-record__meta">{t('todos.dueDate')} {format.dateTime(record.dueDate)}</span>
      )}
      details={(record) => [
        { key: 'title', label: t('todos.todo'), children: <span className="portal-pre">{nameOf(record)}</span> },
        { key: 'due', label: t('todos.dueDate'), children: format.dateTime(record.dueDate) },
        {
          key: 'contacts',
          label: t('nav.user-contacts'),
          children: <span className="portal-code portal-pre portal-details__list">{record.contactIds?.join('\n') || '-'}</span>,
        },
        { key: 'todoId', label: t('todos.id'), children: <span className="portal-code">{record.todoId}</span> },
      ]}
      onDelete={hasPermission('todos:delete') ? (record) => apiService.deleteTodo(String(record.id)) : undefined}
    />
  );
};

export default TodoManagement;
