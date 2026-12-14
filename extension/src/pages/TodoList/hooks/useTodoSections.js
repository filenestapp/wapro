import { useMemo } from 'react';

export const useTodoSections = (todos) => {
  return useMemo(() => {
    const now = Date.now();

    const overdueTodos = todos
      .filter(todo => !todo.completed && todo.dueDate && new Date(todo.dueDate).getTime() < now)
      .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

    const upcomingTodos = todos
      .filter(todo => !todo.completed && (!todo.dueDate || new Date(todo.dueDate).getTime() >= now))
      .sort((a, b) => {
        const timeA = todoTime(a);
        const timeB = todoTime(b);
        return timeA - timeB;
      });

    const completedTodos = todos.filter(todo => todo.completed);
    const pendingCount = todos.filter(todo => !todo.completed).length;

    return {
      overdueTodos,
      upcomingTodos,
      completedTodos,
      pendingCount,
      overdueCount: overdueTodos.length
    };
  }, [todos]);
};

const todoTime = (todo) => {
  if (!todo.dueDate) {
    return Number.MAX_SAFE_INTEGER;
  }
  return new Date(todo.dueDate).getTime();
};

export default useTodoSections;
