import React from 'react';
import Modal from '../../../components/ui/Modal';

/** A question with its explanation. Nothing happens before the purple button is pressed. */
const AskDialog = ({ title, lines, okText, onOk, onClose, t }) => (
  <Modal isOpen onClose={onClose} title={title} size="sm" resizable={false}>
    <div className="flex flex-col gap-3.5 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
      {lines.map((line) => <p key={line}>{line}</p>)}
      <div className="mt-1 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-full border border-gray-300 px-4 py-2 font-medium text-[#4A2BC9] hover:bg-[#F3F0FF] dark:border-gray-600 dark:text-[#B9A8FF] dark:hover:bg-[#7C63F7]/20">
          {t('cancel')}
        </button>
        <button type="button" onClick={onOk} className="rounded-full bg-[#5B3BEA] px-4 py-2 font-medium text-white hover:bg-[#4A2BC9]">
          {okText}
        </button>
      </div>
    </div>
  </Modal>
);

export default AskDialog;
