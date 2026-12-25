import { DbContact } from "../types/whatsapp";
import { debugLogger } from '../utils/debug';
import { matchesContactSelectorQuery } from './contactSelectorUtils';

export function getReadableServerName(server: string): string {
  const serverNames = {
    'c.us': 'Personal',
    'g.us': 'Groups',
    'lid': 'Personal',
    's.whatsapp.net': 'Status'
  };
  return serverNames[server as keyof typeof serverNames] || server;
}

export function getFilteredContact(contacts: DbContact[], searchTerm: string): DbContact[] {
  return contacts.filter(contact => matchesContactSelectorQuery(contact, searchTerm));
}

export const loadVersionInfo = async (): Promise<any> => {
  try {
    // 检查 Chrome API 是否可用
    if (!chrome || !chrome.runtime || !chrome.runtime.getURL) {
      debugLogger.warn('[VersionInfo] Chrome runtime API not available, skipping version check');
      return null;
    }

    // 检查是否在扩展环境中运行
    if (typeof window === 'undefined') {
      debugLogger.warn('[VersionInfo] Not running in browser environment');
      return null;
    }

    const versionUrl = chrome.runtime.getURL('version.json');
    const response = await fetch(versionUrl);

    // 检查响应状态
    if (!response.ok) {
      debugLogger.warn(`[VersionInfo] Failed to load version.json: ${response.status} ${response.statusText}`);
      return null;
    }

    let data = await response.json();
    if (data && data.buildTime) {
      data.buildTime = new Date(data.buildTime).toLocaleString();
    }
    return data;
  } catch (error) {
    // 静默失败，不影响用户体验
    debugLogger.warn('[VersionInfo] Version info unavailable (this is non-critical):', error instanceof Error ? error.message : error);
    return null;
  }
}

export const fetchMediaAsDataUrl = async (url: string): Promise<string> => {
  if (!url) return '';
  if (url.startsWith('data:')) {
    return url;
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch media from ${url}`);
  }
  const blob = await response.blob();
  return blobToDataUrl(blob);
}

export const readFileAsDataURL = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => resolve(event.target?.result as string);
    reader.onerror = () => reject(new Error('Failed to read file as data URL'));
    reader.readAsDataURL(file);
  });
}

export const calculateFileChecksum = async (file: File): Promise<string> => {
  try {
    const buffer = await file.arrayBuffer();
    return await calculateChecksumFromArrayBuffer(buffer);
  } catch (error) {
    debugLogger.warn('Failed to calculate file checksum', error);
    return '';
  }
}

export const calculateChecksumFromUrl = async (url: string): Promise<string> => {
  if (!url) return '';
  try {
    const response = await fetch(url);
    const blob = await response.blob();
    const buffer = await blob.arrayBuffer();
    debugLogger.log('Calculating checksum for', url, 'buffer', buffer.byteLength)
    return await calculateChecksumFromArrayBuffer(buffer);
  } catch (error) {
    debugLogger.warn('Failed to calculate checksum from url', error);
    return '';
  }
}

export const calculateChecksumFromArrayBuffer = async (buffer: ArrayBuffer): Promise<string> => {
  try {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    return bufferToHex(hashBuffer);
  } catch (error) {
    debugLogger.warn('Failed to calculate checksum via SubtleCrypto', error);
    let hash = 0;
    const view = new Uint8Array(buffer);
    for (let i = 0; i < view.length; i++) {
      hash = (hash << 5) - hash + view[i];
      hash |= 0;
    }
    return hash.toString(16);
  }
}

const bufferToHex = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export const blobToDataUrl = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Create and download CSV file
 * @param {string} csvContent - CSV content string
 * @param {string} filename - Optional filename (auto-generated if not provided)
 */
export const downloadCSV = (csvContent: string, filename: string = '') => {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || `wapro-${new Date().toISOString().split('T')[0]}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export const downloadJson = (jsonContent: string, filename: string = '') => {
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || `wapro-${new Date().toISOString().split('T')[0]}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function getImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      resolve({ width: img.width, height: img.height });
      URL.revokeObjectURL(url);   // 🔥 释放内存
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 0, height: 0 });
    };
    img.src = url;

  });
}

export function convertContactIdToKey(contactId: string): string {
  return contactId.replace('.', '_$_');
}

export function convertContactIdFromKey(contactId: string): string {
  return contactId.replace('_$_', '.');
}

export async function convertUrlToBase64(url: string) {
  try {
    const response = await fetch(url);
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch (error) {
    debugLogger.error('Failed to convert URL to base64:', error);
    throw new Error(`Failed to fetch media from URL: ${url}`);
  }
};

export const convertArrayToMapFormat = (contactResults: any, messageMessageCount: number, mediaMessageCount: number): any => {
    if (!Array.isArray(contactResults)) {
        return contactResults;
    }

    const keys = Object.keys(contactResults);
    const hasNonIndexKey = keys.some(k => isNaN(Number(k)));
    if (contactResults.length === 0 && hasNonIndexKey) {
        return contactResults;
    }

    const mapFormat: Record<string, Array<any>> = {};
    const groups = new Map<string, any[]>();

    for (const result of contactResults) {
        const contactId = result?.contactId;
        if (!contactId) continue;

        const key = convertContactIdToKey(contactId);
        const group = groups.get(key);
        if (group) group.push(result);
        else groups.set(key, [result]);
    }

    for (const [key, group] of groups) {
        mapFormat[key] = [];
        // The cloud has one result for each message, in their order.
        if (group.length > 1) {
            const textCount = messageMessageCount > 0 ? 1 : 0;
            mapFormat[key] = group.map((result, i) => ({
                status: result.status,
                error: result.error,
                sentAt: result.sentAt || result.timestamp,
                mediaIndex: result.mediaIndex ?? i - textCount
            }));
            continue;
        }
        // One result for all messages of the contact.
        const [result] = group;
        if (messageMessageCount > 0) {
            mapFormat[key].push({
                status: result.status,
                error: result.error,
                sentAt: result.sentAt || result.timestamp,
                mediaIndex: -1
            });
        }
        if (mediaMessageCount > 0) {
            for (let i = 0; i < mediaMessageCount; i++) {
                mapFormat[key].push({
                    status: result.status,
                    error: result.error,
                    sentAt: result.sentAt || result.timestamp,
                    mediaIndex: i
                });
            }
        }
    }

    return mapFormat;
}
