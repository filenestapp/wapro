import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { AlertTriangle, RefreshCw, X, CheckCircle, Clock, Users } from 'lucide-react';
import { useSendingProtection } from '../hooks/useSendingProtection';
import { campaignService } from '../../../services/campaignService';

const SendingRecoveryDialog = ({ onRecover, onDismiss, t }) => {
  const [recoveryData, setRecoveryData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [recovering, setRecovering] = useState(false);
  const { checkForInterruptedSending, clearSendingState } = useSendingProtection(false, null, null);

  useEffect(() => {
    checkRecoveryStatus();
  }, []);

  const checkRecoveryStatus = async () => {
    try {
      const data = await checkForInterruptedSending();
      setRecoveryData(data);
    } catch (error) {
      debugLogger.error('Failed to check recovery status:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleRecover = async () => {
    if (!recoveryData?.campaign) return;

    setRecovering(true);
    try {
      await onRecover(recoveryData.campaign);
      clearSendingState();
    } catch (error) {
      debugLogger.error('Recovery failed:', error);
    } finally {
      setRecovering(false);
    }
  };

  const handleDismiss = () => {
    clearSendingState();
    onDismiss();
  };

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4">
          <div className="flex items-center justify-center">
            <RefreshCw className="animate-spin text-blue-600" size={24} />
            <span className="ml-2 text-gray-700">{t('loading') || 'Loading...'}</span>
          </div>
        </div>
      </div>
    );
  }

  if (!recoveryData || !recoveryData.campaign) {
    return null;
  }

  const { campaign, savedState } = recoveryData;
  const progress = savedState?.sendingProgress || {};
  const { total = 0, sent = 0, success = 0, failed = 0 } = progress;
  const remaining = total - sent;
  const completionRate = total > 0 ? Math.round((sent / total) * 100) : 0;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg p-6 max-w-lg w-full mx-4">
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center">
            <AlertTriangle className="text-yellow-500 mr-3" size={24} />
            <h3 className="text-lg font-semibold text-gray-900">
              {t('interruptedSendingDetected') || 'Interrupted Sending Detected'}
            </h3>
          </div>
          <button
            onClick={handleDismiss}
            className="text-gray-400 hover:text-gray-600 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-4">
          <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
            <p className="text-sm text-yellow-800">
              {t('sendingInterruptedMessage') || 'A previous sending session was interrupted. You have the option to resume or dismiss this alert.'}
            </p>
          </div>

          <div className="bg-gray-50 rounded-lg p-4">
            <h4 className="font-medium text-gray-900 mb-3">
              {t('campaignDetails') || 'Campaign Details'}
            </h4>

            <div className="space-y-2 text-sm">
              <div className="flex items-center">
                <span className="text-gray-600 w-20">{t('name') || 'Name'}:</span>
                <span className="font-medium text-gray-900 truncate ml-2">{campaign.name}</span>
              </div>

              <div className="flex items-center">
                <span className="text-gray-600 w-20">{t('status') || 'Status'}:</span>
                <span className={`ml-2 px-2 py-1 rounded text-xs font-medium ${
                  campaign.status === 'paused'
                    ? 'bg-yellow-100 text-yellow-800'
                    : 'bg-blue-100 text-blue-800'
                }`}>
                  {campaign.status}
                </span>
              </div>

              <div className="flex items-center">
                <Clock size={16} className="text-gray-400 mr-1" />
                <span className="text-gray-600 text-xs">
                  {t('lastActivity') || 'Last activity'}: {
                    new Date(savedState?.lastSaved || campaign.updatedAt).toLocaleString()
                  }
                </span>
              </div>
            </div>
          </div>

          <div className="bg-gray-50 rounded-lg p-4">
            <h4 className="font-medium text-gray-900 mb-3">
              {t('sendingProgress') || 'Sending Progress'}
            </h4>

            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <div className="flex items-center">
                  <Users size={16} className="text-gray-400 mr-1" />
                  <span className="text-gray-600">
                    {sent} / {total} {t('contacts') || 'contacts'}
                  </span>
                </div>
                <span className="font-medium text-gray-900">{completionRate}%</span>
              </div>

              <div className="w-full bg-gray-200 rounded-full h-2">
                <div
                  className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${completionRate}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-4 text-sm">
                <div className="flex items-center">
                  <CheckCircle size={16} className="text-green-500 mr-1" />
                  <span className="text-gray-600">
                    {success} {t('successful') || 'successful'}
                  </span>
                </div>
                <div className="flex items-center">
                  <AlertTriangle size={16} className="text-red-500 mr-1" />
                  <span className="text-gray-600">
                    {failed} {t('failed') || 'failed'}
                  </span>
                </div>
              </div>

              {remaining > 0 && (
                <div className="text-sm text-blue-600 font-medium">
                  {remaining} {t('remainingContacts') || 'contacts remaining'}
                </div>
              )}
            </div>
          </div>

          {campaign.status === 'paused' && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
              <p className="text-sm text-blue-800">
                {t('campaignPausedCanResume') || 'This campaign was paused and can be resumed.'}
              </p>
            </div>
          )}
        </div>

        <div className="flex gap-3 mt-6">
          {campaign.status === 'paused' ? (
            <>
              <button
                onClick={handleRecover}
                disabled={recovering}
                className="flex-1 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
              >
                {recovering ? (
                  <>
                    <RefreshCw className="animate-spin mr-2" size={16} />
                    {t('recovering') || 'Recovering...'}
                  </>
                ) : (
                  <>
                    <RefreshCw className="mr-2" size={16} />
                    {t('resumeCampaign') || 'Resume Campaign'}
                  </>
                )}
              </button>

              <button
                onClick={handleDismiss}
                className="flex-1 bg-gray-100 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-200 transition-colors"
              >
                {t('dismiss') || 'Dismiss'}
              </button>
            </>
          ) : (
            <button
              onClick={handleDismiss}
              className="w-full bg-gray-100 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-200 transition-colors"
            >
              {t('understood') || 'Understood'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default SendingRecoveryDialog;