/**
 * PluginModal component - modal for creating/editing plugins
 */

import React, { useRef, useState } from 'react';
import { Upload, X, ChevronDown, Loader2 } from 'lucide-react';
import Modal from '../../../components/ui/Modal';
import IconPicker from '../../../components/IconPicker';
import PluginIcon from './PluginIcon';
import { uploadMediaFiles } from '../../../services/mediaService';
import { debugLogger } from '../../../utils/debug';

const PluginModal = ({
  t,
  isOpen,
  mode,
  plugin,
  setPlugin,
  onClose,
  onSubmit,
  isSubmitting,
  showIconPicker,
  setShowIconPicker,
  credentials,
  onOpenCredentialModal,
  showToast,
}) => {
  const fileInputRef = useRef(null);
  const [isUploading, setIsUploading] = useState(false);

  // Set default values for new plugins
  React.useEffect(() => {
    if (mode === 'create' && plugin) {
      const defaults = {
        position: plugin.position || 'below-name',
        scope: plugin.scope || 'individual',
        enabled: plugin.enabled !== undefined ? plugin.enabled : true,
      };
      // Only set defaults if not already set
      if (!plugin.position || !plugin.scope) {
        setPlugin({ ...plugin, ...defaults });
      }
    }
  }, [mode, plugin, setPlugin]);

  const handleIconSelect = (iconName) => {
    setPlugin({ ...plugin, icon: iconName });
    setShowIconPicker(false);
  };

  const handleFileUpload = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    // Check file size (max 100KB)
    if (file.size > 100 * 1024) {
      showToast.error(t('error'), t('iconFileSizeError') || 'Icon file size must be less than 100KB');
      return;
    }

    // Check file type
    if (!file.type.startsWith('image/')) {
      showToast.error(t('error'), t('iconFileTypeError') || 'Please select an image file');
      return;
    }

    try {
      setIsUploading(true);

      // Convert file to base64
      const reader = new FileReader();
      reader.onload = async (e) => {
        const base64 = e.target.result;

        try {
          // Upload to server using real upload API
          const uploadedMedia = await uploadMediaFiles({
            data: base64,
            type: file.type,
            name: `plugin-icon-${Date.now()}.${file.type.split('/')[1]}`,
            size: file.size
          });

          // Set the uploaded file URL as the icon
          setPlugin({ ...plugin, icon: uploadedMedia.url });
          debugLogger.log('[PluginModal] Icon uploaded successfully:', uploadedMedia.url);
          showToast.success(t('success'), 'Icon uploaded successfully');
        } catch (uploadError) {
          debugLogger.error('[PluginModal] Failed to upload icon:', uploadError);
          showToast.error(t('error'), 'Failed to upload icon. Please try again.');
        } finally {
          setIsUploading(false);
        }
      };

      reader.onerror = () => {
        debugLogger.error('[PluginModal] Failed to read file');
        setIsUploading(false);
        showToast.error(t('error'), 'Failed to read file. Please try again.');
      };

      reader.readAsDataURL(file);
    } catch (error) {
      debugLogger.error('[PluginModal] File upload error:', error);
      setIsUploading(false);
      showToast.error(t('error'), 'Failed to process file. Please try again.');
    }
  };

  const handleRemoveIcon = () => {
    setPlugin({ ...plugin, icon: 'Puzzle' });
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={mode === 'create' ? t('createPlugin') : t('editPlugin')}
      size="lg"
      footer={
        <div className="flex gap-3">
          <button
            onClick={onClose}
            disabled={isSubmitting}
            className="btn-secondary flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t('cancel')}
          </button>
          <button
            onClick={onSubmit}
            disabled={isSubmitting}
            className="btn-primary flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting
              ? (t('saving') || 'Saving...')
              : (mode === 'create' ? t('create') : t('save'))}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Icon and Name in one row */}
        <div className="flex gap-3">
          {/* Icon Picker and Upload */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('pluginIcon')}
            </label>
            <div className="flex items-center gap-2">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowIconPicker(!showIconPicker)}
                  className="p-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:border-wa-green transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  disabled={isUploading}
                >
                  {isUploading ? (
                    <Loader2 size={16} className="animate-spin text-wa-green" />
                  ) : (
                    <PluginIcon icon={plugin?.icon || 'Puzzle'} name={plugin?.name || 'P'} size={16} />
                  )}
                </button>
                {(plugin?.icon?.startsWith('data:image') || plugin?.icon?.startsWith('http')) && (
                  <button
                    type="button"
                    onClick={handleRemoveIcon}
                    className="absolute -top-2 -right-2 p-1 bg-red-500 text-white rounded-full hover:bg-red-600 transition-colors"
                    title={t('removeIcon') || 'Remove icon'}
                    disabled={isUploading}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="p-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                title={t('uploadIcon') || 'Upload icon'}
                disabled={isUploading}
              >
                {isUploading ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                className="hidden"
                disabled={isUploading}
              />
            </div>

            {/* Icon Picker Dropdown */}
            {showIconPicker && (
              <div className="absolute z-10 mt-1">
                <IconPicker
                  selectedIcon={plugin?.icon}
                  onSelectIcon={handleIconSelect}
                  onClose={() => setShowIconPicker(false)}
                  allowEmpty={false}
                />
              </div>
            )}
          </div>

          <div className="flex-1">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('pluginName')} *
            </label>
            <input
              type="text"
              value={plugin?.name || ''}
              onChange={(e) => setPlugin({ ...plugin, name: e.target.value })}
              placeholder={t('enterPluginName')}
              className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
            />
          </div>
        </div>

        {/* Webhook URL */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('webhookUrl')} *
          </label>
          <input
            type="url"
            value={plugin?.webhookUrl || ''}
            onChange={(e) => setPlugin({ ...plugin, webhookUrl: e.target.value })}
            placeholder="https://example.com/webhook"
            className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
          />
        </div>

        {/* Credential */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('credential')}
          </label>
          <div className="flex gap-2">
            <select
              value={plugin?.credentialId || ''}
              onChange={(e) => setPlugin({ ...plugin, credentialId: e.target.value || undefined })}
              className="flex-1 p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
            >
              <option value="">{t('none')}</option>
              {credentials?.map((cred) => (
                <option key={cred.id} value={cred.id}>
                  {cred.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onOpenCredentialModal}
              className="px-3 py-2 bg-wa-green text-white rounded-lg hover:bg-wa-green-dark transition-colors text-sm font-medium"
              title={t('createCredential') || 'Create credential'}
            >
              +
            </button>
          </div>
        </div>

        {/* Scope */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('pluginScope')}
          </label>
          <div className="flex gap-2">
            {[
              { value: 'all', label: t('scope_all') },
              { value: 'individual', label: t('scope_individual') },
              { value: 'group', label: t('scope_group') },
            ].map((scope) => (
              <button
                key={scope.value}
                type="button"
                onClick={() => setPlugin({ ...plugin, scope: scope.value })}
                className={`flex-1 px-3 py-2 rounded-lg border transition-colors ${
                  plugin?.scope === scope.value
                    ? 'bg-wa-green text-white border-wa-green'
                    : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:border-wa-green'
                }`}
              >
                {scope.label}
              </button>
            ))}
          </div>
        </div>

        {/* Position */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('pluginPosition')}
          </label>
          <div className="flex gap-2">
            {[
              { value: 'right-of-name', label: t('position_right-of-name') },
              { value: 'below-name', label: t('position_below-name') },
            ].map((position) => (
              <button
                key={position.value}
                type="button"
                onClick={() => setPlugin({ ...plugin, position: position.value })}
                className={`flex-1 px-3 py-2 rounded-lg border transition-colors ${
                  plugin?.position === position.value
                    ? 'bg-wa-green text-white border-wa-green'
                    : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:border-wa-green'
                }`}
              >
                {position.label}
              </button>
            ))}
          </div>
        </div>

        {/* Enabled */}
        <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
          <span className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('enabled')}</span>
          <button
            type="button"
            onClick={() => setPlugin({ ...plugin, enabled: !plugin?.enabled })}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
              plugin?.enabled ? 'bg-wa-green' : 'bg-gray-300 dark:bg-gray-600'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                plugin?.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default PluginModal;
