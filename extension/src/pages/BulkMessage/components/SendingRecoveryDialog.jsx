import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { AlertTriangle, RefreshCw, X, CheckCircle, Clock, Users } from 'lucide-react';
import { useSendingProtection } from '../hooks/useSendingProtection';
import { campaignService } from '../../../services/campaignService';
import { campaignTitle } from '../../../utils/valueLabels';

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
        <div className="bg-white dark:bg-gray-800 border border-[#E8E6F2] dark:border-gray-700 rounded-2xl shadow-xl p-6 max-w-md w-full mx-4">
          <div className="flex items-center justify-center">
            <RefreshCw className="animate-spin text-wa-green" size={24} />
            <span className="ml-2 text-gray-700 dark:text-gray-200">{t('loading') || 'Loading...'}</span>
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
      <div className="bg-white dark:bg-gray-800 border border-[#E8E6F2] dark:border-gray-700 rounded-2xl shadow-xl p-6 max-w-lg w-full mx-4">
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center">
            <AlertTriangle className="text-yellow-500 mr-3" size={24} />
            <h3 className="text-lg font-semibold text-[#16132B] dark:text-gray-100">
              {t('interruptedSendingDetected') || 'Interrupted Sending Detected'}
            </h3>
          </div>
          <button
            onClick={handleDismiss}
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-4">
          <div className="bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-700/40 rounded-xl p-4">
            <p className="text-sm text-yellow-800 dark:text-yellow-200">
              {t('sendingInterruptedMessage') || 'A previous sending session was interrupted. You have the option to resume or dismiss this alert.'}
            </p>
          </div>

          <div className="bg-[#FAF9FF] dark:bg-gray-900/60 border border-[#E8E6F2] dark:border-gray-700 rounded-xl p-4">
            <h4 className="font-medium text-[#16132B] dark:text-gray-100 mb-3">
              {t('campaignDetails') || 'Campaign Details'}
            </h4>

            <div className="space-y-2 text-sm">
              <div className="flex items-center">
                <span className="text-[#46435C] dark:text-gray-400 w-20">{t('name') || 'Name'}:</span>
                <span className="font-medium text-[#16132B] dark:text-gray-100 truncate ml-2">{campaignTitle(campaign, t)}</span>
              </div>

              <div className="flex items-center">
                <span className="text-[#46435C] dark:text-gray-400 w-20">{t('status') || 'Status'}:</span>
                <span className={`ml-2 px-2 py-1 rounded text-xs font-medium ${
                  campaign.status === 'paused'
                    ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300'
                    : 'bg-[#F3F0FF] text-[#5B3BEA] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
                }`}>
                  {campaign.status}
                </span>
              </div>

              <div className="flex items-center">
                <Clock size={16} className="text-gray-400 mr-1" />
                <span className="text-[#6B6882] dark:text-gray-400 text-xs">
                  {t('lastActivity') || 'Last activity'}: {
                    new Date(savedState?.lastSaved || campaign.updatedAt).toLocaleString()
                  }
                </span>
              </div>
            </div>
          </div>

          <div className="bg-[#FAF9FF] dark:bg-gray-900/60 border border-[#E8E6F2] dark:border-gray-700 rounded-xl p-4">
            <h4 className="font-medium text-[#16132B] dark:text-gray-100 mb-3">
              {t('sendingProgress') || 'Sending Progress'}
            </h4>

            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <div className="flex items-center">
                  <Users size={16} className="text-gray-400 mr-1" />
                  <span className="text-[#46435C] dark:text-gray-300">
                    {sent} / {total} {t('contacts') || 'contacts'}
                  </span>
                </div>
                <span className="font-medium text-[#16132B] dark:text-gray-100 tabular-nums">{completionRate}%</span>
              </div>

              <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
                <div
                  className="bg-wa-green h-2 rounded-full transition-all duration-300"
                  style={{ width: `${completionRate}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-4 text-sm">
                <div className="flex items-center">
                  <CheckCircle size={16} className="text-green-500 mr-1" />
                  <span className="text-[#46435C] dark:text-gray-300">
                    {success} {t('successful') || 'successful'}
                  </span>
                </div>
                <div className="flex items-center">
                  <AlertTriangle size={16} className="text-red-500 mr-1" />
                  <span className="text-[#46435C] dark:text-gray-300">
                    {failed} {t('failed') || 'failed'}
                  </span>
                </div>
              </div>

              {remaining > 0 && (
                <div className="text-sm text-wa-green dark:text-[#B9A8FF] font-medium">
                  {remaining} {t('remainingContacts') || 'contacts remaining'}
                </div>
              )}
            </div>
          </div>

          {campaign.status === 'paused' && (
            <div className="bg-[#F3F0FF] dark:bg-[#7C63F7]/15 border border-[#E8E6F2] dark:border-[#7C63F7]/30 rounded-xl p-3">
              <p className="text-sm text-[#16132B] dark:text-[#B9A8FF]">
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
                className="flex-1 bg-wa-green text-white px-4 py-2 rounded-lg hover:bg-wa-green-dark transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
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
                className="flex-1 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 px-4 py-2 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
              >
                {t('dismiss') || 'Dismiss'}
              </button>
            </>
          ) : (
            <button
              onClick={handleDismiss}
              className="w-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 px-4 py-2 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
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