/**
 * Plugins page - manages plugin configuration
 */

import React, { useRef, useState } from 'react';
import { debugLogger } from '../../utils/debug';
import { useTranslation } from '../../hooks/useTranslation';
import { useToast } from '../../hooks/useToast';
import ToastContainer from '../../components/ui/ToastContainer';
import Confirm from '../../components/ui/Confirm';
import PluginHeader from './components/PluginHeader';
import PluginList from './components/PluginList';
import PluginModal from './components/PluginModal';
import CredentialModal from '../Workflows/components/CredentialModal';
import { usePlugins } from './hooks/usePlugins';
import { useCredentialManager } from '../Workflows/hooks/useCredentialManager';
import { Download, Upload } from 'lucide-react';
import TransferFormatModal from '../../components/ui/TransferFormatModal';
import {
  exportRecords,
  normalizeField,
  parseBoolean,
  readCsvFile,
  readJsonFile,
} from '../../utils/configTransfer';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';

const Plugins = () => {
  const { t } = useTranslation();
  const { toasts, hideToast, success, error, warning } = useToast();
  const { hasOperation } = useExtensionPermissions();
  const canCreatePlugin = hasOperation('plugins:create');
  const canUpdatePlugin = hasOperation('plugins:update');
  const canDeletePlugin = hasOperation('plugins:delete');

  const pluginsHook = usePlugins(t, { success, error, warning });
  const credentialHook = useCredentialManager(t, { success, error, warning });

  const [confirmDialog, setConfirmDialog] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
    type: 'warning',
    confirmText: t('confirm'),
    cancelText: t('cancel'),
  });

  const [showPluginModal, setShowPluginModal] = useState(false);
  const [pluginModalMode, setPluginModalMode] = useState('create');
  const [currentPlugin, setCurrentPlugin] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [transferDialog, setTransferDialog] = useState({ isOpen: false, mode: 'export' });
  const [selectedImportFormat, setSelectedImportFormat] = useState('json');
  const importInputRef = useRef(null);

  const { loading, plugins, createPlugin, updatePlugin, deletePlugin, togglePlugin } = pluginsHook;

  const {
    credentials,
    showCredentialModal,
    setShowCredentialModal,
    credentialFormData,
    setCredentialFormData,
    createCredential,
    resetCredentialForm,
  } = credentialHook;

  const openCreateModal = () => {
    if (!canCreatePlugin) {
      warning(t('warning'), 'No permission');
      return;
    }
    setPluginModalMode('create');
    setCurrentPlugin({
      name: '',
      icon: 'Puzzle',
      webhookUrl: '',
      credentialId: '',
      scope: 'individual',
      position: 'below-name',
      enabled: true,
    });
    setShowPluginModal(true);
  };

  const openEditModal = (plugin) => {
    if (!canUpdatePlugin) {
      warning(t('warning'), 'No permission');
      return;
    }
    setPluginModalMode('edit');
    setCurrentPlugin({ ...plugin });
    setShowPluginModal(true);
  };

  const closePluginModal = () => {
    setShowPluginModal(false);
    setCurrentPlugin(null);
    setShowIconPicker(false);
  };

  const handleSubmit = async () => {
    if (pluginModalMode === 'create' && !canCreatePlugin) {
      warning(t('warning'), 'No permission');
      return;
    }
    if (pluginModalMode === 'edit' && !canUpdatePlugin) {
      warning(t('warning'), 'No permission');
      return;
    }
    try {
      setIsSubmitting(true);

      const pluginData = {
        name: currentPlugin.name,
        icon: currentPlugin.icon,
        webhookUrl: currentPlugin.webhookUrl,
        credentialId: currentPlugin.credentialId,
        scope: currentPlugin.scope,
        position: currentPlugin.position,
        enabled: currentPlugin.enabled,
      };

      if (pluginModalMode === 'create') {
        await createPlugin(pluginData);
      } else {
        await updatePlugin(currentPlugin.id, pluginData);
      }

      closePluginModal();
    } catch (err) {
      debugLogger.error('[Plugins] Failed to submit plugin:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeletePlugin = (id) => {
    if (!canDeletePlugin) {
      warning(t('warning'), 'No permission');
      return;
    }
    setConfirmDialog({
      isOpen: true,
      title: t('deletePlugin'),
      message: t('confirmDeletePlugin'),
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel'),
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        await deletePlugin(id);
      },
    });
  };

  const handleCredentialModalClose = () => {
    setShowCredentialModal(false);
    resetCredentialForm();
  };

  const handleCredentialCreate = async () => {
    const newCredential = await createCredential();
    if (newCredential) {
      setCurrentPlugin(prev => ({ ...prev, credentialId: newCredential.id }));
    }
  };

  // Export plugins
  const handleExportPlugins = async (format = 'json') => {
    try {
      if (plugins.length === 0) {
        warning(t('warning'), t('noPluginsYet'));
        return;
      }

      // Include full credential information for each plugin
      const pluginsWithCredentials = await Promise.all(
        plugins.map(async (plugin) => {
          let credentialData = null;

          if (plugin.credentialId) {
            // Find the credential from the credentials list
            const credential = credentials.find(c => c.id === plugin.credentialId);
            if (credential) {
              credentialData = {
                id: credential.id,
                name: credential.name,
                type: credential.type,
                // Include sensitive data based on type
                ...(credential.type === 'bearer' && { token: credential.token }),
                ...(credential.type === 'basic' && {
                  username: credential.username,
                  password: credential.password
                }),
                ...(credential.type === 'apiKey' && {
                  apiKeyName: credential.apiKeyName,
                  apiKeyValue: credential.apiKeyValue,
                  apiKeyLocation: credential.apiKeyLocation
                }),
              };
            }
          }

          return {
            id: plugin.id,
            name: plugin.name,
            icon: plugin.icon,
            webhookUrl: plugin.webhookUrl,
            credentialId: plugin.credentialId || '',
            scope: plugin.scope,
            position: plugin.position,
            enabled: plugin.enabled,
            credential: credentialData,
          };
        })
      );

      exportRecords({
        format,
        rows: pluginsWithCredentials,
        columns: [
          { key: 'id', header: 'id' },
          { key: 'name', header: 'name' },
          { key: 'icon', header: 'icon' },
          { key: 'webhookUrl', header: 'webhookUrl' },
          { key: 'credentialId', header: 'credentialId' },
          { key: 'scope', header: 'scope' },
          { key: 'position', header: 'position' },
          { key: 'enabled', header: 'enabled' },
        ],
        filenameBase: 'wa-plus-plugins',
      });

      success(t('success'), t('pluginsExported'));
    } catch (err) {
      debugLogger.error('[Plugins] Failed to export plugins:', err);
      error(t('error'), t('failedToExportPlugins'));
    }
  };

  // Import plugins
  const handleImportPlugins = async (event) => {
    if (!canCreatePlugin && !canUpdatePlugin) {
      event.target.value = '';
      warning(t('warning'), 'No permission');
      return;
    }
    const file = event.target.files[0];
    if (!file) return;

    try {
      const importedPlugins = selectedImportFormat === 'csv'
        ? await readCsvFile(file)
        : await readJsonFile(file);

      if (!Array.isArray(importedPlugins)) {
        error(t('error'), t('invalidPluginFile'));
        event.target.value = '';
        return;
      }

      event.target.value = '';

      const normalizedPlugins = importedPlugins
        .map((plugin) => ({
          ...plugin,
          id: normalizeField(plugin, ['id', 'ID']) || undefined,
          name: normalizeField(plugin, ['name', 'Name']) || '',
          icon: normalizeField(plugin, ['icon', 'Icon']) || 'Puzzle',
          webhookUrl: normalizeField(plugin, ['webhookUrl', 'Webhook URL']) || '',
          credentialId: normalizeField(plugin, ['credentialId', 'Credential ID']) || '',
          scope: normalizeField(plugin, ['scope', 'Scope']) || 'individual',
          position: normalizeField(plugin, ['position', 'Position']) || 'below-name',
          enabled: parseBoolean(normalizeField(plugin, ['enabled', 'Enabled']), true),
        }))
        .filter((plugin) => plugin.name && plugin.webhookUrl);

      if (normalizedPlugins.length === 0) {
        error(t('error'), t('invalidPluginFile'));
        return;
      }

      setConfirmDialog({
        isOpen: true,
        title: t('importPlugins'),
        message: t('confirmImportPlugins').replace('{count}', normalizedPlugins.length),
        type: 'warning',
        confirmText: t('import'),
        cancelText: t('cancel'),
        onConfirm: async () => {
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));

          let importedCount = 0;
          let credentialCount = 0;
          let skippedCount = 0;

          for (const importedPlugin of normalizedPlugins) {
            try {
              const existingPlugin = plugins.find(
                p => p.name === importedPlugin.name &&
                      p.webhookUrl === importedPlugin.webhookUrl
              );

              if (existingPlugin) {
                debugLogger.log('[Plugins] Skipping duplicate plugin:', importedPlugin.name);
                skippedCount++;
                continue;
              }

              let credentialId = importedPlugin.credentialId;

              if (selectedImportFormat === 'json' && importedPlugin.credential) {
                const existingCred = credentials.find(
                  c => c.name === importedPlugin.credential.name
                );

                if (existingCred) {
                  credentialId = existingCred.id;
                } else {
                  const newCred = await createCredentialFromImport(importedPlugin.credential);
                  if (newCred) {
                    credentialId = newCred.id;
                    credentialCount++;
                  }
                }
              }

              await createPlugin({
                name: importedPlugin.name,
                icon: importedPlugin.icon || 'Puzzle',
                webhookUrl: importedPlugin.webhookUrl,
                credentialId: credentialId || '',
                scope: importedPlugin.scope || 'individual',
                position: importedPlugin.position || 'below-name',
                enabled: importedPlugin.enabled ?? true,
              });

              importedCount++;
            } catch (err) {
              debugLogger.error('[Plugins] Failed to import plugin:', importedPlugin.name, err);
            }
          }

          success(t('success'), t('pluginsImported').replace('{count}', importedCount));
          if (skippedCount > 0) {
            warning(t('warning'), t('pluginsSkipped').replace('{count}', skippedCount));
          }
          if (credentialCount > 0) {
            success(t('success'), t('credentialsImported').replace('{count}', credentialCount));
          }
        }
      });
    } catch (err) {
      debugLogger.error('[Plugins] Failed to parse plugin file:', err);
      error(t('error'), t('invalidPluginFile'));
      event.target.value = '';
    }
  };

  const openTransferDialog = (mode) => {
    setTransferDialog({ isOpen: true, mode });
  };

  const closeTransferDialog = () => {
    setTransferDialog({ isOpen: false, mode: 'export' });
  };

  const handleTransferFormatSelect = (format) => {
    if (transferDialog.mode === 'export') {
      closeTransferDialog();
      void handleExportPlugins(format);
      return;
    }

    setSelectedImportFormat(format);
    closeTransferDialog();
    if (importInputRef.current) {
      importInputRef.current.value = '';
      importInputRef.current.click();
    }
  };

  // Helper function to create credential from import
  const createCredentialFromImport = async (credentialData) => {
    try {
      const credData = {
        name: credentialData.name,
        type: credentialData.type,
      };

      if (credentialData.type === 'bearer') {
        credData.token = credentialData.token;
      } else if (credentialData.type === 'basic') {
        credData.username = credentialData.username;
        credData.password = credentialData.password;
      } else if (credentialData.type === 'apiKey') {
        credData.apiKeyName = credentialData.apiKeyName;
        credData.apiKeyValue = credentialData.apiKeyValue;
        credData.apiKeyLocation = credentialData.apiKeyLocation || 'header';
      }

      const newCred = await createCredential(credData);
      return newCred;
    } catch (err) {
      debugLogger.error('[Plugins] Failed to create credential from import:', err);
      return null;
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-2 border-wa-green border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className="theme-grape flex-1 overflow-y-auto bg-[#FAF9FF] p-6 dark:bg-gray-900">
      <PluginHeader
        title={t('plugins')}
        description={t('pluginsDescription')}
        canAddPlugin={canCreatePlugin}
        onAddPlugin={openCreateModal}
        t={t}
      />

      {/* Action Bar */}
      <div className="mb-6 flex items-center justify-between gap-4">
        {/* Search Bar */}
        <div className="relative flex-1">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full px-4 py-2 pl-10 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent placeholder-gray-500 dark:placeholder-gray-400"
            placeholder={t('searchPlugins')}
          />
          <svg
            className="w-5 h-5 absolute left-3 top-2.5 text-gray-400 dark:text-gray-500"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>
        </div>

        {/* Import/Export Buttons */}
        <div className="flex items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept={selectedImportFormat === 'csv' ? '.csv,text/csv' : '.json,application/json'}
            onChange={handleImportPlugins}
            className="hidden"
          />
          <button
            onClick={() => openTransferDialog('export')}
            disabled={plugins.length === 0}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            title={t('exportPlugins')}
          >
            <Download size={16} />
            <span className="hidden sm:inline">{t('export')}</span>
          </button>
          <button
            onClick={() => openTransferDialog('import')}
            disabled={!canCreatePlugin && !canUpdatePlugin}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
          >
            <Upload size={16} />
            <span className="hidden sm:inline">{t('import')}</span>
          </button>
        </div>
      </div>

      {/* Plugin List */}
      <div className="max-w-6xl">
        <PluginList
          t={t}
          plugins={plugins}
          searchTerm={searchTerm}
          onEditPlugin={openEditModal}
          onDeletePlugin={handleDeletePlugin}
          onTogglePlugin={togglePlugin}
          canUpdate={canUpdatePlugin}
          canDelete={canDeletePlugin}
        />
      </div>

      <ToastContainer toasts={toasts} onHideToast={hideToast} />

      <Confirm
        isOpen={confirmDialog.isOpen}
        onClose={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={confirmDialog.onConfirm}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmText={confirmDialog.confirmText}
        cancelText={confirmDialog.cancelText}
        type={confirmDialog.type}
      />

      <PluginModal
        t={t}
        isOpen={showPluginModal}
        mode={pluginModalMode}
        plugin={currentPlugin}
        setPlugin={setCurrentPlugin}
        onClose={closePluginModal}
        onSubmit={handleSubmit}
        isSubmitting={isSubmitting}
        showIconPicker={showIconPicker}
        setShowIconPicker={setShowIconPicker}
        credentials={credentials}
        onOpenCredentialModal={() => setShowCredentialModal(true)}
        showToast={{ success, error }}
      />

      <CredentialModal
        t={t}
        isOpen={showCredentialModal}
        onClose={handleCredentialModalClose}
        onSubmit={handleCredentialCreate}
        credentialFormData={credentialFormData}
        setCredentialFormData={setCredentialFormData}
      />

      <TransferFormatModal
        isOpen={transferDialog.isOpen}
        mode={transferDialog.mode}
        title={transferDialog.mode === 'export' ? (t('export') || 'Export') : (t('import') || 'Import')}
        description={transferDialog.mode === 'export'
          ? 'Choose the format to export plugins.'
          : 'Choose the format of the plugin file you want to import.'}
        onClose={closeTransferDialog}
        onSelect={handleTransferFormatSelect}
      />
    </div>
  );
};

export default Plugins;
