'use client';

import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import {
  LogOut,
  X,
  Video,
  FileText,
  Mic,
  RefreshCw,
  Pin,
  Search,
  MessageSquare,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useI18n } from '@/components/I18nProvider';
import { useContacts, ContactListItem } from '@/lib/contactsContext';
import Avatar from '@/components/Avatar';
import LanguageSwitcher from '@/components/LanguageSwitcher';

const PAGE_SIZE = 20;

interface ChatListSidebarProps {
  activeChatId: string | null;
  onSelectChat: (chatId: string) => void;
}

export default function ChatListSidebar({ activeChatId, onSelectChat }: ChatListSidebarProps) {
  const { t } = useI18n();
  const {
    contacts,
    contactsLoading,
    contactsRefreshing,
    contactsError,
    unreadMap,
    refreshContacts,
  } = useContacts();

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const observerTarget = useRef<HTMLDivElement>(null);

  const formatContactTime = useCallback(
    (timestamp: number): string => {
      if (!timestamp || timestamp <= 0) return '';
      const now = new Date();
      const msgDate = new Date(timestamp * 1000);
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const msgDay = new Date(msgDate.getFullYear(), msgDate.getMonth(), msgDate.getDate());
      const diffDays = Math.floor((today.getTime() - msgDay.getTime()) / (1000 * 60 * 60 * 24));
      const timeStr = msgDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      if (diffDays === 0) return timeStr;
      if (diffDays === 1) return `${t('time.yesterday')} ${timeStr}`;
      if (diffDays < 7) return `${msgDate.toLocaleDateString([], { weekday: 'short' })} ${timeStr}`;
      return `${msgDate.toLocaleDateString([])} ${timeStr}`;
    },
    [t]
  );

  // Periodically refresh contacts to detect new messages (every 30s)
  useEffect(() => {
    const intervalId = setInterval(() => {
      refreshContacts(true);
    }, 30000);
    return () => clearInterval(intervalId);
  }, [refreshContacts]);

  // Reset pagination when search changes
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery]);

  const filteredContacts = useMemo(() => {
    const trimmed = searchQuery.trim().toLowerCase();
    if (!trimmed) return contacts;
    return contacts.filter(
      (contact) =>
        contact.name.toLowerCase().includes(trimmed) ||
        contact.id.toLowerCase().includes(trimmed) ||
        (contact.formattedPhone && contact.formattedPhone.toLowerCase().includes(trimmed))
    );
  }, [contacts, searchQuery]);

  const isSearching = searchQuery.trim().length > 0;
  const displayedContacts: ContactListItem[] = useMemo(() => {
    if (isSearching) return filteredContacts;
    return filteredContacts.slice(0, visibleCount);
  }, [filteredContacts, isSearching, visibleCount]);

  const hasMore = !isSearching && displayedContacts.length < filteredContacts.length;

  const loadMore = useCallback(() => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setTimeout(() => {
      setVisibleCount((prev) => prev + PAGE_SIZE);
      setLoadingMore(false);
    }, 150);
  }, [hasMore, loadingMore]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore && !loadingMore) {
          loadMore();
        }
      },
      { threshold: 0.1 }
    );
    const currentTarget = observerTarget.current;
    if (currentTarget) observer.observe(currentTarget);
    return () => {
      if (currentTarget) observer.unobserve(currentTarget);
    };
  }, [hasMore, loadingMore, loadMore]);

  const totalUnread = useMemo(
    () => Array.from(unreadMap.values()).filter(Boolean).length,
    [unreadMap]
  );

  return (
    <aside className="flex flex-col h-full w-full bg-white">
      {/* Sidebar Header */}
      <div className="bg-white border-b border-[#E8E6F2] px-4 py-3 flex-shrink-0">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#5B3BEA] text-white flex items-center justify-center flex-shrink-0 shadow-xs">
              <MessageSquare className="w-4 h-4" strokeWidth={2.2} />
            </div>
            <h1 className="text-base font-bold text-[#16132B] truncate">
              {t('chats.title')}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            <LanguageSwitcher variant="subtle" />
            <button
              type="button"
              onClick={() => refreshContacts(true)}
              disabled={contactsRefreshing}
              title={t('chats.refresh')}
              aria-label={t('chats.refresh')}
              className="p-2 rounded-lg text-[#46435C] hover:text-[#5B3BEA] hover:bg-[#F3F0FF] transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
            >
              <RefreshCw className={`w-4 h-4 ${contactsRefreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => apiClient.logout()}
              title={t('chats.logout')}
              aria-label={t('chats.logout')}
              className="p-2 rounded-lg text-[#46435C] hover:text-[#DC2626] hover:bg-[#FEE2E2] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="relative">
          <Search className="w-4 h-4 text-[#6B6882] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder={t('chats.searchPlaceholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-[#F5F3FC] border border-[#E8E6F2] text-sm text-[#16132B] placeholder-[#6B6882] pl-9 pr-8 py-2 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#5B3BEA] focus:border-[#5B3BEA] transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t('chats.clearSearch')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B6882] hover:text-[#16132B] p-0.5 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Unread Summary Banner */}
      {totalUnread > 0 && (
        <div className="bg-[#F3F0FF] border-b border-[#E8E6F2] px-4 py-2 flex items-center justify-between flex-shrink-0">
          <span className="text-xs font-medium text-[#5B3BEA] tabular-nums">
            {t('chats.unreadMessages', { count: totalUnread })}
          </span>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto">
        {contactsLoading && contacts.length === 0 ? (
          <div className="divide-y divide-[#E8E6F2]" aria-label={t('chats.loading')}>
            {Array.from({ length: 7 }).map((_, idx) => (
              <div key={idx} className="px-4 py-3 flex items-center gap-3 animate-pulse">
                <div className="w-12 h-12 rounded-full bg-[#F5F3FC] flex-shrink-0" />
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="h-3.5 bg-[#F5F3FC] rounded w-1/2" />
                    <div className="h-3 bg-[#F5F3FC] rounded w-12" />
                  </div>
                  <div className="h-3 bg-[#F5F3FC] rounded w-3/4" />
                </div>
              </div>
            ))}
          </div>
        ) : contactsError && contacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
            <div className="w-11 h-11 rounded-xl bg-[#FEE2E2] text-[#DC2626] flex items-center justify-center mb-3">
              <AlertCircle className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[#16132B] mb-1">
              {t('chats.loadError')}
            </p>
            <p className="text-xs text-[#6B6882] mb-4 max-w-xs">
              {contactsError}
            </p>
            <button
              type="button"
              onClick={() => refreshContacts(false)}
              className="inline-flex items-center gap-1.5 bg-[#5B3BEA] hover:bg-[#4A2BC9] text-white text-xs font-medium px-4 py-2 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t('chats.retry')}
            </button>
          </div>
        ) : displayedContacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
            <div className="w-11 h-11 rounded-xl bg-[#F3F0FF] text-[#5B3BEA] flex items-center justify-center mb-3">
              {isSearching ? <Search className="w-5 h-5" /> : <MessageSquare className="w-5 h-5" />}
            </div>
            <p className="text-sm font-semibold text-[#16132B] mb-1">
              {isSearching ? t('chats.noSearchResults') : t('chats.noChats')}
            </p>
            <p className="text-xs text-[#6B6882] mb-4 max-w-xs">
              {isSearching ? t('chats.tryAnotherSearch') : t('chats.startConversation')}
            </p>
            {isSearching ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="inline-flex items-center gap-1.5 bg-[#F3F0FF] hover:bg-[#E5DEFF] text-[#5B3BEA] text-xs font-medium px-4 py-2 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
              >
                {t('chats.clearSearch')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => refreshContacts(true)}
                className="inline-flex items-center gap-1.5 bg-[#5B3BEA] hover:bg-[#4A2BC9] text-white text-xs font-medium px-4 py-2 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {t('chats.refresh')}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="divide-y divide-[#E8E6F2]">
              {displayedContacts.map((contact) => {
                const isUnread = unreadMap.get(contact.id) === true;
                const isActive = activeChatId === contact.id;
                const displayName = contact.name || (contact.id ? contact.id.split('@')[0] : 'Unknown');
                const timeLabel = formatContactTime(contact.timestamp);

                return (
                  <button
                    key={contact.id}
                    type="button"
                    onClick={() => onSelectChat(contact.id)}
                    className={`w-full px-4 py-3 transition-colors flex items-start gap-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#5B3BEA] ${
                      isActive
                        ? 'bg-[#F3F0FF] border-l-[3px] border-l-[#5B3BEA]'
                        : isUnread
                        ? 'bg-[#FAF9FF] hover:bg-[#F3F0FF]/60'
                        : 'bg-white hover:bg-[#F5F3FC]/70'
                    }`}
                  >
                    <div className="relative flex-shrink-0">
                      <Avatar src={contact.avatar} name={displayName} size="lg" />
                      {isUnread && (
                        <span
                          className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 bg-[#5B3BEA] rounded-full border-2 border-white"
                          aria-label="Unread"
                        />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <h3
                          className={`truncate flex items-center gap-1.5 text-sm ${
                            isUnread || isActive
                              ? 'font-semibold text-[#16132B]'
                              : 'font-medium text-[#16132B]'
                          }`}
                        >
                          {contact.pin && (
                            <Pin className="w-3.5 h-3.5 text-[#5B3BEA] flex-shrink-0" aria-label="Pinned" />
                          )}
                          <span className="truncate">{displayName}</span>
                        </h3>
                        <span
                          className={`text-[11px] flex-shrink-0 tabular-nums ${
                            isUnread ? 'text-[#5B3BEA] font-semibold' : 'text-[#6B6882]'
                          }`}
                        >
                          {timeLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 text-xs text-[#6B6882] min-w-0">
                        {contact.lastMessageType === 'image' && contact.lastMessageThumbnail ? (
                          <img
                            src={contact.lastMessageThumbnail}
                            alt=""
                            className="w-5 h-5 rounded object-cover flex-shrink-0 border border-[#E8E6F2]"
                            loading="lazy"
                          />
                        ) : contact.lastMessageType === 'video' ? (
                          <Video className="w-3.5 h-3.5 text-[#6B6882] flex-shrink-0" />
                        ) : contact.lastMessageType === 'audio' ? (
                          <Mic className="w-3.5 h-3.5 text-[#6B6882] flex-shrink-0" />
                        ) : contact.lastMessageType === 'document' ? (
                          <FileText className="w-3.5 h-3.5 text-[#6B6882] flex-shrink-0" />
                        ) : null}

                        {contact.lastMessageType === 'image' ? (
                          <span className="truncate">{t('media.image')}</span>
                        ) : contact.lastMessageType === 'video' ? (
                          <span className="truncate">{t('media.video')}</span>
                        ) : contact.lastMessageType === 'audio' ? (
                          <span className="truncate">{t('media.audio')}</span>
                        ) : contact.lastMessageType === 'document' ? (
                          <span className="truncate">{t('media.document')}</span>
                        ) : (
                          <span className={`truncate ${isUnread ? 'text-[#16132B] font-medium' : ''}`}>
                            {contact.lastMessage || t('chats.noMessages')}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {hasMore && (
              <div ref={observerTarget} className="py-5 text-center">
                {loadingMore ? (
                  <div className="flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 text-[#5B3BEA] animate-spin" />
                    <span className="text-[#6B6882] text-xs">{t('chats.loadingMore')}</span>
                  </div>
                ) : (
                  <div className="text-[#6B6882] text-xs tabular-nums">
                    {t('chats.showingContacts', {
                      count: displayedContacts.length,
                      total: filteredContacts.length,
                    })}
                  </div>
                )}
              </div>
            )}

            {!hasMore && filteredContacts.length > PAGE_SIZE && (
              <div className="py-5 text-center">
                <div className="text-[#6B6882] text-xs">{t('chats.noMoreContacts')}</div>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
