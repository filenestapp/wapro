'use client';

import { createContext, useContext, ReactNode, useState, useEffect, useCallback, useRef } from 'react';
import { hasUnread, markAsRead } from './unreadTracker';
import { apiClient } from '@/lib/api';

export interface ContactInfo {
  id: string;
  name: string;
  profilePicThumb?: string;
  formattedPhone?: string;
}

export interface ContactListItem {
  id: string;
  name: string;
  avatar: string;
  formattedPhone?: string;
  lastMessage: string;
  timestamp: number;
  pin: boolean;
  lastMessageType?: 'chat' | 'image' | 'video' | 'audio' | 'ptt' | 'document' | 'unknown';
  lastMessageThumbnail?: string;
  duplicateIds?: string[];
  server?: string;
}

interface ContactsContextType {
  contacts: ContactListItem[];
  contactsLoading: boolean;
  contactsRefreshing: boolean;
  contactsError: string | null;
  duplicateIdsMap: Map<string, string[]>;
  contactsMap: Map<string, ContactInfo>;
  unreadMap: Map<string, boolean>;
  getContactById: (id: string) => ContactInfo | undefined;
  getMainIdsByDuplicateId: (duplicateId: string) => string[];
  markChatAsRead: (chatId: string) => void;
  refreshUnread: () => void;
  refreshContacts: (isRefresh?: boolean) => Promise<void>;
  ensureContactsLoaded: () => Promise<void>;
  contactPreviews: Map<string, { timestamp: number; lastMessage: string }>;
}

const ContactsContext = createContext<ContactsContextType | undefined>(undefined);

function getContactDisplayName(item: any): string {
  if (item.verifiedName && item.verifiedName.length > 0) return item.verifiedName;
  if (item.name && item.name.length > 0) return item.name;
  if (item.pushname && item.pushname.length > 0) return item.pushname;
  if (item.shortName && item.shortName.length > 0) return item.shortName;
  if (item.notifyName && item.notifyName.length > 0) return item.notifyName;
  return item.formattedPhone || item.phone || 'Unknown';
}

function transformContactsData(rawData: any[]): ContactListItem[] {
  return rawData
    .filter((item: any) => {
      const server = item.server || '';
      const id = item.id || '';
      return (
        server !== 'newsletter' &&
        server !== 'broadcast' &&
        !id.includes('@newsletter') &&
        !id.includes('@broadcast') &&
        id !== '0@c.us' &&
        id !== '13135550002@c.us'
      );
    })
    .map((item: any) => {
      const timestamp = item.preview?.t || 0;
      const lastMessageBody = item.preview?.body || '';
      const previewType = item.preview?.type || '';
      const displayName = getContactDisplayName(item);

      let lastMessageType: ContactListItem['lastMessageType'] = 'chat';
      if (
        previewType === 'image' ||
        previewType === 'video' ||
        previewType === 'audio' ||
        previewType === 'ptt' ||
        previewType === 'document'
      ) {
        lastMessageType = previewType === 'ptt' ? 'audio' : (previewType as ContactListItem['lastMessageType']);
      } else if (lastMessageBody && lastMessageBody.length > 0) {
        if (lastMessageBody.startsWith('data:image')) lastMessageType = 'image';
        else if (lastMessageBody.startsWith('data:video')) lastMessageType = 'video';
        else if (lastMessageBody.startsWith('data:audio')) lastMessageType = 'audio';
        else if (lastMessageBody.startsWith('data:')) lastMessageType = 'document';
        else if (lastMessageBody.startsWith('/9j/') || lastMessageBody.startsWith('iVBORw0KGgo')) lastMessageType = 'image';
      }

      let lastMessageThumbnail = '';
      if (lastMessageType === 'image' && lastMessageBody) {
        if (lastMessageBody.startsWith('data:image')) {
          lastMessageThumbnail = lastMessageBody;
        } else if (lastMessageBody.startsWith('/9j/') || lastMessageBody.startsWith('iVBORw0KGgo')) {
          const format = lastMessageBody.startsWith('/9j/') ? 'jpeg' : 'png';
          lastMessageThumbnail = `data:image/${format};base64,${lastMessageBody}`;
        }
      }

      return {
        id: item.id,
        name: displayName,
        avatar: item.profilePicThumb || '',
        formattedPhone: item.formattedPhone || '',
        lastMessage: lastMessageType === 'chat' ? lastMessageBody : '',
        timestamp,
        pin: item.pin === true,
        lastMessageType,
        lastMessageThumbnail,
        duplicateIds: item.duplicateIds,
        server: item.server,
      };
    })
    .sort((a: ContactListItem, b: ContactListItem) => {
      if (a.pin !== b.pin) return a.pin ? -1 : 1;
      return b.timestamp - a.timestamp;
    });
}

