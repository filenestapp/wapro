import React from 'react';

/** File-type filter: All, images, videos, audio, documents, with counts. */
const MediaLibraryTabs = ({ types, selectedType, onTypeFilter }) => (
  <div className="wa-pro-no-scrollbar overflow-x-auto">
    <div role="tablist" className="inline-flex gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-800">
      {types.map((type) => {
        const on = selectedType === type.value;
        return (
          <button
            key={type.value}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onTypeFilter(type.value)}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm transition-colors ${
              on
                ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
                : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
          >
            {type.label}
            {typeof type.count === 'number' && <span className="tabular-nums text-gray-400">{type.count}</span>}
          </button>
        );
      })}
    </div>
  </div>
);

export default MediaLibraryTabs;
