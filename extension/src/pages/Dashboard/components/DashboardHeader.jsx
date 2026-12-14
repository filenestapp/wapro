import React from 'react';
import { Wifi, Smartphone } from 'lucide-react';
import { GetDisplayNameFromContact } from '../../../utils/functions';

const DashboardHeader = ({ t, currentUser }) => (
  <div className="mb-6">
    {/* Header Row: Title and User Info */}
    <div className="flex items-start justify-between gap-4">
      {/* Left: Dashboard Title */}
      <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">{t('dashboard')}</h1>

      {/* Right: User Info Card */}
      {currentUser ? (
        <div className="flex items-center space-x-2 p-3 bg-gradient-to-r from-wa-green/10 to-wa-green/5 rounded-lg border border-wa-green/20 flex-shrink-0">
          {currentUser.customData?.profilePicThumb || currentUser.contactInfo?.profilePicThumb ? (
            <img
              src={currentUser.customData?.profilePicThumb || currentUser.contactInfo?.profilePicThumb}
              alt={currentUser.name}
              className="w-10 h-10 rounded-full border-2 border-wa-green flex-shrink-0"
              onError={(e) => {
                e.target.style.display = 'none';
              }}
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-wa-green flex items-center justify-center flex-shrink-0">
              <span className="text-white text-sm font-semibold">
                {GetDisplayNameFromContact(currentUser)?.charAt(0)?.toUpperCase() || '?'}
              </span>
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center space-x-1.5">
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                {GetDisplayNameFromContact(currentUser)}
              </p>
              <Wifi size={14} className="text-green-500 flex-shrink-0" />
            </div>
            <div className="flex items-center space-x-1.5">
              <Smartphone size={12} className="text-gray-500 flex-shrink-0" />
              {currentUser.phone && (
                <span className="text-xs text-gray-600 dark:text-gray-400 truncate">+{currentUser.phone}</span>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="px-4 py-2 bg-gray-100 dark:bg-gray-800 rounded-lg">
          <p className="text-sm text-gray-600 dark:text-gray-400">{t('welcomeMessage')}</p>
        </div>
      )}
    </div>
  </div>
);

export default DashboardHeader;
