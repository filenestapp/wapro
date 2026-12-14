'use client';

import { useEffect, useState, useRef, useCallback } from 'react';
import { apiClient } from '@/lib/api';
import { useRouter } from 'next/navigation';
import { IoLogOutOutline, IoCloseOutline, IoVideocamOutline, IoDocumentTextOutline, IoMicOutline, IoRefreshOutline } from 'react-icons/io5';
import { useI18n } from '@/components/I18nProvider';
import { useContacts } from '@/lib/contactsContext';

interface Contact {
  id: string;
  name: string;
  avatar: string;
  lastMessage: string;
  lastMessageTime: string;
  unreadCount: number;
  timestamp: number;
  pin: boolean;
  lastMessageType?: 'chat' | 'image' | 'video' | 'audio' | 'ptt' | 'document' | 'unknown';
  lastMessageThumbnail?: string;
  duplicateIds?: string[];
  server?: string;
}

const PAGE_SIZE = 20;

const formatMessageTime = (timestamp: number): string => {
  const now = new Date();
  const msgDate = new Date(timestamp * 1000);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const msgDay = new Date(msgDate.getFullYear(), msgDate.getMonth(), msgDate.getDate());
  const diffDays = Math.floor((today.getTime() - msgDay.getTime()) / (1000 * 60 * 60 * 24));
  const timeStr = msgDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (diffDays === 0) return timeStr;
  if (diffDays === 1) return `Yesterday ${timeStr}`;
  if (diffDays < 7) return `${msgDate.toLocaleDateString([], { weekday: 'long' })} ${timeStr}`;
  return msgDate.toLocaleDateString([]) + ' ' + timeStr;
};

