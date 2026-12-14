import React from 'react';
import { getIconComponent } from '../../../config/iconConfig';

const WorkflowIcon = ({ icon, name, size = 20 }) => {
  const IconComponent = getIconComponent(icon);

  if (IconComponent) {
    return <IconComponent size={size} className="text-wa-green" />;
  }

  return (
    <div
      className="rounded-full bg-wa-green text-white flex items-center justify-center font-bold"
      style={{ width: size, height: size, fontSize: size / 2 }}
    >
      {name?.charAt(0)?.toUpperCase() || 'W'}
    </div>
  );
};

export default WorkflowIcon;
