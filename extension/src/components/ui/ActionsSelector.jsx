import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../utils/debug';
import ActionsConfig, {
  DEFAULT_ACTIONS
} from '../../config/actionsConfig';
import { getIcon } from '../../config/iconConfig';
import { CheckSquare } from 'lucide-react';
import { dbUtils } from '../../utils/database';
import { t } from '../../utils/translation';

const ActionsSelector = ({
  value = [],
  onChange,
  actionsConfig = null, // 现在从数据库加载，不再使用默认值
  className = "",
  disabled = false,
  showCustomActions = true
}) => {
  const [actions, setActions] = useState([]);
  const [loading, setLoading] = useState(true);

  // Load actions from database (merged with cloud data)
  useEffect(() => {
    const loadActionsFromDB = async () => {
      try {
        setLoading(true);

        // 从数据库读取已经和云端合并的 actions
        const dbActions = await dbUtils.getActions();

        // 如果数据库为空，使用本地默认配置作为回退
        const sourceActions = dbActions.length > 0
          ? dbActions
          : (actionsConfig || DEFAULT_ACTIONS);

        // 构建 action 映射和 Set，用于去重
        const actionMap = new Map(sourceActions.map(action => [action.name, action]));
        const actionNames = new Set(sourceActions.map(action => action.name));
        const valueMap = new Map((value || []).map(item => [item.name || item, item]));

        // 合并数据库中的 actions 和当前选中的 value
        const mergedActions = sourceActions.map(dbAction => {
          const valueAction = valueMap.get(dbAction.name);

          if (valueAction) {
            // 如果 value 中有这个 action，使用 value 中的 checked 状态
            if (typeof valueAction === 'string') {
              return {
                ...dbAction,
                checked: 1
              };
            }
            return {
              ...dbAction,
              ...valueAction,
              checked: valueAction.checked !== undefined ? valueAction.checked : 0
            };
          }

          return dbAction;
        });

        // 添加 value 中有但数据库中没有的自定义 actions
        value?.forEach(valueAction => {
          if (typeof valueAction === 'object' && !actionNames.has(valueAction.name)) {
            mergedActions.push({
              ...valueAction,
              icon: valueAction.icon || 'Settings',
              label: valueAction.label || valueAction.name,
              description: valueAction.description || t('customActionName', { name: valueAction.name })
            });
            actionNames.add(valueAction.name);
          }
        });

        // 去重：确保没有重复的 action（基于 name）
        const uniqueActions = Array.from(
          new Map(mergedActions.map(action => [action.name, action])).values()
        );

        setActions(uniqueActions);
      } catch (error) {
        debugLogger.error('Failed to load actions from database:', error);
        // 出错时回退到默认配置
        setActions(actionsConfig || DEFAULT_ACTIONS);
      } finally {
        setLoading(false);
      }
    };

    loadActionsFromDB();
  }, [value, actionsConfig]);

  // Handle action toggle
  const handleActionToggle = (actionName) => {
    if (disabled) return;

    const updatedActions = actions.map(action => 
      action.name === actionName 
        ? { ...action, checked: action.checked ? 0 : 1 }
        : action
    );
    
    setActions(updatedActions);
    
    // Convert to the format expected by parent
    const activeActions = updatedActions
      .filter(action => action.checked)
      .map(action => ({
        id: action.id,
        name: action.name,
        icon: action.icon || 'Settings',
        action: action.action || '',
        checked: action.checked
      }));
    
    onChange(activeActions);
  };

  const checkedActions = actions.filter(action => action.checked);
  const uncheckedActions = actions.filter(action => !action.checked);

  // Sort by checked status: checked actions first, then unchecked
  const sortedActions = [...checkedActions, ...uncheckedActions];

  // 显示加载状态
  if (loading) {
    return (
      <div className={`space-y-4 ${className}`}>
        <div className="text-sm text-gray-500 dark:text-gray-400">
          {t('loadingActions')}
        </div>
      </div>
    );
  }

  return (
    <div className={`space-y-4 ${className}`}>
      {/* All Functions - displayed by default (expanded) */}
      <div>
        <div className="space-y-2">
          {sortedActions.map((action) => {
            const IconComponent = getIcon(action.icon);
            const isChecked = action.checked;
            return (
              <div
                key={action.name || action.id}
                className={`flex items-center justify-between p-3 border rounded-lg transition-colors ${
                  isChecked
                    ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800'
                    : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700'
                }`}
              >
                <div className="flex items-center space-x-3">
                  <button
                    type="button"
                    onClick={() => handleActionToggle(action.name)}
                    disabled={disabled}
                    className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
                      disabled
                        ? 'opacity-50 cursor-not-allowed'
                        : 'cursor-pointer'
                    } ${
                      isChecked
                        ? 'bg-wa-green border-wa-green hover:bg-wa-green-dark'
                        : 'border-gray-300 dark:border-gray-600 hover:border-green-500 hover:bg-green-50 dark:hover:bg-green-900/20'
                    }`}
                  >
                    {isChecked ? <CheckSquare size={14} className="text-white" /> : null}
                  </button>
                  {IconComponent && <IconComponent size={18} className={isChecked ? "text-green-600 dark:text-green-400" : "text-gray-400 dark:text-gray-500"} />}
                  {!IconComponent && <span className={isChecked ? "text-green-600 dark:text-green-400" : "text-gray-400 dark:text-gray-500"}>{action.icon}</span>}
                  <div>
                    <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                      {t(`actionName_${action.name}`, {}, action.name || action.label)}
                    </div>
                    <div className="text-xs text-gray-600 dark:text-gray-400">
                      {t(`actionHint_${action.name}`, {}, action.description || '')}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Summary */}
      <div className="text-xs text-gray-500 dark:text-gray-400">
        {t('functionsEnabled', { count: checkedActions.length, total: actions.length })}
      </div>
    </div>
  );
};

export default ActionsSelector;