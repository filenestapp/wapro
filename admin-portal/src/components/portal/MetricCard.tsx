import React from 'react';

interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  helper?: string;
  tone?: 'default' | 'risk' | 'success';
}

const MetricCard: React.FC<MetricCardProps> = ({ label, value, helper, tone = 'default' }) => (
  <div className={`portal-card portal-metric-card portal-metric-card--${tone}`}>
    <div className="portal-metric-card__label">{label}</div>
    <div className="portal-metric-card__value">{value}</div>
    {helper && <div className="portal-metric-card__helper">{helper}</div>}
  </div>
);

export default MetricCard;
