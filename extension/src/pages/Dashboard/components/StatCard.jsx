import React from 'react';

const StatCard = ({
  icon: Icon,
  title,
  value,
  iconBgClass = 'bg-wa-green',
  iconTextClass = 'text-wa-green',
  loading,
  onClick,
}) => (
  <div className="card hover:shadow-md transition-all duration-200 cursor-pointer group" onClick={onClick}>
    <div className="flex items-center justify-center flex-col p-3">
      <div className={`p-2 rounded-lg bg-opacity-10 group-hover:bg-opacity-20 transition-colors mb-2 ${iconBgClass}`}>
        <Icon size={20} className={iconTextClass} />
      </div>
      <div className="text-center">
        <p className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{title}</p>
        <p className="text-lg font-bold text-gray-900 dark:text-gray-100">{loading ? '...' : value.toLocaleString()}</p>
      </div>
    </div>
  </div>
);

export default StatCard;
