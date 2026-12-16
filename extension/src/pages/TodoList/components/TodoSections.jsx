import React, { useState } from 'react';
import { CheckSquare, ChevronDown, Loader } from 'lucide-react';

const Group = ({ id, title, count, hint, tone = 'default', children }) => (
  <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800" aria-labelledby={`td-${id}`}>
    <div className="px-5 pb-1 pt-4">
      <h2 id={`td-${id}`} className={`text-sm font-semibold ${tone === 'danger' ? 'text-[#B42318] dark:text-red-400' : 'text-gray-600 dark:text-gray-300'}`}>
        {title} <span className="font-normal text-gray-400">{count}</span>
      </h2>
      {hint && <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
    </div>
    <ul className="divide-y divide-gray-100 py-1 dark:divide-gray-700/70">{children}</ul>
  </section>
);

const TodoSections = ({ t, loading, todos, overdueTodos, upcomingTodos, completedTodos, renderTodoItem, onAdd }) => {
  const [doneOpen, setDoneOpen] = useState(false);

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader className="h-6 w-6 animate-spin text-wa-green" aria-label={t('loading')} />
      </div>
    );
  }

  if (todos.length === 0) {
    return (
      <section className="flex flex-col items-center rounded-2xl border border-gray-200 bg-white px-6 py-12 text-center dark:border-gray-700 dark:bg-gray-800">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F3F0FF] dark:bg-[#7C63F7]/20">
          <CheckSquare className="h-6 w-6 text-[#5B3BEA] dark:text-[#B9A8FF]" aria-hidden="true" />
        </span>
        <h2 className="mt-4 text-base font-semibold text-[#16132B] dark:text-gray-50">{t('tdEmptyTitle')}</h2>
        <p className="mt-1 max-w-md text-sm text-gray-500 dark:text-gray-400">{t('tdEmptyBody')}</p>
        <button type="button" onClick={onAdd} className="btn-primary mt-5 inline-flex h-10 items-center rounded-xl px-4 py-0 text-sm">
          {t('addTodo')}
        </button>
      </section>
    );
  }

  const row = (item) => <li key={item.id} className="px-5 py-3">{renderTodoItem(item)}</li>;

  return (
    <>
      {overdueTodos.length > 0 && (
        <Group id="overdue" title={t('tdOverdue')} count={overdueTodos.length} hint={t('tdOverdueHint')} tone="danger">
          {overdueTodos.map(row)}
        </Group>
      )}
      {upcomingTodos.length > 0 && (
        <Group id="upcoming" title={t('tdUpcoming')} count={upcomingTodos.length}>
          {upcomingTodos.map(row)}
        </Group>
      )}
      {overdueTodos.length === 0 && upcomingTodos.length === 0 && (
        <p className="rounded-2xl border border-dashed border-gray-200 px-5 py-6 text-center text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400">{t('tdAllDone')}</p>
      )}
      {completedTodos.length > 0 && (
        <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
          <button type="button" onClick={() => setDoneOpen((open) => !open)} aria-expanded={doneOpen} className="flex w-full items-center gap-3 px-5 py-4 text-left">
            <span className="min-w-0 flex-1 text-sm font-semibold text-gray-600 dark:text-gray-300">
              {t('tdDone')} <span className="font-normal text-gray-400">{completedTodos.length}</span>
            </span>
            <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${doneOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {doneOpen && <ul className="divide-y divide-gray-100 border-t border-gray-100 py-1 dark:divide-gray-700/70 dark:border-gray-700/70">{completedTodos.map(row)}</ul>}
        </section>
      )}
    </>
  );
};

export default TodoSections;
