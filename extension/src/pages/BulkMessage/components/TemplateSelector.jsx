import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';
import { Users, Eye } from 'lucide-react';

/**
 * TemplateSelector Component
 * Campaign name and template selection
 */
const TemplateSelector = ({
  campaignName,
  selectedTemplate,
  messageTemplates,
  onCampaignNameChange,
  onTemplateSelect,
  onToggleContactSelector,
  showContactSelector
}) => {
  const { t } = useTranslation();

  return (
    <div className="mb-4">
      {/* Select Contacts Button - Top Right */}
      

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('campaignName')}
          </label>
          <input
            type="text"
            value={campaignName}
            onChange={(e) => onCampaignNameChange(e.target.value)}
            className="input-field"
            placeholder={t('enterCampaignName')}
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('template')}
          </label>
          <select
            value={selectedTemplate}
            onChange={(e) => onTemplateSelect(e.target.value)}
            className="input-field"
          >
            <option value="">{t('selectTemplate')}</option>
            {messageTemplates.map(template => (
              <option key={template.id} value={template.id}>
                {template.template}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
};

export default TemplateSelector;