export function ContactsProvider({ children }: { children: ReactNode }) {
  const [contacts, setContacts] = useState<ContactListItem[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactsRefreshing, setContactsRefreshing] = useState(false);
  const [contactsError, setContactsError] = useState<string | null>(null);
  const [duplicateIdsMap, setDuplicateIdsMap] = useState<Map<string, string[]>>(new Map());
  const [contactsMap, setContactsMap] = useState<Map<string, ContactInfo>>(new Map());
  const [unreadMap, setUnreadMap] = useState<Map<string, boolean>>(new Map());
  const contactPreviewsRef = useRef<Map<string, { timestamp: number; lastMessage: string }>>(new Map());
  const hasLoadedRef = useRef(false);
  const inFlightRef = useRef<Promise<void> | null>(null);

  const computeUnreadMap = useCallback(() => {
    const newMap = new Map<string, boolean>();
    contactPreviewsRef.current.forEach((preview, id) => {
      if (preview.timestamp > 0) {
        newMap.set(id, hasUnread(id, preview.timestamp));
      }
    });
    setUnreadMap(newMap);
  }, []);

  const refreshContacts = useCallback(async (isRefresh = false) => {
    if (!apiClient.isAuthenticated()) return;
    if (inFlightRef.current) {
      return inFlightRef.current;
    }

    const task = (async () => {
      try {
        if (isRefresh && hasLoadedRef.current) {
          setContactsRefreshing(true);
        } else {
          setContactsLoading(true);
        }
        setContactsError(null);

        const response = await apiClient.getContacts();
        if (response.code === 0) {
          const rawContacts = response.data || [];
          const newContactsMap = new Map<string, ContactInfo>();
          const previews = new Map<string, { timestamp: number; lastMessage: string }>();
          const newDuplicateIdsMap = new Map<string, string[]>();

          rawContacts.forEach((c: any) => {
            newContactsMap.set(c.id, {
              id: c.id,
              name: getContactDisplayName(c),
              profilePicThumb: c.profilePicThumb || '',
              formattedPhone: c.formattedPhone || '',
            });

            const ts = c.preview?.t || 0;
            const body = c.preview?.body || '';
            if (ts > 0) {
              previews.set(c.id, { timestamp: ts, lastMessage: body });
            }

            if (c.duplicateIds && c.duplicateIds.length > 0) {
              c.duplicateIds.forEach((dupId: string) => {
                if (!newDuplicateIdsMap.has(dupId)) {
                  newDuplicateIdsMap.set(dupId, []);
                }
                newDuplicateIdsMap.get(dupId)?.push(c.id);
              });
            }
          });

          contactPreviewsRef.current = previews;
          setContactsMap(newContactsMap);
          setDuplicateIdsMap(newDuplicateIdsMap);
          setContacts(transformContactsData(rawContacts));
          hasLoadedRef.current = true;
          computeUnreadMap();
        }
      } catch (err) {
        console.error('[ContactsContext] Failed to load contacts:', err);
        const msg = err instanceof Error ? err.message : 'Failed to load contacts';
        setContactsError(msg);
      } finally {
        setContactsLoading(false);
        setContactsRefreshing(false);
        inFlightRef.current = null;
      }
    })();

    inFlightRef.current = task;
    return task;
  }, [computeUnreadMap]);

  const ensureContactsLoaded = useCallback(async () => {
    if (hasLoadedRef.current) return;
    await refreshContacts(false);
  }, [refreshContacts]);

  useEffect(() => {
    if (apiClient.isAuthenticated()) {
      ensureContactsLoaded();
    }
  }, [ensureContactsLoaded]);

  const getContactById = useCallback((id: string): ContactInfo | undefined => {
    return contactsMap.get(id);
  }, [contactsMap]);

  const getMainIdsByDuplicateId = useCallback((duplicateId: string): string[] => {
    return duplicateIdsMap.get(duplicateId) || [];
  }, [duplicateIdsMap]);

  const markChatAsRead = useCallback((chatId: string) => {
    markAsRead(chatId);
    setUnreadMap(prev => {
      const next = new Map(prev);
      next.set(chatId, false);
      return next;
    });
  }, []);

  const refreshUnread = useCallback(() => {
    computeUnreadMap();
  }, [computeUnreadMap]);

  return (
    <ContactsContext.Provider
      value={{
        contacts,
        contactsLoading,
        contactsRefreshing,
        contactsError,
        duplicateIdsMap,
        contactsMap,
        unreadMap,
        getContactById,
        getMainIdsByDuplicateId,
        markChatAsRead,
        refreshUnread,
        refreshContacts,
        ensureContactsLoaded,
        contactPreviews: contactPreviewsRef.current,
      }}
    >
      {children}
    </ContactsContext.Provider>
  );
}

export function useContacts() {
  const context = useContext(ContactsContext);
  if (!context) {
    throw new Error('useContacts must be used within ContactsProvider');
  }
  return context;
}
