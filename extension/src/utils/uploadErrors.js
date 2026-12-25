import { MAX_FILE_BYTES } from '../config/uploadLimits';
import { formatBytes } from './formatBytes';

/** Why the user's file was not uploaded, or undefined for an error that says nothing to the user. */
export const uploadRefusalText = (t, code) => {
  if (code === 'FILE_TOO_LARGE') return t('fileTooLarge', { maxSize: formatBytes(MAX_FILE_BYTES) });
  if (code === 'STORAGE_LIMIT_REACHED') return t('billingModalTitleStorageFull');
  if (code === 'CLOUD_SYNC_OFF') return t('uploadNeedsCloudSync');
  if (code === 'NUMBER_NOT_CONFIRMED') return t('numberNotConnected');
  return undefined;
};
