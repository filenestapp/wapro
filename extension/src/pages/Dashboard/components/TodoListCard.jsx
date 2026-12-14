import React from 'react';
import { CheckSquare, Circle, Clock, Plus } from 'lucide-react';

const TodoListCard = ({ t, todos, onToggle, onNavigate }) => (
  <div className="card mb-6">
    <div className="flex items-center justify-between mb-4">
      <div className="flex items-center">
        <CheckSquare size={20} className="text-purple-500 mr-2" />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('recentTodos') || 'Recent Week Todos'}</h2>
      </div>
      <button
        onClick={() => onNavigate('todolist')}
        className="flex items-center space-x-2 px-3 py-1 text-sm bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300 rounded-lg hover:bg-purple-200 dark:hover:bg-purple-800 transition-colors"
      >
        <Plus size={16} />
        <span>{t('addTodo') || 'Add Todo'}</span>
      </button>
    </div>

    {todos.length === 0 ? (
      <div className="text-center py-8 text-gray-500 dark:text-gray-400">
        <CheckSquare size={48} className="mx-auto mb-3 opacity-50" />
        <p>{t('noRecentTodos') || 'No todos from the past week'}</p>
      </div>
    ) : (
      <div className="space-y-2 max-h-96 overflow-y-auto">
        {todos.map(item => (
          <div key={item.id} className="flex items-center justify-between p-3 rounded-lg bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:shadow-sm transition-all">
            <div className="flex items-center space-x-3 flex-1">
              <button onClick={() => onToggle(item.id, item.completed)} className="flex-shrink-0">
                {item.completed ? <CheckSquare className="text-purple-500" size={20} /> : <Circle className="text-gray-400" size={20} />}
              </button>
              <div className="flex-1">
                <span className={`text-gray-900 dark:text-gray-100 ${item.completed ? 'line-through opacity-70' : ''}`}>{item.title}</span>
                {item.dueDate && (
                  <div className="flex items-center space-x-2 mt-1">
                    <Clock size={12} className="text-gray-400" />
                    <span className="text-xs text-gray-500 dark:text-gray-400">{new Date(item.dueDate).toLocaleString()}</span>
                    {new Date(item.dueDate).getTime() < Date.now() && !item.completed && (
                      <span className="text-xs px-2 py-1 bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300 rounded">
                        {t('overdue') || 'Overdue'}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
);

export default TodoListCard;
