import React from 'react';
import { Button } from 'antd';
import { InboxOutlined } from '@ant-design/icons';

interface EmptyStateProps {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  variant?: 'card' | 'inline';
}

const EmptyState: React.FC<EmptyStateProps> = ({ title, description, actionLabel, onAction, variant = 'card' }) => (
  <div className={`portal-empty-state${variant === 'card' ? ' portal-card' : ''}`}>
    <InboxOutlined className="portal-empty-state__icon" />
    <strong>{title}</strong>
    {description && <p>{description}</p>}
    {actionLabel && <Button onClick={onAction}>{actionLabel}</Button>}
  </div>
);

export default EmptyState;
