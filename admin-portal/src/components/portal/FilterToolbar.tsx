import React from 'react';
import { Button, Drawer, Space } from 'antd';
import { FilterOutlined } from '@ant-design/icons';

interface FilterToolbarProps {
  controls: React.ReactNode;
  actions?: React.ReactNode;
  mobileControls?: React.ReactNode;
}

const FilterToolbar: React.FC<FilterToolbarProps> = ({ controls, actions, mobileControls }) => {
  const [open, setOpen] = React.useState(false);
  const hasMobileControls = Boolean(mobileControls);

  return (
    <div
      className={`portal-filter-toolbar ${hasMobileControls ? 'portal-filter-toolbar--has-mobile-drawer' : ''}`}
    >
      <div className="portal-filter-toolbar__controls">{controls}</div>
      <Space wrap>
        {hasMobileControls && (
          <Button className="portal-filter-toolbar__mobile-button" icon={<FilterOutlined />} onClick={() => setOpen(true)}>
            Filters
          </Button>
        )}
        {actions}
      </Space>
      {hasMobileControls && (
        <Drawer title="Filters" placement="bottom" open={open} onClose={() => setOpen(false)} height="auto">
          <div className="portal-filter-toolbar__drawer">{mobileControls}</div>
        </Drawer>
      )}
    </div>
  );
};

export default FilterToolbar;
