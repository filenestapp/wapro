import React from 'react';
import { useUserFilter } from '../UserSubPageLayout';

interface FilterToolbarProps {
  /** Search field and filters. The WhatsApp user filter of data pages is added after them. */
  controls?: React.ReactNode;
  actions?: React.ReactNode;
  /** Not used any more: the controls wrap on small screens. */
  mobileControls?: React.ReactNode;
}

const FilterToolbar: React.FC<FilterToolbarProps> = ({ controls, actions }) => {
  const userFilter = useUserFilter();
  return (
    <div className="portal-filter-toolbar">
      <div className="portal-filter-toolbar__controls">
        {controls}
        {userFilter}
      </div>
      {actions && <div className="portal-filter-toolbar__actions">{actions}</div>}
    </div>
  );
};

export default FilterToolbar;
