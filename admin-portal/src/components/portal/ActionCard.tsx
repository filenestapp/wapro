import React from 'react';
import { Button } from 'antd';

interface ActionCardProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'default' | 'warning' | 'danger';
}

const ActionCard: React.FC<ActionCardProps> = ({ title, description, actionLabel, onAction, tone = 'default' }) => (
  <div className={`portal-action-card portal-action-card--${tone}`}>
    <div>
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
    {actionLabel && (
      <Button size="small" onClick={onAction}>
        {actionLabel}
      </Button>
    )}
  </div>
);

export default ActionCard;
