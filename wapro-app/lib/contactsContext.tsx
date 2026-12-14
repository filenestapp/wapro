'use client';

import { createContext, useContext, ReactNode, useState, useEffect, useCallback, useRef } from 'react';
import { hasUnread, markAsRead } from './unreadTracker';

interface ContactInfo {
  id: string;
  name: string;
  profilePicThumb?: string;
  formattedPhone?: string;
}

interface ContactsContextType {
  duplicateIdsMap: Map<string, string[]>;
  contactsMap: Map<string, ContactInfo>;
  unreadMap: Map<string, boolean>;
  getContactById: (id: string) => ContactInfo | undefined;
  getMainIdsByDuplicateId: (duplicateId: string) => string[];
  markChatAsRead: (chatId: string) => void;
  refreshUnread: () => void;
  contactPreviews: Map<string, { timestamp: number; lastMessage: string }>;
}

const ContactsContext = createContext<ContactsContextType | undefined>(undefined);

export function ContactsProvider({ children }: { children: ReactNode }) {
  const [duplicateIdsMap, setDuplicateIdsMap] = useState<Map<string, string[]>>(new Map());
  const [contactsMap, setContactsMap] = useState<Map<string, ContactInfo>>(new Map());
  const [unreadMap, setUnreadMap] = useState<Map<string, boolean>>(new Map());
  const contactPreviewsRef = useRef<Map<string, { timestamp: number; lastMessage: string }>>(new Map());

  const computeUnreadMap = useCallback(() => {
    const newMap = new Map<string, boolean>();
    contactPreviewsRef.current.forEach((preview, id) => {
      if (preview.timestamp > 0) {
        newMap.set(id, hasUnread(id, preview.timestamp));
      }
    });
    setUnreadMap(newMap);
  }, []);

  // Load contacts and build mappings on mount
  useEffect(() => {
    const loadContacts = async () => {
      try {
        const { apiClient } = await import('@/lib/api');
        if (!apiClient.isAuthenticated()) return;

        const response = await apiClient.getContacts();
        if (response.code === 0) {
          const contacts = response.data || [];

          const newContactsMap = new Map<string, ContactInfo>();
          const previews = new Map<string, { timestamp: number; lastMessage: string }>();
          contacts.forEach((c: any) => {
            const displayName =
              c.verifiedName && c.verifiedName.length > 0 ? c.verifiedName :
              c.name && c.name.length > 0 ? c.name :
              c.pushname && c.pushname.length > 0 ? c.pushname :
              c.shortName && c.shortName.length > 0 ? c.shortName :
              c.notifyName && c.notifyName.length > 0 ? c.notifyName :
              c.formattedPhone || c.phone || 'Unknown';

            newContactsMap.set(c.id, {
              id: c.id,
              name: displayName,
              profilePicThumb: c.profilePicThumb || '',
              formattedPhone: c.formattedPhone || '',
            });

            const ts = c.preview?.t || 0;
            const body = c.preview?.body || '';
            if (ts > 0) {
              previews.set(c.id, { timestamp: ts, lastMessage: body });
            }
          });
          setContactsMap(newContactsMap);
          contactPreviewsRef.current = previews;

          const newDuplicateIdsMap = new Map<string, string[]>();
          contacts.forEach((c: any) => {
            if (c.duplicateIds && c.duplicateIds.length > 0) {
              c.duplicateIds.forEach((dupId: string) => {
                if (!newDuplicateIdsMap.has(dupId)) {
                  newDuplicateIdsMap.set(dupId, []);
                }
                newDuplicateIdsMap.get(dupId)?.push(c.id);
              });
            }
          });
          setDuplicateIdsMap(newDuplicateIdsMap);

          computeUnreadMap();
        }
      } catch (error) {
        console.error('[ContactsContext] Failed to load contacts:', error);
      }
    };

    loadContacts();
  }, [computeUnreadMap]);

  const getContactById = (id: string): ContactInfo | undefined => {
    return contactsMap.get(id);
  };

  const getMainIdsByDuplicateId = (duplicateId: string): string[] => {
    return duplicateIdsMap.get(duplicateId) || [];
  };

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
        duplicateIdsMap,
        contactsMap,
        unreadMap,
        getContactById,
        getMainIdsByDuplicateId,
        markChatAsRead,
        refreshUnread,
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
