import React, { useState, useEffect } from 'react';
import { isUnconfirmed } from '../../../services/campaignResults';
import { failureText } from '../../../utils/failureText';
import { debugLogger } from '../../../utils/debug';
import { Search, Filter, ArrowUpDown, EyeIcon, CheckCircle, Clock } from 'lucide-react';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import { convertContactIdFromKey } from '../../../utils/common';
import { contactService } from '../../../services/contactService';
import whatsappService from '../../../services/whatsapp';
import Pagination from '../../../components/ui/Pagination';
import { formatDateTime } from '../../../utils/localFormat';
import { valueLabel } from '../../../utils/valueLabels';

/**
 * Contact Results Section Component
 * Handles display and interaction of campaign contact results
 */
const ContactResultsSection = ({ campaign, phoneSearch, setPhoneSearch, showFailedFirst, setShowFailedFirst, setContactResultsPage, t }) => {
  // Helper function to get acknowledgment status display
  const getAckStatusDisplay = (ackStatus) => {
    switch (ackStatus) {
      case 'read':
        return {
          label: valueLabel('ackStatus', ackStatus, t),
          className: 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-400',
          icon: CheckCircle
        };
      case 'delivered':
        return {
          label: valueLabel('ackStatus', ackStatus, t),
          className: 'bg-blue-100 text-blue-800 dark:bg-blue-900/20 dark:text-blue-400',
          icon: Clock
        };
      case 'sent':
        return {
          label: valueLabel('ackStatus', ackStatus, t),
          className: 'bg-gray-100 text-gray-800 dark:bg-gray-600 dark:text-gray-200',
          icon: null
        };
      case 'failed':
        return {
          label: valueLabel('ackStatus', ackStatus, t),
          className: 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-400',
          icon: null
        };
      default:
        return null;
    }
  };

  // Helper functions
  const getContactResultsMap = (campaign) => {
    const contactResultsMap = {};
    if (campaign.contactResults) {
      Object.entries(campaign.contactResults).forEach(([contactId, results]) => {
        contactResultsMap[contactId] = results;
      });
    }
    return contactResultsMap;
  };

  const handleSendMessage = async (contactId, messageId) => {
    try {
      // Use the contact ID to open chat
      debugLogger.log('Opening chat for contact:', contactId);

      // Call WhatsApp service to send request to wa-inject
      await whatsappService.request('OPEN_CHAT', { contactId, messageId });
    } catch (error) {
      debugLogger.error('Failed to open chat:', error);
    }
  };

  async function getPaginatedContactResults(campaign) {
    const contactResultsMap = getContactResultsMap(campaign);
    let allResults = [];

    // Flatten all results into a single array
    for (const [contactId, results] of Object.entries(contactResultsMap)) {

      const realContactId = convertContactIdFromKey(contactId);
      const contact = await contactService.get(realContactId);
      if (Array.isArray(results)) {
        results.forEach((result, index) => {
          allResults.push({
            ...result,
            contactId: realContactId ,
            contact,
            resultIndex: index,
            totalResults: results.length
          });
        });
      } else if (results) {
        allResults.push({
          ...results,
          contactId: realContactId,
          contact,
          resultIndex: 0,
          totalResults: 1
        });
      }
    }

    // Apply phone search filter
    if (phoneSearch.trim()) {
      allResults = allResults.filter(result =>
        result.contactId.includes(phoneSearch.trim())
      );
    }

    // Sort by failed first if enabled
    if (showFailedFirst) {
      allResults.sort((a, b) => {
        if (a.status === 'failed' && b.status !== 'failed') return -1;
        if (a.status !== 'failed' && b.status === 'failed') return 1;
        return 0;
      });
    }

    const campaignId = campaign.id;
    const currentPage = campaign.contactResultsPage || 1;
    const startIndex = (currentPage - 1) * 10;
    const endIndex = startIndex + 10;
    const paginatedResults = allResults.slice(startIndex, endIndex);

    return {
      items: paginatedResults,
      currentPage,
      totalPages: Math.ceil(allResults.length / 10),
      totalCount: allResults.length,
      isFiltered: phoneSearch.trim().length > 0,
      filteredCount: paginatedResults.length,
      originalTotal: Object.keys(contactResultsMap).length,
      messageCount: 1, // Simplified
      startItem: startIndex + 1,
      endItem: Math.min(endIndex, allResults.length),
      totalItems: allResults.length
    };
  }

  // State for contact results data
  const [contactResultsData, setContactResultsData] = useState({
    items: [],
    currentPage: 1,
    totalPages: 0,
    totalCount: 0,
    isFiltered: false,
    filteredCount: 0,
    originalTotal: 0,
    messageCount: 1,
    startItem: 0,
    endItem: 0,
    totalItems: 0
  });

  // Load contact results when component mounts or dependencies change
  useEffect(() => {
    const loadContactResults = async () => {
      try {
        const data = await getPaginatedContactResults(campaign);
        setContactResultsData(data);
      } catch (error) {
        debugLogger.error('Failed to load contact results:', error);
      }
    };

    loadContactResults();
  }, [campaign.id, campaign.contactResultsPage, phoneSearch, showFailedFirst]);

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h5 className="text-sm font-medium text-gray-900 dark:text-gray-100">
          {(() => {
            const contactResultsMap = getContactResultsMap(campaign);
            const totalResults = Object.values(contactResultsMap).reduce((sum, results) => sum + (Array.isArray(results) ? results.length : (results ? 1 : 0)), 0);
            const uniqueContacts = campaign.contactIds?.length || 0;
            return t('campaignResultsHeading', { contacts: uniqueContacts, results: totalResults });
          })()}
        </h5>
        <div className="flex items-center space-x-2">
          {/* Phone Search */}
          <div className="relative">
            <Search size={14} className="absolute left-2 top-1/2 transform -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder={t('searchPhone') || 'Search phone...'}
              value={phoneSearch}
              onChange={(e) => setPhoneSearch(e.target.value)}
              className="pl-8 pr-2 py-1 text-xs border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-500 w-32"
            />
          </div>

          {/* Sort Toggle */}
          <button
            onClick={() => setShowFailedFirst(!showFailedFirst)}
            className={`flex items-center space-x-1 px-2 py-1 text-xs rounded-md border transition-colors ${
              showFailedFirst
                ? 'bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border-red-200 dark:border-red-800'
                : 'bg-gray-50 dark:bg-gray-700 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-gray-600'
            }`}
            title={showFailedFirst ? (t('showFailedFirst') || 'Failed results first') : (t('showNormal') || 'Normal order')}
          >
            <ArrowUpDown size={12} />
            <span className="hidden sm:inline">
              {showFailedFirst ? (t('failedFirst') || 'Failed First') : (t('normal') || 'Normal')}
            </span>
          </button>
        </div>
      </div>

      <div className="space-y-2">
        {/* Filter Status */}
        {contactResultsData.isFiltered && (
          <div className="flex items-center justify-between text-xs p-2 bg-blue-50 dark:bg-blue-900/20 rounded-md">
            <span className="text-blue-600 dark:text-blue-400">
              <Filter size={12} className="inline mr-1" />
              {t('campaignResultsFiltered', { shown: contactResultsData.filteredCount, total: contactResultsData.originalTotal * contactResultsData.messageCount })}
            </span>
            {phoneSearch && (
              <span className="text-blue-500 dark:text-blue-500">
                "{phoneSearch}"
              </span>
            )}
          </div>
        )}

        {/* Results List */}
        <div className="overflow-y-auto space-y-1">
          {contactResultsData.items.map((result, idx) => (
            <div key={idx} className={`text-xs p-2 rounded transition-all ${
              result.status === 'failed'
                ? 'bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800'
                : 'bg-gray-50 dark:bg-gray-700'
            }`}>
              <div className="flex items-center justify-between mb-1">
                <span className="truncate flex-1 dark:text-gray-200">
                  {result.contact?.contactInfo ? GetDisplayNameFromContact(result.contact?.contactInfo) + ' (' + result.contact?.contactInfo?.phone + ')' : result.contactId}
                  {result.totalResults > 1 && (
                    <span className="ml-2 text-gray-500 dark:text-gray-400">
                      ({result.resultIndex + 1}/{result.totalResults})
                      {result.mediaIndex >= 0 ? ` [${t('mediaNumber', { number: result.mediaIndex + 1 })}]` : ` [${t('textMessageShort')}]`}
                    </span>
                  )}
                  {result.status === 'success' && (
                    <EyeIcon title={t('viewMessage')} size={14} className="inline ml-1 cursor-pointer" onClick={() => handleSendMessage(result.contactId, result.messageId)}/>
                  )}
                  {result.status === 'failed' && (
                    <span className="ml-2 text-red-600 dark:text-red-400">
                      {isUnconfirmed(result) ? t('sendUnconfirmed') : failureText(typeof result.error === 'string' ? result.error : result.error?.message, t)}
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  {/* Acknowledgment Status */}
                  {result.ackStatus && result.messageId && (() => {
                    const ackDisplay = getAckStatusDisplay(result.ackStatus);
                    if (ackDisplay) {
                      const AckIcon = ackDisplay.icon;
                      return (
                        <span className={`px-2 py-1 rounded-full text-xs font-medium flex items-center gap-1 ${ackDisplay.className}`}>
                          {AckIcon && <AckIcon size={10} />}
                          {ackDisplay.label}
                        </span>
                      );
                    }
                    return null;
                  })()}

                  {/* Send Status */}
                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                    result.status === 'success'
                      ? 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-400'
                      : result.status === 'failed'
                      ? 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-400'
                      : 'bg-gray-100 text-gray-800 dark:bg-gray-600 dark:text-gray-200'
                  }`}>
                    {valueLabel('sendStatus', result.status, t)}
                  </span>
                </div>
              </div>
              {result.sentAt && (
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  {formatDateTime(result.sentAt)}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Contact Results Pagination */}
        {contactResultsData.totalPages > 1 && (
          <div className="flex justify-center">
            <Pagination
              currentPage={contactResultsData.currentPage}
              totalPages={contactResultsData.totalPages}
              startItem={contactResultsData.startItem}
              endItem={contactResultsData.endItem}
              totalItems={contactResultsData.totalItems}
              onPageChange={(page) => setContactResultsPage(campaign.id, page)}
              onPrevPage={() => setContactResultsPage(campaign.id, Math.max(1, contactResultsData.currentPage - 1))}
              onNextPage={() => setContactResultsPage(campaign.id, Math.min(contactResultsData.totalPages, contactResultsData.currentPage + 1))}
              styleConfig={{}}
              showOnlyOnMultiplePages={false}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default ContactResultsSection;