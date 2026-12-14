import React from 'react';
import { Cake, Calendar as CalendarIcon } from 'lucide-react';

const BirthdayStats = ({ t, birthdayStats, loading, showCalendar, onToggleCalendar, onNavigate }) => (
  <div className="card mb-6">
    <div className="flex items-center justify-between mb-4">
      <div className="flex items-center">
        <Cake size={20} className="text-pink-500 mr-2" />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('birthdayStats')}</h2>
      </div>
      <button
        onClick={onToggleCalendar}
        className="flex items-center space-x-2 px-3 py-1 text-sm bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300 rounded-lg hover:bg-purple-200 dark:hover:bg-purple-800 transition-colors"
      >
        <CalendarIcon size={16} />
        <span>{showCalendar ? t('hideCalendar') : t('showCalendar')}</span>
      </button>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <BirthdayStatCard
        label={t('birthdayToday')}
        value={birthdayStats.today}
        loading={loading}
        containerClass="bg-gradient-to-r from-pink-50 to-purple-50 dark:from-pink-900/20 dark:to-purple-900/20 border-pink-200 dark:border-pink-800"
        textColor="text-pink-600 dark:text-pink-400"
        iconBgClass="bg-gradient-to-r from-pink-500 to-purple-500"
        onClick={() => onNavigate('contacts', 'today')}
      />
      <BirthdayStatCard
        label={t('birthdayThisWeek')}
        value={birthdayStats.thisWeek}
        loading={loading}
        containerClass="bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-800"
        textColor="text-yellow-600 dark:text-yellow-400"
        iconBgClass="bg-yellow-500"
        onClick={() => onNavigate('contacts', 'thisWeek')}
      />
      <BirthdayStatCard
        label={t('birthdayThisMonth')}
        value={birthdayStats.thisMonth}
        loading={loading}
        containerClass="bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800"
        textColor="text-blue-600 dark:text-blue-400"
        iconBgClass="bg-blue-500"
        onClick={() => onNavigate('contacts', 'thisMonth')}
      />
    </div>
  </div>
);

const BirthdayStatCard = ({ label, value, loading, containerClass, textColor, iconBgClass, onClick }) => (
  <div className={`p-4 rounded-lg border cursor-pointer hover:shadow-md transition-all ${containerClass}`} onClick={onClick}>
    <div className="flex items-center justify-between">
      <div>
        <p className="text-sm font-medium text-gray-600 dark:text-gray-400">{label}</p>
        <p className={`text-3xl font-bold mt-1 ${textColor}`}>{loading ? '...' : value}</p>
      </div>
      <div className={`p-3 rounded-full ${iconBgClass}`}>
        <Cake size={24} className="text-white" />
      </div>
    </div>
  </div>
);

export default BirthdayStats;
