import React from 'react';
import { PhoneIncoming, PhoneMissed, PhoneOutgoing, Video } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { formatCallDuration, outcomeKey } from '../utils/callFormat';
import { formatDateTime } from '../../../utils/localFormat';

const formatTime = (date?: Date) => {
  if (!date) return '';
  const value = new Date(date);
  return Number.isNaN(value.getTime()) ? '' : formatDateTime(value, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

interface Props {
  log: any;
  /** The other person on the call. */
  name: string;
  outgoing: boolean;
}

/** One call as a list row: who, what kind of call, how it ended, and when. */
const CallLogCard: React.FC<Props> = ({ log, name, outgoing }) => {
  const { t } = useTranslation();
  const isMissed = (log.callOutcome || '').toLowerCase() === 'missed';
  const Icon = isMissed ? PhoneMissed : outgoing ? PhoneOutgoing : PhoneIncoming;
  const kind = log.isVideoCall ? t('clVideo') : t('clVoice');
  const direction = outgoing ? t('clOutgoing', { kind }) : t('clIncoming', { kind });
  const key = outcomeKey(log.callOutcome);
  const duration = isMissed ? '' : formatCallDuration(log.callDuration);
  const details = [direction, key && t(key), duration, log.isCallLink ? t('callLink') : ''].filter(Boolean);

  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <span
        className={`flex h-9 w-9 flex-none items-center justify-center rounded-full ${
          isMissed ? 'bg-red-50 text-[#B42318] dark:bg-red-900/30 dark:text-red-300' : 'bg-[#F3F0FF] text-[#5B3BEA] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
        }`}
        aria-hidden="true"
      >
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`flex items-center gap-1.5 truncate text-sm font-medium ${isMissed ? 'text-[#B42318] dark:text-red-300' : 'text-[#16132B] dark:text-gray-100'}`}>
          <span className="truncate">{name}</span>
          {log.isVideoCall && <Video className="h-3.5 w-3.5 flex-none text-gray-400" aria-label={t('clVideo')} />}
        </span>
        <span className="mt-0.5 block truncate text-xs text-gray-500 dark:text-gray-400">{details.join(' · ')}</span>
      </span>
      <time className="flex-none text-xs tabular-nums text-gray-500 dark:text-gray-400" dateTime={log.timestamp ? new Date(log.timestamp).toISOString() : undefined}>
        {formatTime(log.timestamp)}
      </time>
    </li>
  );
};

export default CallLogCard;
