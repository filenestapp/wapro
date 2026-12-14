/**
 * PluginList component - displays list of plugins
 */

import React from 'react';
import { Edit, Trash2, Puzzle } from 'lucide-react';
import PluginIcon from './PluginIcon';

const PluginList = ({
  t,
  plugins,
  searchTerm,
  onEditPlugin,
  onDeletePlugin,
  onTogglePlugin,
  canUpdate = true,
  canDelete = true,
}) => {
  // Filter plugins by search term
  const filteredPlugins = plugins.filter((plugin) =>
    plugin.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (filteredPlugins.length === 0) {
    return (
      <div className="text-center py-12">
        <Puzzle className="w-16 h-16 mx-auto text-gray-400 mb-4" />
        <p className="text-gray-500">{searchTerm ? t('noPluginsFound') : t('noPluginsYet')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {filteredPlugins.map((plugin) => (
        <div
          key={plugin.id}
          className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 hover:shadow-md transition-shadow p-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3 flex-1">
              {/* Plugin Icon */}
              <div className="w-10 h-10 rounded-lg bg-wa-green/10 flex items-center justify-center">
                <PluginIcon icon={plugin.icon || 'Puzzle'} name={plugin.name} size={24} />
              </div>

              {/* Plugin Info */}
              <div className="flex-1">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{plugin.name}</h3>
                <div className="flex items-center gap-2 mt-1">
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full ${
                      plugin.scope === 'all'
                        ? 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300'
                        : plugin.scope === 'individual'
                        ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300'
                        : 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300'
                    }`}
                  >
                    {t(`scope_${plugin.scope}`)}
                  </span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full ${
                      plugin.position === 'right-of-name'
                        ? 'bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300'
                        : 'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-300'
                    }`}
                  >
                    {t(`position_${plugin.position}`)}
                  </span>
                  {plugin.webhookUrl && (
                    <span className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-xs">
                      {plugin.webhookUrl}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-2">
              {/* Toggle Switch */}
              {canUpdate && (
                <button
                  onClick={() => onTogglePlugin(plugin.id, !plugin.enabled)}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    plugin.enabled ? 'bg-wa-green' : 'bg-gray-300 dark:bg-gray-600'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      plugin.enabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              )}

              {/* Edit Button */}
              {canUpdate && (
                <button
                  onClick={() => onEditPlugin(plugin)}
                  className="p-2 text-gray-600 dark:text-gray-400 hover:text-wa-green hover:bg-wa-green/10 dark:hover:bg-wa-green/20 rounded-lg transition-colors"
                >
                  <Edit size={16} />
                </button>
              )}

              {/* Delete Button */}
              {canDelete && (
                <button
                  onClick={() => onDeletePlugin(plugin.id)}
                  className="p-2 text-gray-600 dark:text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

export default PluginList;
