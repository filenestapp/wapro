import React from 'react';
import { Plus } from 'lucide-react';

const TodoHeader = ({
  title,
  description,
  onAddTodo,
  t
}) => (
  <div className="mb-6">
    <div className="flex items-center justify-between">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
          {title}
        </h1>
        {description && (
          <p className="text-gray-600 dark:text-gray-400">
            {description}
          </p>
        )}
      </div>

      <button
        onClick={onAddTodo}
        className="btn-primary flex items-center justify-center px-4 py-2 text-sm font-medium whitespace-nowrap"
      >
        <Plus size={16} className="mr-2" />
        {t('addTodo')}
      </button>
    </div>
  </div>
);

export default TodoHeader;
