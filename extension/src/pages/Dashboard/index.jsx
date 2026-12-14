import React, { useState } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import DashboardHeader from './components/DashboardHeader';
import ConnectionStatus from './components/ConnectionStatus';
import DashboardStatsChart from './components/DashboardStatsChart';
import StatsGrid from './components/StatsGrid';
import BirthdayStats from './components/BirthdayStats';
import TodoListCard from './components/TodoListCard';
import CalendarSection from './components/CalendarSection';
import useDashboardData from './hooks/useDashboardData';
import { useDashboardStats } from './hooks/useDashboardStats';
import useWhatsAppConnection from './hooks/useWhatsAppConnection';

const Dashboard = ({ onPageChange }) => {
  const { t } = useTranslation();
  const [showCalendar, setShowCalendar] = useState(true);

  const {
    stats,
    birthdayStats,
    recentTodos,
    getTodosForDate,
    handleToggleTodo,
    loading,
  } = useDashboardData();

  const { stats: statsChart, loading: statsChartLoading } = useDashboardStats();

  const { whatsappConnected, currentUser } = useWhatsAppConnection();

  const handleNavigate = (page, birthdayFilter = null) => {
    if (onPageChange) {
      onPageChange(page);
      // Store birthday filter in sessionStorage for Contacts page
      if (birthdayFilter) {
        sessionStorage.setItem('birthdayFilter', birthdayFilter);
      }
    }
  };

  const handleCalendarDateClick = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;

    if (onPageChange) {
      onPageChange('todolist');
      sessionStorage.setItem('selectedTodoDate', dateStr);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <DashboardHeader t={t} currentUser={currentUser} />
      <ConnectionStatus t={t} whatsappConnected={whatsappConnected} />
      <DashboardStatsChart
        stats={statsChart}
        loading={statsChartLoading}
        t={t}
        onClick={() => handleNavigate('message-stats')}
      />
      <StatsGrid t={t} stats={stats} loading={loading} onNavigate={handleNavigate} />
      <BirthdayStats
        t={t}
        birthdayStats={birthdayStats}
        loading={loading}
        showCalendar={showCalendar}
        onToggleCalendar={() => setShowCalendar(prev => !prev)}
        onNavigate={handleNavigate}
      />
      <TodoListCard t={t} todos={recentTodos} onToggle={handleToggleTodo} onNavigate={handleNavigate} />
      <CalendarSection showCalendar={showCalendar} onDateClick={handleCalendarDateClick} getEventsForDate={getTodosForDate} />
    </div>
  );
};

export default Dashboard;
