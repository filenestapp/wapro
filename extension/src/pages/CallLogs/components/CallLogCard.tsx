import React from 'react';
import { Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Video, Clock, ShieldCheck } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';

const formatDate = (date?: Date) => {
  if (!date) return '-';
  try {
    return new Date(date).toLocaleString();
  } catch {
    return '-';
  }
};

interface Props {
  log: any;
  fromName: string;
  toName: string;
}

const CallLogCard: React.FC<Props> = ({ log, fromName, toName }) => {
  const { t } = useTranslation();
  const TypeIcon = log.isVideoCall ? Video : Phone;
  const DirectionIcon = log.fromMe ? PhoneOutgoing : PhoneIncoming;
  const isMissed = (log.callOutcome || '').toLowerCase() === 'missed';
  const OutcomeIcon = isMissed ? PhoneMissed : ShieldCheck;
  const outcome = log.callOutcome || '-';

  return (
    <div className="flex items-center justify-between rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-3 shadow-sm">
      <div className="flex items-center gap-3">
        <div className={`w-10 h-10 rounded-full flex items-center justify-center ${isMissed ? 'bg-red-50 text-red-700 dark:bg-red-900 dark:text-red-200' : 'bg-blue-50 text-blue-700 dark:bg-blue-900 dark:text-blue-200'}`}>
          <DirectionIcon size={18} />
        </div>
        <div className="flex flex-col">
          <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
            {fromName} <span className="text-gray-400">→</span> {toName}
          </div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {log.fromMe ? (t('outgoing') || 'Outgoing') : (t('incoming') || 'Incoming')}
          </div>
          <div className="flex items-center gap-2 mt-1 text-xs text-gray-600 dark:text-gray-300 flex-wrap">
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${isMissed ? 'bg-red-50 text-red-700 dark:bg-red-900 dark:text-red-200' : 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200'}`}>
              <OutcomeIcon size={12} />
              <span className={isMissed ? 'font-semibold' : ''}>{outcome}</span>
            </span>
            {log.callDuration !== undefined && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200">
                <Clock size={12} />
                {log.callDuration}s
              </span>
            )}
            {log.isCallLink && (
              <span className="text-blue-600 dark:text-blue-300">{t('callLink') || 'Call link'}</span>
            )}
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200">
              <TypeIcon size={12} />
              {log.isVideoCall ? (t('videoCall') || 'Video') : (t('voiceCall') || 'Voice')}
            </span>
          </div>
        </div>
      </div>
      <div className="text-right text-xs text-gray-500 dark:text-gray-400 max-w-[35%] break-all">
        {formatDate(log.timestamp)}
      </div>
    </div>
  );
};

export default CallLogCard;
