import React from 'react';
import { Drawer } from 'antd';

interface InspectorDrawerProps {
  title: string;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

const InspectorDrawer: React.FC<InspectorDrawerProps> = ({ title, open, onClose, children }) => (
  <Drawer
    title={title}
    open={open}
    onClose={onClose}
    width={440}
    className="portal-inspector-drawer"
  >
    {children}
  </Drawer>
);

export default InspectorDrawer;
