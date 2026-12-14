import React from 'react';
import { WifiOff } from 'lucide-react';

const ConnectionStatus = ({ t, whatsappConnected }) => {
  if (whatsappConnected === null) {
    return (
      <div className="card mb-6 border-l-4 border-blue-500 bg-blue-50 dark:bg-blue-900/20">
        <div className="flex items-center">
          <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-500 mr-3" />
          <div>
            <h3 className="font-medium text-gray-900 dark:text-gray-100">{t('connectionStatus')}</h3>
            <p className="text-sm text-blue-600 dark:text-blue-400">{t('checkingConnection') || 'Checking connection...'}</p>
          </div>
        </div>
      </div>
    );
  }

  if (whatsappConnected === false) {
    return (
      <div className="card mb-6 border-l-4 border-red-500 bg-red-50 dark:bg-red-900/20">
        <div className="flex items-center w-full">
          <WifiOff size={20} className="text-red-500 mr-3" />
          <div>
            <h3 className="font-medium text-gray-900 dark:text-gray-100">{t('connectionStatus')}</h3>
            <p className="text-sm text-red-600 dark:text-red-400">{t('disconnected')}</p>
          </div>
          <button onClick={() => (window.location.href = 'https://web.whatsapp.com')} className="ml-auto btn-primary">
            {t('openWhatsappWeb')}
          </button>
        </div>
      </div>
    );
  }

  return null;
};

export default ConnectionStatus;
