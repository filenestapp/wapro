import React from 'react';
import { Space, Tag } from 'antd';

interface PageHeaderProps {
  eyebrow: string;
  title: string;
  description?: string;
  scopeLabel?: string;
  actions?: React.ReactNode;
}

const PageHeader: React.FC<PageHeaderProps> = ({ eyebrow, title, description, scopeLabel, actions }) => (
  <div className="portal-page-header">
    <div>
      <div className="portal-page-header__eyebrow">{eyebrow}</div>
      <h1 className="portal-page-header__title">{title}</h1>
      {description && <div className="portal-page-header__description">{description}</div>}
      {scopeLabel && <Tag style={{ marginTop: 12 }}>{scopeLabel}</Tag>}
    </div>
    {actions && <Space wrap>{actions}</Space>}
  </div>
);

export default PageHeader;
