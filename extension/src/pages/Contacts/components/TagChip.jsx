import React from 'react';

const HEX = /^#[0-9a-f]{6}$/i;

/** A tag in the tag's own colour, as a light tint so it stays readable. */
const TagChip = ({ tag, color, className = '' }) => {
  const tinted = HEX.test(color || '');
  return (
    <span
      className={`inline-block max-w-full truncate rounded-full px-2 text-xs font-medium leading-5 ${
        tinted ? '' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'
      } ${className}`}
      style={tinted ? { backgroundColor: `${color}1F`, color } : undefined}
    >
      {tag}
    </span>
  );
};

export default TagChip;
