import React from 'react';
import { Button, Empty } from 'antd';

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

const EmptyState: React.FC<EmptyStateProps> = ({ title, description, actionLabel, onAction }) => (
  <div className="portal-card portal-empty-state">
    <Empty description={<span>{title}</span>} />
    <p>{description}</p>
    {actionLabel && (
      <Button type="primary" onClick={onAction}>
        {actionLabel}
      </Button>
    )}
  </div>
);

export default EmptyState;
