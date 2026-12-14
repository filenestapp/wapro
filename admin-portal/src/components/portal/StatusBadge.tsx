import React from 'react';
import { Tag } from 'antd';

interface StatusBadgeProps {
  label: string;
  tone?: 'default' | 'success' | 'warning' | 'danger' | 'info';
}

const colorMap: Record<NonNullable<StatusBadgeProps['tone']>, string> = {
  default: 'default',
  success: 'green',
  warning: 'gold',
  danger: 'red',
  info: 'blue',
};

const StatusBadge: React.FC<StatusBadgeProps> = ({ label, tone = 'default' }) => (
  <Tag color={colorMap[tone]}>{label}</Tag>
);

export default StatusBadge;
