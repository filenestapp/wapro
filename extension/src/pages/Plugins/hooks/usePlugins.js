/**
 * Custom hook for managing plugins
 */

import { useState, useCallback, useEffect } from 'react';
import { pluginService } from '../../../services/pluginService';
import { debugLogger } from '../../../utils/debug';

export const usePlugins = (t, toastCallbacks = {}) => {
  const { success, error, warning } = toastCallbacks;

  const [loading, setLoading] = useState(true);
  const [plugins, setPlugins] = useState([]);

  // Fetch all plugins
  // quiet: the page stays as it is meanwhile, with everything typed in it.
  const fetchPlugins = useCallback(async ({ quiet = false } = {}) => {
    try {
      if (!quiet) setLoading(true);
      const data = await pluginService.getPlugins();
      setPlugins(data);
    } catch (err) {
      debugLogger.error('[UsePlugins] Failed to fetch plugins:', err);
      error?.(t('error'), t('failedToLoadPlugins'));
    } finally {
      setLoading(false);
    }
  }, [t, error]);

  // Create plugin
  const createPlugin = useCallback(
    async (pluginData) => {
      try {
        const newPlugin = await pluginService.createPlugin(pluginData);
        setPlugins((prev) => [...prev, newPlugin]);
        success?.(t('success'), t('pluginCreated'));
        return newPlugin;
      } catch (err) {
        debugLogger.error('[UsePlugins] Failed to create plugin:', err);
        error?.(t('error'), t('failedToCreatePlugin'));
        throw err;
      }
    },
    [t, success, error]
  );

  // Update plugin
  const updatePlugin = useCallback(
    async (id, pluginData) => {
      try {
        const updatedPlugin = await pluginService.updatePlugin(id, pluginData);
        setPlugins((prev) =>
          prev.map((plugin) => (plugin.id === id ? updatedPlugin : plugin))
        );
        success?.(t('success'), t('pluginUpdated'));
        return updatedPlugin;
      } catch (err) {
        debugLogger.error('[UsePlugins] Failed to update plugin:', err);
        error?.(t('error'), t('failedToUpdatePlugin'));
        throw err;
      }
    },
    [t, success, error]
  );

  // Delete plugin
  const deletePlugin = useCallback(
    async (id) => {
      try {
        await pluginService.deletePlugin(id);
        setPlugins((prev) => prev.filter((plugin) => plugin.id !== id));
        success?.(t('success'), t('pluginDeleted'));
      } catch (err) {
        debugLogger.error('[UsePlugins] Failed to delete plugin:', err);
        error?.(t('error'), t('failedToDeletePlugin'));
        throw err;
      }
    },
    [t, success, error]
  );

  // Toggle plugin enabled status
  const togglePlugin = useCallback(
    async (id, enabled) => {
      try {
        const updatedPlugin = await pluginService.togglePlugin(id, enabled);
        setPlugins((prev) =>
          prev.map((plugin) => (plugin.id === id ? updatedPlugin : plugin))
        );
        success?.(t('success'), enabled ? t('pluginEnabled') : t('pluginDisabled'));
        return updatedPlugin;
      } catch (err) {
        debugLogger.error('[UsePlugins] Failed to toggle plugin:', err);
        error?.(t('error'), t('failedToTogglePlugin'));
        throw err;
      }
    },
    [t, success, error]
  );

  // Load plugins on mount
  useEffect(() => {
    fetchPlugins();
  }, [fetchPlugins]);

  return {
    loading,
    plugins,
    createPlugin,
    updatePlugin,
    deletePlugin,
    togglePlugin,
    fetchPlugins,
  };
};
