import React from 'react';
import { Plus, Save, X, Edit3, Trash2, Clock, Calendar } from 'lucide-react';
import Switch from '../../../components/ui/Switch';
import { formatDaysOfWeek, formatTimeRange } from '../utils/timeUtils';

/**
 * Time-based replies manager component
 */
const TimeRulesManager = ({
  timeBasedReplies,
  editingTimeRule,
  showNewTimeRuleForm,
  allowOverlap,
  newTimeRule,
  setNewTimeRule,
  setAllowOverlap,
  setEditingTimeRule,
  setShowNewTimeRuleForm,
  addTimeRule,
  updateTimeRule,
  deleteTimeRule,
  dayNames,
  showConfirm,
  showToast,
  t
}) => {
  return (
    <div className="space-y-4">
      {/* Time Rules List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="font-medium text-gray-900 dark:text-gray-100">
            {t('timeRules')} ({timeBasedReplies.length})
          </div>
          <div className="flex items-center space-x-3">
            <Switch
              checked={allowOverlap}
              onChange={() => setAllowOverlap(!allowOverlap)}
              label={allowOverlap ? t('allowOverlap') : t('preventOverlap')}
              size="sm"
            />
            <button
              className="text-wa-green hover:text-wa-green-dark flex items-center text-sm"
              onClick={() => setShowNewTimeRuleForm(true)}
            >
              <Plus size={14} className="mr-1" />
              {t('addTimeRule')}
            </button>
          </div>
        </div>

        {/* Add New Time Rule Form */}
        {showNewTimeRuleForm && (
          <div className="p-4 border border-gray-200 dark:border-gray-600 rounded-lg bg-gray-50 dark:bg-gray-700">
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('ruleName')}
                </label>
                <input
                  type="text"
                  value={newTimeRule.name}
                  onChange={(e) => setNewTimeRule({ ...newTimeRule, name: e.target.value })}
                  placeholder={t('ruleNamePlaceholder')}
                  className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {t('startTime')}
                  </label>
                  <input
                    type="time"
                    value={newTimeRule.startTime}
                    onChange={(e) => setNewTimeRule({ ...newTimeRule, startTime: e.target.value })}
                    className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {t('endTime')}
                  </label>
                  <input
                    type="time"
                    value={newTimeRule.endTime}
                    onChange={(e) => setNewTimeRule({ ...newTimeRule, endTime: e.target.value })}
                    className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('daysOfWeek')}
                </label>
                <div className="grid grid-cols-7 gap-1">
                  {dayNames.map((day, index) => (
                    <label key={index} className="flex flex-col items-center text-xs">
                      <input
                        type="checkbox"
                        checked={newTimeRule.daysOfWeek.includes(index)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setNewTimeRule({
                              ...newTimeRule,
                              daysOfWeek: [...newTimeRule.daysOfWeek, index]
                            });
                          } else {
                            setNewTimeRule({
                              ...newTimeRule,
                              daysOfWeek: newTimeRule.daysOfWeek.filter(d => d !== index)
                            });
                          }
                        }}
                        className="mb-1 rounded border-gray-300 text-wa-green focus:ring-wa-green"
                      />
                      <span className="text-gray-600 dark:text-gray-400">{day.slice(0, 3)}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('replyMessage')}
                </label>
                <textarea
                  value={newTimeRule.message}
                  onChange={(e) => setNewTimeRule({ ...newTimeRule, message: e.target.value })}
                  placeholder={t('replyMessagePlaceholder')}
                  className="w-full h-20 p-2 border border-gray-300 dark:border-gray-600 rounded resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                />
              </div>

              <div className="flex space-x-2">
                <button
                  className="btn-primary flex items-center text-sm"
                  onClick={addTimeRule}
                >
                  <Save size={14} className="mr-2" />
                  {t('addTimeRule')}
                </button>
                <button
                  className="btn-secondary flex items-center text-sm"
                  onClick={() => {
                    setShowNewTimeRuleForm(false);
                    setNewTimeRule({
                      name: '',
                      startTime: '09:00',
                      endTime: '17:00',
                      message: '',
                      daysOfWeek: [1, 2, 3, 4, 5]
                    });
                  }}
                >
                  <X size={14} className="mr-2" />
                  {t('cancel')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Time Rules List */}
        <div className="space-y-2">
          {timeBasedReplies.length === 0 ? (
            <div className="text-center py-4 text-gray-500 dark:text-gray-400">
              {t('noTimeRules')}
            </div>
          ) : (
            timeBasedReplies.map(rule => (
              <div key={rule.id} className="p-3 border border-gray-200 dark:border-gray-600 rounded-lg">
                {editingTimeRule?.id === rule.id ? (
                  <div className="space-y-3">
                    <input
                      type="text"
                      value={editingTimeRule.name}
                      onChange={(e) => setEditingTimeRule({ ...editingTimeRule, name: e.target.value })}
                      className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        type="time"
                        value={editingTimeRule.startTime}
                        onChange={(e) => setEditingTimeRule({ ...editingTimeRule, startTime: e.target.value })}
                        className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                      />
                      <input
                        type="time"
                        value={editingTimeRule.endTime}
                        onChange={(e) => setEditingTimeRule({ ...editingTimeRule, endTime: e.target.value })}
                        className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                      />
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                      {dayNames.map((day, index) => (
                        <label key={index} className="flex flex-col items-center text-xs">
                          <input
                            type="checkbox"
                            checked={editingTimeRule.daysOfWeek.includes(index)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setEditingTimeRule({
                                  ...editingTimeRule,
                                  daysOfWeek: [...editingTimeRule.daysOfWeek, index]
                                });
                              } else {
                                setEditingTimeRule({
                                  ...editingTimeRule,
                                  daysOfWeek: editingTimeRule.daysOfWeek.filter(d => d !== index)
                                });
                              }
                            }}
                            className="mb-1 rounded border-gray-300 text-wa-green focus:ring-wa-green"
                          />
                          <span className="text-gray-600 dark:text-gray-400">{day.slice(0, 3)}</span>
                        </label>
                      ))}
                    </div>
                    <textarea
                      value={editingTimeRule.message}
                      onChange={(e) => setEditingTimeRule({ ...editingTimeRule, message: e.target.value })}
                      className="w-full h-20 p-2 border border-gray-300 dark:border-gray-600 rounded resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                    />
                    <div className="flex space-x-2">
                      <button
                        className="btn-primary flex items-center text-sm"
                        onClick={() => updateTimeRule(rule.id, editingTimeRule)}
                      >
                        <Save size={14} className="mr-2" />
                        {t('save')}
                      </button>
                      <button
                        className="btn-secondary flex items-center text-sm"
                        onClick={() => setEditingTimeRule(null)}
                      >
                        <X size={14} className="mr-2" />
                        {t('cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start justify-between mb-2">
                      <div className="flex-1">
                        <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-1">
                          {rule.name}
                        </h4>
                        <div className="text-sm text-gray-600 dark:text-gray-400">
                          <div className="flex items-center space-x-4">
                            <span className="flex items-center">
                              <Clock size={12} className="mr-1" />
                              {formatTimeRange(rule.startTime, rule.endTime)}
                            </span>
                            <span className="flex items-center">
                              <Calendar size={12} className="mr-1" />
                              {formatDaysOfWeek(rule.daysOfWeek, t)}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center space-x-2 ml-4">
                        <label className="flex items-center">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={async (e) => {
                              await updateTimeRule(rule.id, { enabled: e.target.checked });
                            }}
                            className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
                          />
                        </label>
                        <button
                          className="text-gray-400 hover:text-wa-green text-sm p-1"
                          onClick={() => setEditingTimeRule(rule)}
                        >
                          <Edit3 size={14} />
                        </button>
                        <button
                          className="text-gray-400 hover:text-red-500 text-sm p-1"
                          onClick={() => deleteTimeRule(rule.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    <p className="text-gray-600 dark:text-gray-300 text-sm whitespace-pre-wrap bg-gray-50 dark:bg-gray-800 p-2 rounded">
                      {rule.message}
                    </p>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export default TimeRulesManager;