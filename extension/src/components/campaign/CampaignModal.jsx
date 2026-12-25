import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import CampaignCard from '../../pages/StatsHistory/components/CampaignCard';
import { campaignTitle } from '../../utils/valueLabels';
// import CampaignCard from './CampaignCard';

/**
 * Campaign Modal Component
 * Displays campaign details in a modal dialog
 */
const CampaignModal = ({ isOpen, onClose, campaign, onCancelScheduledCampaign }) => {
  const { t } = useTranslation();
  const [selectedCampaignForHistory, setSelectedCampaignForHistory] = useState(null);
  const [phoneSearch, setPhoneSearch] = useState('');
  const [showFailedFirst, setShowFailedFirst] = useState(true);

  // Reset state when modal opens/closes
  React.useEffect(() => {
    if (isOpen && campaign) {
      setSelectedCampaignForHistory(campaign.id);
      setPhoneSearch('');
      setShowFailedFirst(true);
    } else {
      setSelectedCampaignForHistory(null);
    }
  }, [isOpen, campaign]);

  const openImagePreview = (imageUrl) => {
    window.open(imageUrl, '_blank');
  };

  if (!isOpen || !campaign) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-auto bg-black bg-opacity-50">
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="relative w-full max-w-4xl max-h-[90vh] overflow-auto bg-white dark:bg-gray-800 rounded-lg shadow-xl">
          {/* Header */}
          <div className="sticky top-0 z-10 flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100">
              {campaignTitle(campaign, t)}
            </h2>
            <button
              onClick={onClose}
              className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700"
            >
              <X size={20} />
            </button>
          </div>

          {/* Campaign Card Content */}
          <div className="p-6">
            <CampaignCard
              campaign={campaign}
              selectedCampaignForHistory={selectedCampaignForHistory}
              setSelectedCampaignForHistory={setSelectedCampaignForHistory}
              phoneSearch={phoneSearch}
              setPhoneSearch={setPhoneSearch}
              showFailedFirst={showFailedFirst}
              setShowFailedFirst={setShowFailedFirst}
              setContactResultsPage={() => {}}
              openImagePreview={openImagePreview}
              onCancelScheduledCampaign={onCancelScheduledCampaign}
              t={t}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default CampaignModal;