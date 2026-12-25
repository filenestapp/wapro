import React from 'react';
import { X } from 'lucide-react';
import WorkflowNodeProperties from './WorkflowNodeProperties';

const WorkflowNodePropertyPopover = ({
  node,
  style,
  onClose,
  t,
  ...propertyProps
}) => {
  if (!node) return null;

  return (
    <div
      className="absolute z-40 w-[340px] max-w-[calc(100vw-48px)] animate-in fade-in zoom-in-95 duration-150"
      style={style}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute right-3 top-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 dark:border-gray-700 bg-white/90 dark:bg-gray-900/90 text-gray-500 hover:border-wa-green hover:text-wa-green transition-colors"
        aria-label={t('closeNodeProperties')}
      >
        <X size={15} />
      </button>
      <WorkflowNodeProperties node={node} t={t} {...propertyProps} />
    </div>
  );
};

export default WorkflowNodePropertyPopover;
