import React from 'react';

interface StatusBadgeProps {
  label: string;
  tone?: 'default' | 'success' | 'warning' | 'danger' | 'info';
}

const StatusBadge: React.FC<StatusBadgeProps> = ({ label, tone = 'default' }) => (
  <span className={`portal-badge portal-badge--${tone}`}>{label}</span>
);

export default StatusBadge;
