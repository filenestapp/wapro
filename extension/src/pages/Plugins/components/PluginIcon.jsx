import React from 'react';
import { getIconComponent } from '../../../config/iconConfig';

const PluginIcon = ({ icon, name, size = 20 }) => {
  const IconComponent = getIconComponent(icon);

  if (IconComponent) {
    return <IconComponent size={size} className="text-wa-green" />;
  }

  // Fallback for emoji or custom icons
  if (icon && icon.length <= 2) {
    return (
      <span className="text-xl" style={{ fontSize: size }}>
        {icon}
      </span>
    );
  }

  // Fallback for URLs
  if (icon?.startsWith('http')) {
    return (
      <img
        src={icon}
        alt={name}
        crossOrigin="anonymous"
        className="rounded"
        style={{ width: size, height: size }}
      />
    );
  }

  // Default fallback
  return (
    <div
      className="rounded-full bg-wa-green text-white flex items-center justify-center font-bold"
      style={{ width: size, height: size, fontSize: size / 2 }}
    >
      {name?.charAt(0)?.toUpperCase() || 'P'}
    </div>
  );
};

export default PluginIcon;
