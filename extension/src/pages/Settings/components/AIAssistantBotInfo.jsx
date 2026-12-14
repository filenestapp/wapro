import React, { useState, useEffect } from 'react';
import { settingService } from '../../../services/settingService';
import SettingSection from './SettingSection';
import SettingRow from './SettingRow';
import { useNotification } from '../../../contexts/NotificationContext';

const AIAssistantBotInfo = ({ t }) => {
  const { showAlert } = useNotification();
  const [botInfo, setBotInfo] = useState({
    role: '',
    workContent: '',
    additionalInfo: ''
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Load bot info on mount
  useEffect(() => {
    const loadBotInfo = async () => {
      try {
        setLoading(true);
        const savedBotInfo = await settingService.get('aiAssistantBotInfo');
        if (savedBotInfo) {
          setBotInfo({
            role: savedBotInfo.role || '',
            workContent: savedBotInfo.workContent || '',
            additionalInfo: savedBotInfo.additionalInfo || ''
          });
        }
      } catch (error) {
        console.error('Failed to load bot info:', error);
      } finally {
        setLoading(false);
      }
    };

    loadBotInfo();
  }, []);

  const handleSave = async () => {
    try {
      setSaving(true);

      // Validate required fields
      if (!botInfo.role.trim() || !botInfo.workContent.trim()) {
        showAlert({
          title: t('validationError') || 'Validation Error',
          message: t('aiAssistantBotInfoRequired') || 'Please fill in role and work content',
          type: 'error',
          duration: 3000
        });
        return;
      }

      // Save to settings
      await settingService.set('aiAssistantBotInfo', {
        role: botInfo.role.trim(),
        workContent: botInfo.workContent.trim(),
        additionalInfo: botInfo.additionalInfo.trim()
      });

      showAlert({
        title: t('success') || 'Success',
        message: t('saved') || 'Settings saved',
        type: 'success',
        duration: 2000
      });
    } catch (error) {
      console.error('Failed to save bot info:', error);
      showAlert({
        title: t('error') || 'Error',
        message: t('saveFailed') || 'Failed to save settings',
        type: 'error',
        duration: 3000
      });
    } finally {
      setSaving(false);
    }
  };

  const handleChange = (field, value) => {
    setBotInfo(prev => ({
      ...prev,
      [field]: value
    }));
  };

  if (loading) {
    return (
      <SettingSection title={t('aiAssistantBotInfo') || 'AI Assistant Bot Information'} description={t('aiAssistantBotInfoDescription') || 'Configure the AI assistant role and constraints'}>
        <div className="flex items-center justify-center py-8">
          <div className="animate-spin w-6 h-6 border-2 border-wa-green border-t-transparent rounded-full"></div>
        </div>
      </SettingSection>
    );
  }

  return (
    <SettingSection title={t('aiAssistantBotInfo') || 'AI Assistant Bot Information'} description={t('aiAssistantBotInfoDescription') || 'Configure the AI assistant role and constraints'}>
      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('aiAssistantRole') || 'Role'} <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            value={botInfo.role}
            onChange={(e) => handleChange('role', e.target.value)}
            placeholder={t('aiAssistantRolePlaceholder') || 'e.g., Customer Service Representative'}
            className="input-field w-full"
            maxLength={200}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {t('aiAssistantRoleDescription') || 'Define the AI assistant\'s primary role'}
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('aiAssistantWorkContent') || 'Work Content'} <span className="text-red-500">*</span>
          </label>
          <textarea
            value={botInfo.workContent}
            onChange={(e) => handleChange('workContent', e.target.value)}
            placeholder={t('aiAssistantWorkContentPlaceholder') || 'e.g., E-commerce support, order inquiries, product information'}
            className="input-field w-full"
            rows={3}
            maxLength={1000}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {t('aiAssistantWorkContentDescription') || 'Describe the domain or area the AI assistant handles'}
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('aiAssistantAdditionalInfo') || 'Additional Information'}
          </label>
          <textarea
            value={botInfo.additionalInfo}
            onChange={(e) => handleChange('additionalInfo', e.target.value)}
            placeholder={t('aiAssistantAdditionalInfoPlaceholder') || 'Optional additional constraints or guidelines'}
            className="input-field w-full"
            rows={3}
            maxLength={1000}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {t('aiAssistantAdditionalInfoDescription') || 'Optional: Add any additional context or constraints'}
          </p>
        </div>

        <div className="flex justify-end pt-2">
          <button
            onClick={handleSave}
            disabled={saving}
            className="bg-wa-green hover:bg-green-600 disabled:bg-gray-400 text-white px-4 py-2 rounded-lg transition-colors"
          >
            {saving ? (t('saving') || 'Saving...') : (t('save') || 'Save')}
          </button>
        </div>
      </div>
    </SettingSection>
  );
};

export default AIAssistantBotInfo;