export default function ChatsPage() {
  const { t } = useI18n();
  const { unreadMap, refreshUnread } = useContacts();
  const [allContacts, setAllContacts] = useState<Contact[]>([]);
  const [displayedContacts, setDisplayedContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const router = useRouter();
  const observerTarget = useRef<HTMLDivElement>(null);
  const dataLoadedRef = useRef(false);

  const loadContacts = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      const response = await apiClient.getContacts();
      if (response.code === 0) {
        const rawData = response.data || [];

        const transformedContacts = rawData
          .filter((item: any) => {
            const server = item.server || '';
            const id = item.id || '';
            return server !== 'newsletter' && server !== 'broadcast' &&
              !id.includes('@newsletter') && !id.includes('@broadcast') &&
              id !== '0@c.us' && id !== '13135550002@c.us';
          })
          .map((item: any) => {
            const timestamp = item.preview?.t || 0;
            const lastMessageBody = item.preview?.body || '';
            const previewType = item.preview?.type || '';

            const displayName =
              item.verifiedName && item.verifiedName.length > 0 ? item.verifiedName :
              item.name && item.name.length > 0 ? item.name :
              item.pushname && item.pushname.length > 0 ? item.pushname :
              item.shortName && item.shortName.length > 0 ? item.shortName :
              item.notifyName && item.notifyName.length > 0 ? item.notifyName :
              item.formattedPhone || item.phone || 'Unknown';

            let lastMessageType: Contact['lastMessageType'] = 'chat';
            if (previewType === 'image' || previewType === 'video' || previewType === 'audio' || previewType === 'ptt' || previewType === 'document') {
              lastMessageType = previewType === 'ptt' ? 'audio' : previewType as any;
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

            let lastMessageText = '';
            if (lastMessageType === 'chat') {
              lastMessageText = lastMessageBody || t('chats.noMessages');
            }

            return {
              id: item.id,
              name: displayName,
              avatar: item.profilePicThumb || '',
              lastMessage: lastMessageText,
              lastMessageTime: timestamp > 0 ? formatMessageTime(timestamp) : '',
              unreadCount: 0,
              timestamp,
              pin: item.pin === true || false,
              lastMessageType,
              lastMessageThumbnail,
              duplicateIds: item.duplicateIds,
              server: item.server,
            } as Contact;
          })
          .sort((a: Contact, b: Contact) => {
            if (a.pin !== b.pin) return a.pin ? -1 : 1;
            return b.timestamp - a.timestamp;
          });

        dataLoadedRef.current = true;
        setAllContacts(transformedContacts);
        if (searchQuery.trim() === '') {
          setDisplayedContacts(prev => {
            const slice = transformedContacts.slice(0, Math.max(prev.length, PAGE_SIZE));
            return slice;
          });
          setHasMore(transformedContacts.length > PAGE_SIZE);
        }

        refreshUnread();
      }
    } catch (error) {
      console.error('[ChatsPage] Failed to load contacts:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t, searchQuery, refreshUnread]);

  useEffect(() => {
    if (!apiClient.isAuthenticated()) {
      router.push('/');
      return;
    }
    if (dataLoadedRef.current) return;
    loadContacts();
  }, [router, loadContacts]);

  // Periodically refresh contacts to detect new messages (every 30s)
  useEffect(() => {
    const intervalId = setInterval(() => {
      if (dataLoadedRef.current) {
        loadContacts(true);
      }
    }, 30000);
    return () => clearInterval(intervalId);
  }, [loadContacts]);

  const loadMore = useCallback(() => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    const currentLength = displayedContacts.length;
    const nextContacts = allContacts.slice(currentLength, currentLength + PAGE_SIZE);
    setTimeout(() => {
      setDisplayedContacts(prev => [...prev, ...nextContacts]);
      setHasMore(currentLength + PAGE_SIZE < allContacts.length);
      setLoadingMore(false);
    }, 300);
  }, [allContacts, displayedContacts, hasMore, loadingMore]);

  useEffect(() => {
    if (searchQuery.trim() === '') {
      setDisplayedContacts(allContacts.slice(0, PAGE_SIZE));
      setHasMore(allContacts.length > PAGE_SIZE);
    } else {
      const filtered = allContacts.filter((contact) =>
        contact.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        contact.id.toLowerCase().includes(searchQuery.toLowerCase())
      );
      setDisplayedContacts(filtered);
      setHasMore(false);
    }
  }, [searchQuery, allContacts]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loadingMore) loadMore();
      },
      { threshold: 0.1 }
    );
    const currentTarget = observerTarget.current;
    if (currentTarget) observer.observe(currentTarget);
    return () => { if (currentTarget) observer.unobserve(currentTarget); };
  }, [hasMore, loadingMore, loadMore]);

  const openChat = (contactId: string) => {
    router.push(`/chats/${contactId}`);
  };

  const totalUnread = Array.from(unreadMap.values()).filter(Boolean).length;

  return (
    <div className="min-h-screen bg-whatsapp-gray">
      <div className="bg-whatsapp-darkgreen text-white px-4 py-3 sticky top-0 z-10">
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-xl font-semibold">{t('chats.title')}</h1>
          <div className="flex gap-4 items-center">
            <button
              onClick={() => loadContacts(true)}
              className="text-white/90 hover:text-white"
              disabled={refreshing}
              title="Refresh"
            >
              <IoRefreshOutline className={`w-5 h-5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={() => apiClient.logout()} className="text-white/90 hover:text-white" title="Logout">
              <IoLogOutOutline className="w-6 h-6" />
            </button>
          </div>
        </div>
        <div className="relative">
          <input
            type="text"
            placeholder={t('chats.searchPlaceholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-white/20 text-white placeholder-white/70 px-4 py-2 rounded-lg focus:outline-none focus:ring-2 focus:ring-white/50"
          />
          {searchQuery && (
            <button onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/70 hover:text-white">
              <IoCloseOutline className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <div className="text-whatsapp-darkgray">{t('chats.loading')}</div>
        </div>
      ) : displayedContacts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 px-6">
          <div className="text-whatsapp-darkgray text-lg mb-2">{t('chats.noChats')}</div>
          <div className="text-whatsapp-darkgray text-sm text-center">{t('chats.startConversation')}</div>
        </div>
      ) : (
        <>
          {/* Unread summary banner */}
          {totalUnread > 0 && (
            <div className="bg-green-50 border-b border-green-200 px-4 py-2 flex items-center justify-between">
              <span className="text-sm text-green-800">
                {t('chats.unreadMessages', { count: totalUnread })}
              </span>
            </div>
          )}

          <div className="divide-y divide-gray-200">
            {displayedContacts.map((contact) => {
              const isUnread = unreadMap.get(contact.id) === true;
              return (
                <button
                  key={contact.id}
                  onClick={() => openChat(contact.id)}
                  className={`w-full px-4 py-3 hover:bg-gray-50 transition-colors flex items-start gap-3 ${isUnread ? 'bg-green-50/50' : 'bg-white'}`}
                >
                  <div className="relative flex-shrink-0">
                    <div className="w-12 h-12 rounded-full bg-whatsapp-green flex items-center justify-center text-white font-semibold">
                      {contact.name ? contact.name.charAt(0).toUpperCase() : '?'}
                    </div>
                    {/* Unread red dot */}
                    {isUnread && (
                      <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 rounded-full border-2 border-white" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0 text-left">
                    <div className="flex items-center justify-between mb-1">
                      <h3 className={`truncate flex items-center gap-2 ${isUnread ? 'font-bold text-gray-900' : 'font-semibold text-gray-800'}`}>
                        {contact.pin && <span className="text-whatsapp-green" title="Pinned">📌</span>}
                        {contact.name || (contact.id ? contact.id.split('@')[0] : 'Unknown')}
                      </h3>
                      <span className={`text-xs flex-shrink-0 ${isUnread ? 'text-whatsapp-green font-semibold' : 'text-whatsapp-darkgray'}`}>{contact.lastMessageTime || ''}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="text-sm text-gray-600 truncate flex-1 flex items-center gap-1">
                        {contact.lastMessageType === 'image' && contact.lastMessageThumbnail ? (
                          <img src={contact.lastMessageThumbnail} alt="" className="w-12 h-12 rounded object-cover flex-shrink-0" loading="lazy" />
                        ) : contact.lastMessageType === 'video' ? (
                          <IoVideocamOutline className="w-4 h-4 text-gray-500 flex-shrink-0" />
                        ) : contact.lastMessageType === 'audio' ? (
                          <IoMicOutline className="w-4 h-4 text-gray-500 flex-shrink-0" />
                        ) : contact.lastMessageType === 'document' ? (
                          <IoDocumentTextOutline className="w-4 h-4 text-gray-500 flex-shrink-0" />
                        ) : null}
                        {(contact.lastMessageType === 'chat' || contact.lastMessageType === 'unknown' || !contact.lastMessageType) && (
                          <span className={`truncate ${isUnread ? 'text-gray-800 font-medium' : ''}`}>{contact.lastMessage || t('chats.noMessages')}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {hasMore && (
            <div ref={observerTarget} className="py-8 text-center">
              {loadingMore ? (
                <div className="flex items-center justify-center gap-2">
                  <div className="w-4 h-4 border-2 border-whatsapp-green border-t-transparent rounded-full animate-spin"></div>
                  <span className="text-whatsapp-darkgray text-sm">{t('chats.loadingMore')}</span>
                </div>
              ) : (
                <div className="text-whatsapp-darkgray text-sm">
                  {t('chats.showingContacts', { count: displayedContacts.length, total: allContacts.length })}
                </div>
              )}
            </div>
          )}

          {!hasMore && allContacts.length > PAGE_SIZE && (
            <div className="py-8 text-center">
              <div className="text-whatsapp-darkgray text-sm">{t('chats.noMoreContacts')}</div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
