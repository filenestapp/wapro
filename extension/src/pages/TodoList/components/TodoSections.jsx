import React from 'react';

const TodoSections = ({
  t,
  loading,
  todos,
  overdueTodos,
  upcomingTodos,
  completedTodos,
  pendingCount,
  overdueCount,
  renderTodoItem,
}) => (
  <div className="card">
    {loading ? (
      <div className="text-sm text-gray-500 dark:text-gray-400">{t('loading')}</div>
    ) : todos.length === 0 ? (
      <div className="text-sm text-gray-500 dark:text-gray-400">{t('noTodos')}</div>
    ) : (
      <>
        <div className="flex items-center gap-3 text-xs text-gray-600 dark:text-gray-300 mb-2">
          <span className="px-2 py-1 rounded bg-gray-100 dark:bg-gray-700">{t('pending') || 'Pending'}: {pendingCount}</span>
          <span className="px-2 py-1 rounded bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300">{t('overdue') || 'Overdue'}: {overdueCount}</span>
        </div>

        <ul className="space-y-2">
          {overdueTodos.map(item => (
            <li key={item.id} className="p-3 rounded-md bg-white dark:bg-gray-800 border border-red-300 dark:border-red-700">
              <div className="mb-1 text-xs text-red-600 dark:text-red-400">{t('overdue') || 'Overdue'}</div>
              {renderTodoItem(item)}
            </li>
          ))}

          {upcomingTodos.map(item => (
            <li key={item.id} className="p-3 rounded-md bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
              {renderTodoItem(item)}
            </li>
          ))}

          {completedTodos.map(item => (
            <li key={item.id} className="p-3 rounded-md bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 opacity-70">
              {renderTodoItem(item)}
            </li>
          ))}
        </ul>
      </>
    )}
  </div>
);

export default TodoSections;
