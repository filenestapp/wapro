import React from 'react';
import { Plus } from 'lucide-react';
import ContactSelector from '../../../components/ContactSelector';

const TodoAddForm = ({
  t,
  input,
  onInputChange,
  onSubmit,
  contacts,
  selectedContactIds,
  onContactsChange,
  dueDate,
  onDueDateChange,
}) => (
  <div className="card p-3 mb-6 overflow-visible">
    {/* Task textarea */}
    <div className="mb-3">
      <textarea
        className="w-full min-h-[80px] px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green resize-y"
        placeholder={t('newTodoPlaceholder')}
        value={input}
        onChange={(e) => onInputChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) onSubmit(); }}
        rows={3}
      />
    </div>

    {/* Time and contacts in same row */}
    <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
      <ContactSelector
        contacts={contacts}
        value={selectedContactIds}
        onChange={onContactsChange}
        buttonLabel={t('selectContacts')}
      />
      <input
        type="datetime-local"
        step={1800}
        className="px-1 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green min-w-[200px]"
        value={dueDate}
        onChange={(e) => onDueDateChange(e.target.value)}
        title={t('dueDate')}
      />

      <button
        onClick={onSubmit}
        className="btn-primary flex items-center justify-center px-4 py-2 text-sm font-medium whitespace-nowrap"
      >
        <Plus size={16} className="mr-2" />
        {t('addTodo')}
      </button>
    </div>
  </div>
);

export default TodoAddForm;
