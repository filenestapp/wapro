import React from 'react';
import { Drawer } from 'antd';

interface InspectorDrawerProps {
  title: string;
  open: boolean;
  onClose: () => void;
  width?: number;
  extra?: React.ReactNode;
  children: React.ReactNode;
}

const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  title,
  open,
  onClose,
  width = 560,
  extra,
  children,
}) => (
  <Drawer
    title={title}
    open={open}
    onClose={onClose}
    width={width}
    extra={extra}
    keyboard
    className="portal-inspector-drawer"
  >
    {children}
  </Drawer>
);

export default InspectorDrawer;
