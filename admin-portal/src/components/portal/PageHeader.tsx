import React from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  /** Not shown any more. Pages that still pass these are converted in a later step. */
  eyebrow?: string;
  scopeLabel?: string;
}

const PageHeader: React.FC<PageHeaderProps> = ({ title, description, actions }) => (
  <header className="portal-page-header">
    <div className="portal-page-header__text">
      <h1 className="portal-page-header__title">{title}</h1>
      {description && <p className="portal-page-header__description">{description}</p>}
    </div>
    {actions && <div className="portal-page-header__actions">{actions}</div>}
  </header>
);

export default PageHeader;
