import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, Plus, Upload } from 'lucide-react';

const TemplateHeader = ({
  title,
  count,
  ctaLabel,
  menuLabel,
  exportLabel,
  importLabel,
  onCreate,
  onExport,
  onImport,
  disableExport = false,
  canCreate = true,
  canImport = true,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const item = (Icon, label, onClick, disabled = false) => (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => { setMenuOpen(false); onClick(); }}
      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:text-gray-200 dark:hover:bg-gray-700"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );

  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">
        {title}
        <span className="ml-2 text-base font-normal tabular-nums text-gray-500 dark:text-gray-400">{count}</span>
      </h1>
      <div className="ml-auto flex flex-none items-center gap-2">
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border border-gray-200 bg-white px-3.5 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            {menuLabel}
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 z-30 mt-1 w-48 rounded-xl border border-gray-100 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-800">
              {canImport && item(Upload, importLabel, onImport)}
              {item(Download, exportLabel, onExport, disableExport)}
            </div>
          )}
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={onCreate}
            className="btn-primary inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-0 text-sm"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {ctaLabel}
          </button>
        )}
      </div>
    </header>
  );
};

export default TemplateHeader;
