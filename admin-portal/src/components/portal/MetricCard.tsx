import React from 'react';

interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  helper?: string;
  /** Makes the whole card a button. */
  onClick?: () => void;
}

const MetricCard: React.FC<MetricCardProps> = ({ label, value, helper, onClick }) => {
  const content = (
    <>
      <span className="portal-metric-card__label">{label}</span>
      <span className="portal-metric-card__value">{value}</span>
      {helper && <span className="portal-metric-card__helper">{helper}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className="portal-card portal-metric-card portal-metric-card--link" onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="portal-card portal-metric-card">{content}</div>
  );
};

export default MetricCard;
