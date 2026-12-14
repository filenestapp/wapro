import { useCallback, useEffect, useMemo, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { statsService } from '../../../services/statsService';
import { contactService } from '../../../services/contactService';
import { todoService } from '../../../services/todoService';
import { isBirthdayToday, isBirthdayThisWeek, isBirthdayThisMonth } from '../../../utils/functions';

export const useDashboardData = () => {
  const [stats, setStats] = useState({
    contacts: 0,
    messages: 0,
    campaigns: 0,
    activeCampaigns: 0,
    completedCampaigns: 0
  });
  const [birthdayStats, setBirthdayStats] = useState({ today: 0, thisWeek: 0, thisMonth: 0 });
  const [todos, setTodos] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadDashboardData = useCallback(async () => {
    try {
      const [statsData, contacts, todosData] = await Promise.all([
        statsService.getStats(),
        contactService.list(),
        todoService.list()
      ]);

      setStats(statsData);
      setTodos(todosData);

      const birthdayToday = contacts.filter(c => isBirthdayToday(c.customData?.birthday)).length;
      const birthdayThisWeek = contacts.filter(c => isBirthdayThisWeek(c.customData?.birthday)).length;
      const birthdayThisMonth = contacts.filter(c => isBirthdayThisMonth(c.customData?.birthday)).length;

      setBirthdayStats({ today: birthdayToday, thisWeek: birthdayThisWeek, thisMonth: birthdayThisMonth });
    } catch (error) {
      debugLogger.error('Failed to load dashboard data:', error.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboardData();
    const interval = setInterval(loadDashboardData, 30000);
    return () => clearInterval(interval);
  }, [loadDashboardData]);

  const handleToggleTodo = useCallback(async (id, currentCompleted) => {
    try {
      await todoService.update(id, { completed: !currentCompleted });
      const updatedTodos = await todoService.list();
      setTodos(updatedTodos);
    } catch (error) {
      debugLogger.error('Failed to toggle todo:', error);
    }
  }, []);

  const recentTodos = useMemo(() => {
    const now = new Date();
    const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    return todos
      .filter(todo => {
        if (!todo.createdAt) return false;
        const createdDate = new Date(todo.createdAt);
        return createdDate >= oneWeekAgo && !todo.completed;
      })
      .sort((a, b) => {
        const nowTime = now.getTime();
        const aDue = a.dueDate ? new Date(a.dueDate).getTime() : null;
        const bDue = b.dueDate ? new Date(b.dueDate).getTime() : null;
        const aHasDue = aDue && aDue < nowTime;
        const bHasDue = bDue && bDue < nowTime;

        if (aHasDue && !bHasDue) return -1;
        if (!aHasDue && bHasDue) return 1;

        const aTime = aDue || new Date(a.createdAt).getTime();
        const bTime = bDue || new Date(b.createdAt).getTime();
        return aTime - bTime;
      });
  }, [todos]);

  const getTodosForDate = useCallback((date) => {
    const targetDate = new Date(date);
    targetDate.setHours(0, 0, 0, 0);
    const nextDay = new Date(targetDate);
    nextDay.setDate(nextDay.getDate() + 1);

    return todos.filter(todo => {
      if (!todo.dueDate) return false;
      const todoDate = new Date(todo.dueDate);
      return todoDate >= targetDate && todoDate < nextDay && !todo.completed;
    });
  }, [todos]);

  return {
    stats,
    birthdayStats,
    recentTodos,
    getTodosForDate,
    handleToggleTodo,
    loading,
  };
};

export default useDashboardData;
