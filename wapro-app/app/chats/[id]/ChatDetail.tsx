'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { apiClient } from '@/lib/api';
import { useContacts } from '@/lib/contactsContext';
import { markAsRead } from '@/lib/unreadTracker';
import { IoAttach, IoSend, IoImageOutline, IoVideocamOutline, IoCallOutline, IoDocumentTextOutline, IoLocationOutline, IoPersonOutline, IoMicOutline, IoRefreshOutline, IoArrowBackOutline, IoCloseOutline, IoAlertCircleOutline, IoEllipsisHorizontal, IoPlay, IoPause } from 'react-icons/io5';
import { MdTranslate, MdOutlineCheck, MdOutlineDoneAll } from 'react-icons/md';
import { useI18n } from '@/components/I18nProvider';

interface Message {
  id: string;
  fromMe: boolean;
  type: 'chat' | 'image' | 'video' | 'audio' | 'document' | 'ptt' | 'vcard' | 'location' | 'contacts' | 'call_log' | 'revoked' | 'ciphertext' | 'unknown';
  text: string;
  timestamp: string;
  status?: 'sent' | 'delivered' | 'read' | 'pending';
  caption?: string; // Image/video caption
  filename?: string; // Document filename
  mimetype?: string; // MIME type
  filesize?: number; // File size
  mediaKey?: string; // Media key for downloading
  mediaUrl?: string; // Media URL for video/audio/document (loaded dynamically)
  author?: string; // For group chats, message author ID
  pushname?: string; // Author's pushname
  translatedText?: string; // Translated text (displayed below original)
  isTranslating?: boolean; // Translation in progress
  quotedMessage?: {
    id: string;
    text?: string;
    author?: string;
    pushname?: string;
    type?: string;
  }; // Quote/reply message
  duration?: number; // Audio duration in seconds
  callOutcome?: string | null;
  callDuration?: number | null;
  isVideoCall?: boolean | null;
  callParticipants?: unknown[] | null;
}

function getCallLogBodyFields(message: any): Record<string, unknown> {
  if (message?.type !== 'call_log') return {};
  if (message.body && typeof message.body === 'object') return { ...message.body };
  if (typeof message.body !== 'string' || !message.body.trim()) return {};

  try {
    const parsed = JSON.parse(message.body);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function transformApiMessage(message: any): Message {
  const callLogBody = getCallLogBodyFields(message);
  return {
    id: message.id || '',
    fromMe: message.fromMe || false,
    type: message.type || 'chat',
    text: typeof message.body === 'string' ? message.body : '',
    timestamp: message.t ? new Date(message.t * 1000).toISOString() : new Date().toISOString(),
    status: 'sent',
    caption: message.caption || '',
    filename: message.filename || '',
    mimetype: message.mimetype || '',
    filesize: message.filesize || 0,
    mediaKey: message.mediaKey || '',
    author: message.author,
    pushname: message.pushname,
    callOutcome: message.callOutcome ?? callLogBody.callOutcome as string | null | undefined,
    callDuration: message.callDuration ?? callLogBody.callDuration as number | null | undefined,
    isVideoCall: message.isVideoCall ?? callLogBody.isVideoCall as boolean | null | undefined,
    callParticipants: message.callParticipants ?? callLogBody.callParticipants as unknown[] | null | undefined,
  };
}

function getCallOutcomeLabel(outcome?: string | null): string {
  const normalized = String(outcome || '').trim();
  const compact = normalized.toLowerCase().replace(/[\s_-]+/g, '');

  switch (compact) {
    case 'missed':
      return 'Missed';
    case 'rejected':
    case 'declined':
      return 'Rejected';
    case 'acceptedelsewhere':
    case 'answeredelsewhere':
      return 'Accepted Elsewhere';
    case 'accepted':
    case 'answered':
    case 'completed':
    case 'connected':
      return 'Completed';
    case 'ongoing':
    case 'ringing':
      return 'In Progress';
    case 'failed':
      return 'Failed';
    default:
      return normalized || 'Call';
  }
}

function getCallLogId(value: any): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return String(value);

  return getCallLogId(
    value._serialized || value.serialized || value.id || value.key || value.messageId
  );
}

function reconcileMessagesWithCallLogs(messages: Message[], callLogs: any[]): Message[] {
  if (!Array.isArray(callLogs) || callLogs.length === 0) return messages;

  const callLogsById = new Map<string, any>();
  for (const callLog of callLogs) {
    const id = getCallLogId(callLog);
    if (id) callLogsById.set(id, callLog);
  }

  let changedAny = false;
  const reconciledMessages = messages.map(message => {
    if (message.type !== 'call_log') return message;
    const messageId = getCallLogId(message);
    const callLog = messageId ? callLogsById.get(messageId) : undefined;
    if (!callLog) return message;

    const nextMessage = { ...message };
    let changed = false;
    const body = getCallLogBodyFields(message);

    if (callLog.callOutcome !== undefined && nextMessage.callOutcome !== callLog.callOutcome) {
      nextMessage.callOutcome = callLog.callOutcome;
      body.callOutcome = callLog.callOutcome;
      changed = true;
    }
    if (callLog.callDuration !== undefined && nextMessage.callDuration !== callLog.callDuration) {
      nextMessage.callDuration = callLog.callDuration;
      body.callDuration = callLog.callDuration;
      changed = true;
    }
    if (callLog.isVideoCall !== undefined && nextMessage.isVideoCall !== callLog.isVideoCall) {
      nextMessage.isVideoCall = callLog.isVideoCall;
      body.isVideoCall = callLog.isVideoCall;
      changed = true;
    }
    if (changed) {
      nextMessage.text = JSON.stringify(body);
    }
    if (changed) changedAny = true;
    return changed ? nextMessage : message;
  });

  return changedAny ? reconciledMessages : messages;
}

async function refreshCallLogStatuses(messages: Message[]): Promise<Message[]> {
  const callMessageCount = messages.filter(message => message.type === 'call_log').length;
  if (callMessageCount === 0) return messages;

  try {
    const response = await apiClient.getCallLogs(Math.min(200, Math.max(50, callMessageCount * 10)));
    if (response.code === 0) {
      return reconcileMessagesWithCallLogs(messages, response.data || []);
    }
  } catch (error) {
    // Chat history remains usable when call-log reconciliation is temporarily unavailable.
    console.warn('[CallLogReconciliation] Failed to refresh call statuses:', error);
  }
  return messages;
}

interface ContactInfo {
  id: string;
  name: string;
  profilePicThumb?: string;
  formattedPhone?: string;
}

export default function ChatDetail() {
  const { t } = useI18n();
  // Dev mode: useParams gives the real route param.
  // Static export: useParams returns '_chat_' (generated), so fall back to URL parsing.
  const params = useParams();
  const paramId = params?.id as string;
  const getChatIdFromUrl = () => {
    if (typeof window !== 'undefined') {
      const pathParts = window.location.pathname.split('/');
      const chatsIndex = pathParts.indexOf('chats');
      if (chatsIndex !== -1 && pathParts[chatsIndex + 1]) {
        return decodeURIComponent(pathParts[chatsIndex + 1]);
      }
    }
    return '';
  };
  const chatId = paramId && paramId !== '_chat_' ? paramId : getChatIdFromUrl();
  const router = useRouter();
  const { getContactById, getMainIdsByDuplicateId, contactsMap, markChatAsRead } = useContacts();
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingFile, setSendingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [contactName, setContactName] = useState('');
  const [contactInfo, setContactInfo] = useState<ContactInfo | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const isInitialLoad = useRef(true);
  const [isGroupChat, setIsGroupChat] = useState(false);
  const [authorMap, setAuthorMap] = useState<Map<string, ContactInfo>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [selectedLang, setSelectedLang] = useState<string>('en');
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);

  // Media handling states
  const [imagePreview, setImagePreview] = useState<{ show: boolean; url: string; caption: string }>({
    show: false,
    url: '',
    caption: ''
  });
  const [mediaUrls, setMediaUrls] = useState<Map<string, string>>(new Map());
  const [loadingMedia, setLoadingMedia] = useState<Set<string>>(new Set());

  // Language options for translation (shared by message translate & input translate)
  const languageOptions = [
    { code: 'zh', flag: '🇨🇳', name: '中文' },
    { code: 'en', flag: '🇬🇧', name: 'English' },
    { code: 'ms', flag: '🇲🇾', name: 'Bahasa Melayu' },
    { code: 'ta', flag: '🇮🇳', name: 'தமிழ்்' },
    { code: 'es', flag: '🇪🇸', name: 'Español' },
    { code: 'fr', flag: '🇫🇷', name: 'Français' },
    { code: 'de', flag: '🇩🇪', name: 'Deutsch' },
    { code: 'ja', flag: '🇯🇵', name: '日本語' },
    { code: 'ko', flag: '🇰🇷', name: '한국어' },
    { code: 'pt', flag: '🇧🇷', name: 'Português' },
    { code: 'ru', flag: '🇷🇺', name: 'Русский' },
    { code: 'ar', flag: '🇸🇦', name: 'العربية' },
    { code: 'hi', flag: '🇮🇳', name: 'हिन्दी' },
    { code: 'it', flag: '🇮🇹', name: 'Italiano' },
  ];

  // Helper function to format timestamp in a user-friendly way
  const formatMessageTime = (timestamp: string): string => {
    const now = new Date();
    const msgDate = new Date(timestamp);

    // Reset time to compare dates only
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const msgDay = new Date(msgDate.getFullYear(), msgDate.getMonth(), msgDate.getDate());

    const diffTime = today.getTime() - msgDay.getTime();
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    // Format time as HH:MM
    const timeStr = msgDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    if (diffDays === 0) {
      // Today: Show HH:MM
      return timeStr;
    } else if (diffDays === 1) {
      // Yesterday: Show "Yesterday HH:MM"
      return `Yesterday ${timeStr}`;
    } else if (diffDays < 7) {
      // Past 7 days: Show day name + time
      const dayName = msgDate.toLocaleDateString([], { weekday: 'long' });
      return `${dayName} ${timeStr}`;
    } else {
      // Older: Show date + time
      return msgDate.toLocaleDateString([]) + ' ' + timeStr;
    }
  };

  useEffect(() => {
    // Check authentication
    if (!apiClient.isAuthenticated()) {
      router.push('/');
      return;
    }

    // Load contact info from global context
    // Decode URL-encoded chatId first (e.g., 6581634936%40c.us → 6581634936@c.us)
    const decodedChatId = decodeURIComponent(chatId);
    console.log('[Chat Page] Decoding chatId:', { original: chatId, decoded: decodedChatId });

    // Handle duplicate ID mapping: check if chatId is a duplicate ID
    const mainIds = getMainIdsByDuplicateId(decodedChatId);
    const contactIdToUse = mainIds.length > 0 ? mainIds[0] : decodedChatId;
    const currentContact = getContactById(contactIdToUse);
    console.log('[Chat Page] Loading contact info:', { chatId, decodedChatId, mainIds, contactIdToUse, currentContact });
    if (currentContact) {
      setContactInfo(currentContact);
      console.log('[Chat Page] Setting contactName:', currentContact.name);
      setContactName(currentContact.name);
    } else {
      console.log('[Chat Page] Contact not found, using fallback');
      setContactName(`Chat ${chatId.slice(0, 8)}`);
    }

    // Check if this is a group chat
    const isGroup = chatId.includes('@g.us');
    setIsGroupChat(isGroup);

    // For group chats, load all contacts for author mapping
    if (isGroup) {
      apiClient.getContacts().then((contactsResponse) => {
        if (contactsResponse.code === 0) {
          const contacts = contactsResponse.data || [];
          const mapping = new Map<string, ContactInfo>();
          contacts.forEach((c: any) => {
            // Priority: verifiedName → name → pushname → shortName → notifyName → phone → default
            const displayName =
              c.verifiedName && c.verifiedName.length > 0 ? c.verifiedName :
              c.name && c.name.length > 0 ? c.name :
              c.pushname && c.pushname.length > 0 ? c.pushname :
              c.shortName && c.shortName.length > 0 ? c.shortName :
              c.notifyName && c.notifyName.length > 0 ? c.notifyName :
              c.formattedPhone || c.phone || 'Unknown';

            mapping.set(c.id, {
              id: c.id,
              name: displayName,
              profilePicThumb: c.profilePicThumb || '',
              formattedPhone: c.formattedPhone || '',
            });
          });
          setAuthorMap(mapping);
        }
      });
    }

    // Mark this chat as read in localStorage
    markChatAsRead(chatId);

    loadMessages(false);
  }, [chatId, router, getContactById, markChatAsRead]);

  // Re-load contact info when contactsMap is loaded
  useEffect(() => {
    if (contactsMap.size > 0) {
      const currentContact = getContactById(chatId);
      if (currentContact) {
        setContactInfo(currentContact);
        setContactName(currentContact.name);
      }
    }
  }, [contactsMap, chatId, getContactById]);

  useEffect(() => {
    // Only scroll to bottom on initial load, not when loading more messages
    if (isInitialLoad.current && messages.length > 0) {
      scrollToBottom();
      isInitialLoad.current = false;
    }
  }, [messages]);

  // Auto-refresh new messages every 10 seconds
  useEffect(() => {
    // Only start polling after initial load completes
    if (loading || messages.length === 0) return;

    const intervalId = setInterval(async () => {
      // Get the latest message ID (last message in array)
      const latestMessageId = messages[messages.length - 1]?.id;
      if (!latestMessageId) return;

      console.log('[Auto-refresh] Fetching new messages after:', latestMessageId);

      try {
        const response = await apiClient.getChatMessages(
          chatId,
          20, // count
          latestMessageId, // id: fetch messages after this one
          'after' // direction
        );

        if (response.code === 0) {
          const apiMessages = response.data || [];
          const transformedMessages: Message[] = apiMessages.map(transformApiMessage);
          const refreshedMessages = await refreshCallLogStatuses([
            ...messages,
            ...transformedMessages,
          ]);

          if (apiMessages.length > 0 || refreshedMessages !== messages) {
            console.log('[Auto-refresh] Received new messages:', apiMessages.length);

            // Append new messages and apply final call outcomes from device call logs.
            setMessages(refreshedMessages);
            // Mark as read since user is viewing this chat
            const latestTs = apiMessages[apiMessages.length - 1]?.t;
            if (latestTs) {
              markAsRead(chatId, latestTs);
            }
            // Scroll to bottom to show new messages
            scrollToBottom();
          } else {
            console.log('[Auto-refresh] No new messages');
          }
        }
      } catch (error) {
        console.error('[Auto-refresh] Failed to fetch new messages:', error);
      }
    }, 10000); // 10 seconds

    // Cleanup interval on unmount
    return () => clearInterval(intervalId);
  }, [chatId, messages, loading]);

  const loadMessages = async (loadMore: boolean = false) => {
    if (loadMore) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }

    try {
      const limit = 20;
      // Get oldest message id for loadMore
      const oldestMessageId = loadMore && messages.length > 0 ? messages[0].id : undefined;
      const response = await apiClient.getChatMessages(chatId, limit, oldestMessageId, loadMore ? 'before' : undefined);
      if (response.code === 0) {
        const apiMessages = response.data || [];
        // Transform API response to frontend format.
        const transformedMessages: Message[] = await refreshCallLogStatuses(
          apiMessages.map(transformApiMessage)
        );

        if (loadMore) {
          if (transformedMessages.length === 0 || transformedMessages.length < limit) {
            // No more messages: either empty or returned less than requested count
            setHasMore(false);
          }
          if (transformedMessages.length > 0) {
            setMessages((prev) => [...transformedMessages, ...prev]);
            // Mark as not initial load, prevent auto-scroll to bottom
            isInitialLoad.current = false;
          }
        } else {
          setMessages(transformedMessages);
          // Keep isInitialLoad.current = true for initial load scroll
          // Reset hasMore for new chat
          setHasMore(true);
        }
      }
    } catch (error) {
      console.error('Failed to load messages:', error);
      const errorMessage = error instanceof Error ? error.message : t('chat.failedToLoad');
      setError(errorMessage);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  const handleLoadMore = () => {
    if (!loadingMore && messages.length > 0) {
      loadMessages(true);
    }
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // Translate message using API
  const translateMessage = async (messageId: string) => {
    const messageIndex = messages.findIndex(m => m.id === messageId);
    const message = messages[messageIndex];
    // Support translating text messages and media captions (image, video)
    const textToTranslate = message.caption || message.text;
    if (!message || !textToTranslate || message.isTranslating) return;

    // Get 5 messages before current message for context
    const contextStartIndex = Math.max(0, messageIndex - 5);
    const chatContent = messages
      .slice(contextStartIndex, messageIndex)
      .map(msg => ({
        id: msg.id,
        type: msg.type,
        body: msg.text || '',
        caption: msg.caption || '',
        timestamp: Math.floor(new Date(msg.timestamp).getTime() / 1000),
        from: msg.fromMe ? chatId : (msg.author || ''),
        to: msg.fromMe ? (msg.author || chatId) : chatId,
        chatId: chatId,
        fromMe: msg.fromMe,
        author: msg.author,
      }));

    // Update message to show loading state
    setMessages(prev =>
      prev.map(msg =>
        msg.id === messageId
          ? { ...msg, isTranslating: true }
          : msg
      )
    );

    try {
      const response = await apiClient.translateText(
        textToTranslate,
        selectedLang,
        chatContent,
        messageId,
        chatId
      );
      if (response.code === 0 && response.data?.translatedText) {
        setMessages(prev =>
          prev.map(msg =>
            msg.id === messageId
              ? { ...msg, translatedText: response.data.translatedText, isTranslating: false }
              : msg
          )
        );
      } else {
        throw new Error(response.message || t('chat.translationFailed'));
      }
    } catch (error) {
      console.error('Translation failed:', error);
      setMessages(prev =>
        prev.map(msg =>
          msg.id === messageId
            ? { ...msg, isTranslating: false }
            : msg
        )
      );
      setError(t('chat.translationFailed'));
    }
  };

  // Translate input text and replace input
  const translateInput = async () => {
    if (!inputText.trim()) return;

    const originalText = inputText;
    setInputText(''); // Clear input to show loading

    try {
      const response = await apiClient.translateText(originalText, selectedLang);
      if (response.code === 0 && response.data?.translatedText) {
        setInputText(response.data.translatedText);
      } else {
        throw new Error(response.message || t('chat.translationFailed'));
      }
    } catch (error) {
      console.error('Translation failed:', error);
      setInputText(originalText); // Restore original text
      setError(t('chat.translationFailed'));
    }
  };

  // Get media URL for video/audio/document
  const getMediaUrl = async (message: Message): Promise<string | null> => {
    // Check cache first
    if (mediaUrls.has(message.id)) {
      return mediaUrls.get(message.id) || null;
    }

    // Check if already loading
    if (loadingMedia.has(message.id)) {
      return null; // Already loading
    }

    // Start loading
    setLoadingMedia(prev => new Set(prev).add(message.id));

    try {
      // Call API with messageId (backend will fetch full message and handle caching)
      const response = await apiClient.getMedia(message.id, {
        blob: true,
        imageCompress: false
      });

      if (response.code === 0 && response.data?.url) {
        // Cache the URL
        setMediaUrls(prev => new Map(prev).set(message.id, response.data.url));
        return response.data.url;
      } else {
        throw new Error(response.message || 'Failed to get media URL');
      }
    } catch (error) {
      console.error('Failed to get media URL:', error);
      setError('Failed to load media. Please try again.');
      return null;
    } finally {
      setLoadingMedia(prev => {
        const newSet = new Set(prev);
        newSet.delete(message.id);
        return newSet;
      });
    }
  };

  // Handle image click - get URL from API then open preview
  const handleImageClick = async (message: Message) => {
    // First try to get URL from API (for better quality and download support)
    const url = await getMediaUrl(message);

    // Use API URL if available, otherwise fallback to base64
    let imgSrc = '';

    if (url) {
      // Use API URL (cached R2 URL)
      imgSrc = url;
    } else {
      // Fallback to base64 data
      const imgText = message.text || '';
      if (imgText.startsWith('data:image')) {
        imgSrc = imgText;
      } else if (imgText.startsWith('/9j/') || imgText.startsWith('iVBORw0KGgo')) {
        const format = imgText.startsWith('/9j/') ? 'jpeg' : 'png';
        imgSrc = `data:image/${format};base64,${imgText}`;
      }
    }

    if (imgSrc) {
      setImagePreview({
        show: true,
        url: imgSrc,
        caption: message.caption || ''
      });
    }
  };

  // Handle video/audio click - get URL and play
  const handleMediaClick = async (message: Message, messageType: 'video' | 'audio' | 'document') => {
    if (!message.mediaKey) {
      setError('No media key available');
      return;
    }

    const url = await getMediaUrl(message);
    if (!url) {
      return; // Error already set in getMediaUrl
    }

    if (messageType === 'document') {
      // Open document in new window
      window.open(url, '_blank');
    } else if (messageType === 'video' || messageType === 'audio') {
      // Update message with mediaUrl for playback
      setMessages(prev =>
        prev.map(msg =>
          msg.id === message.id
            ? { ...msg, mediaUrl: url } as Message
            : msg
        )
      );
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || sending) return;

    const text = inputText.trim();
    setInputText('');
    setSending(true);

    // Optimistic update
    const tempMessage: Message = {
      id: `temp_${Date.now()}`,
      fromMe: true,
      type: 'chat', // Text messages are chat type
      text,
      timestamp: new Date().toISOString(),
      status: 'pending',
    };
    setMessages((prev) => [...prev, tempMessage]);

    try {
      const response = await apiClient.sendTextMessage(chatId, text);
      if (response.code === 0) {
        // Replace temp message with real message
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === tempMessage.id
              ? { ...tempMessage, status: 'sent', id: response.data?.id || tempMessage.id }
              : msg
          )
        );
      } else {
        // Mark as failed
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === tempMessage.id ? { ...msg, status: 'pending' } : msg
          )
        );
      }
    } catch (error) {
      console.error('Failed to send message:', error);
      const errorMessage = error instanceof Error ? error.message : t('chat.failedToSend');
      setError(errorMessage);
      // Mark as failed
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === tempMessage.id ? { ...msg, status: 'pending' } : msg
        )
      );
    } finally {
      setSending(false);
    }
  };

  const handleSendFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || sendingFile) return;

    // 20MB limit
    if (file.size > 20 * 1024 * 1024) {
      setError(t('chat.fileTooLarge') || 'File too large (max 20MB)');
      return;
    }

    // Use input text as caption
    const caption = inputText.trim();
    if (caption) setInputText('');

    setSendingFile(true);

    // Optimistic message
    const fileType = file.type.startsWith('image/') ? 'image'
      : file.type.startsWith('video/') ? 'video'
      : file.type.startsWith('audio/') ? 'audio'
      : 'document';

    const tempMessage: Message = {
      id: `temp_file_${Date.now()}`,
      fromMe: true,
      type: fileType,
      text: '',
      timestamp: new Date().toISOString(),
      status: 'pending',
      caption,
      filename: file.name,
      filesize: file.size,
      mimetype: file.type,
    };
    setMessages((prev) => [...prev, tempMessage]);

    try {
      const response = await apiClient.sendFileMessage(chatId, file, caption);
      if (response.code === 0) {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === tempMessage.id
              ? { ...tempMessage, status: 'sent', id: response.data?.id || tempMessage.id }
              : msg
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((msg) => msg.id === tempMessage.id ? { ...msg, status: 'pending' } : msg)
        );
        setError(response.message || 'Failed to send file');
      }
    } catch (error) {
      console.error('Failed to send file:', error);
      setMessages((prev) =>
        prev.map((msg) => msg.id === tempMessage.id ? { ...msg, status: 'pending' } : msg)
      );
      setError(error instanceof Error ? error.message : 'Failed to send file');
    } finally {
      setSendingFile(false);
      // Reset file input so the same file can be re-selected
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Auto-dismiss error after 5 seconds
  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => setError(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [error]);

  return (
    <div className="min-h-screen bg-whatsapp-gray flex flex-col">
      {/* Error Alert */}
      {error && (
        <div className="bg-red-500 text-white px-4 py-3 text-sm font-medium flex items-center justify-between">
          <div className="flex items-center gap-2">
            <IoAlertCircleOutline className="w-5 h-5" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => setError(null)}
            className="text-white/80 hover:text-white"
          >
            <IoCloseOutline className="w-5 h-5" />
          </button>
        </div>
      )}
      {/* Header */}
      <div className="bg-whatsapp-darkgreen text-white px-4 py-3 sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.back()}
            className="text-white/90 hover:text-white"
          >
            <IoArrowBackOutline className="w-6 h-6" />
          </button>
          {/* Contact Avatar */}
          {contactInfo?.profilePicThumb ? (
            <img
              src={contactInfo.profilePicThumb}
              alt={contactInfo.name}
              className="w-10 h-10 rounded-full object-cover"
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center text-white font-semibold">
              {contactName.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="flex-1">
            <h2 className="font-semibold">{contactName || chatId.slice(0, 10)}</h2>
            {contactInfo?.formattedPhone && (
              <p className="text-xs text-white/70">{contactInfo.formattedPhone}</p>
            )}
            {isGroupChat && (
              <p className="text-xs text-white/70">{t('chats.groupChat')}</p>
            )}
          </div>
          <button className="text-white/90 hover:text-white">
            <IoEllipsisHorizontal className="w-6 h-6" />
          </button>
        </div>
      </div>

      {/* Messages Area */}
      <div
        ref={messagesContainerRef}
        className="flex-1 overflow-y-auto px-4 py-4"
        style={{ backgroundImage: 'url("data:image/svg+xml,%3Csvg width=\'60\' height=\'60\' viewBox=\'0 0 60 60\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cg fill=\'none\' fill-rule=\'evenodd\'%3E%3Cg fill=\'%23ece5dd\' fill-opacity=\'0.4\'%3E%3Cpath d=\'M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z\'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")' }}
      >
        {/* Load More Button */}
        {!loading && messages.length > 0 && (
          <div className="flex justify-center mb-4">
            {hasMore ? (
              <button
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="bg-whatsapp-green text-white px-4 py-2 rounded-full text-sm font-semibold hover:bg-whatsapp-darkgreen transition-colors disabled:opacity-50"
              >
                {loadingMore ? t('chats.loadingMore') : t('chat.loadMore')}
              </button>
            ) : (
              <div className="text-whatsapp-darkgray text-sm py-2 px-4 bg-white rounded-full shadow-sm">
                {t('chat.noMoreMessages')}
              </div>
            )}
          </div>
        )}

        {/* Messages */}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="text-whatsapp-darkgray">{t('chats.loading')}</div>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex items-center justify-center py-20">
            <div className="text-whatsapp-darkgray text-center">
              <p className="text-lg mb-2">{t('chat.noMessagesYet')}</p>
              <p className="text-sm">{t('chat.startConversation')}</p>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.fromMe ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[75%] px-3 py-2 rounded-lg ${
                    message.fromMe
                      ? 'bg-whatsapp-lightgreen text-gray-800'
                      : 'bg-white text-gray-800'
                  }`}
                >
                  {/* Group chat: show author name */}
                  {isGroupChat && !message.fromMe && message.author && (
                    <div className="text-xs font-semibold text-gray-600 mb-1">
                      {authorMap.get(message.author)?.name || message.pushname || message.author.split('@')[0]}
                    </div>
                  )}
                  {/* Quote/Reply Message */}
                  {message.quotedMessage && (
                    <div className="relative pl-4 mb-2 border-l-4 border-gray-300 py-1">
                      <div className="text-xs text-gray-500 mb-1">
                        {message.quotedMessage.pushname || message.quotedMessage.author?.split('@')[0] || 'Unknown'}
                      </div>
                      <div className="text-sm text-gray-600 truncate max-w-[250px]">
                        {message.quotedMessage.type === 'image' && <div className="flex items-center gap-2"><IoImageOutline className="w-4 h-4" /><span>Image</span></div>}
                        {message.quotedMessage.type === 'video' && <div className="flex items-center gap-2"><IoVideocamOutline className="w-4 h-4" /><span>Video</span></div>}
                        {(message.quotedMessage.type === 'audio' || message.quotedMessage.type === 'ptt') && <div className="flex items-center gap-2"><IoMicOutline className="w-4 h-4" /><span>Audio</span></div>}
                        {message.quotedMessage.text && <span className="line-clamp-2">{message.quotedMessage.text}</span>}
                      </div>
                    </div>
                  )}
                  {/* Message content based on type */}
                  {message.type === 'image' && (
                    <div className="space-y-2">
                      {(() => {
                        // Check if body is base64 image data
                        const imgText = message.text || '';
                        let imgSrc = '';

                        // Case 1: Already has data URI prefix
                        if (imgText.startsWith('data:image')) {
                          imgSrc = imgText;
                        }
                        // Case 2: Raw base64 data (JPEG, PNG, etc.)
                        else if (imgText.startsWith('/9j/') || imgText.startsWith('iVBORw0KGgo')) {
                          // Detect format from magic bytes
                          const format = imgText.startsWith('/9j/') ? 'jpeg' : 'png';
                          imgSrc = `data:image/${format};base64,${imgText}`;
                        }

                        // Render image if we have a valid source
                        if (imgSrc) {
                          return (
                            <img
                              src={imgSrc}
                              alt={message.caption || 'Image'}
                              className="max-w-full rounded-lg cursor-pointer hover:opacity-90 transition-opacity"
                              loading="lazy"
                              onClick={() => handleImageClick(message)}
                              onError={(e) => {
                                console.error('Failed to load image:', e);
                              }}
                            />
                          );
                        }

                        // Fallback: show icon if no valid image source
                        return (
                          <div className="text-whatsapp-darkgray text-sm flex items-center gap-2">
                            <IoImageOutline className="w-6 h-6" />
                            <span>Image</span>
                            {message.filesize && (
                              <span className="text-xs">({(message.filesize / 1024).toFixed(1)} KB)</span>
                            )}
                          </div>
                        );
                      })()}
                      {message.caption && (
                        <>
                          <p className="text-sm whitespace-pre-wrap">{message.caption}</p>
                          {/* Translated caption */}
                          {message.translatedText && (
                            <p className="text-sm whitespace-pre-wrap text-gray-500 mt-1 border-t border-gray-200 pt-1">
                              {message.translatedText}
                            </p>
                          )}
                          {/* Translation controls for image caption */}
                          {!message.translatedText && (
                            <div className="flex items-center gap-2 mt-2">
                              <button
                                onClick={() => translateMessage(message.id)}
                                className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-100 transition-colors"
                                title="Translate caption"
                                disabled={message.isTranslating}
                              >
                                {message.isTranslating ? (
                                  <>
                                    <IoRefreshOutline className="w-3 h-3 animate-spin" />
                                    {t('chat.translating')}
                                  </>
                                ) : (
                                  <>
                                    <MdTranslate className="w-3 h-3" />
                                    {t('chat.translate')}
                                  </>
                                )}
                              </button>
                              <select
                                value={selectedLang}
                                onChange={(e) => setSelectedLang(e.target.value)}
                                className="text-xs text-gray-600 border border-gray-300 rounded px-2 py-1 hover:bg-gray-50 transition-colors"
                              >
                                {languageOptions.map(lang => (
                                  <option key={lang.code} value={lang.code}>
                                    {lang.flag} {lang.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {message.type === 'video' && (
                    <div className="space-y-2">
                      {(message as any).mediaUrl ? (
                        // Show video player if URL loaded
                        <video
                          controls
                          className="max-w-full rounded-lg"
                          src={(message as any).mediaUrl}
                        />
                      ) : (
                        // Show clickable icon to load video
                        <div
                          className="text-whatsapp-darkgray text-sm flex items-center gap-2 cursor-pointer hover:bg-gray-100 p-2 rounded-lg transition-colors"
                          onClick={() => handleMediaClick(message, 'video')}
                        >
                          <IoVideocamOutline className="w-6 h-6" />
                          <span>Video</span>
                          {message.filesize && (
                            <span className="text-xs">({(message.filesize / 1024).toFixed(1)} KB)</span>
                          )}
                          {loadingMedia.has(message.id) && (
                            <IoRefreshOutline className="w-4 h-4 animate-spin ml-2" />
                          )}
                        </div>
                      )}
                      {message.caption && (
                        <>
                          <p className="text-sm whitespace-pre-wrap">{message.caption}</p>
                          {/* Translated caption */}
                          {message.translatedText && (
                            <p className="text-sm whitespace-pre-wrap text-gray-500 mt-1 border-t border-gray-200 pt-1">
                              {message.translatedText}
                            </p>
                          )}
                          {/* Translation controls for video caption */}
                          {!message.translatedText && (
                            <div className="flex items-center gap-2 mt-2">
                              <button
                                onClick={() => translateMessage(message.id)}
                                className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-100 transition-colors"
                                title="Translate caption"
                                disabled={message.isTranslating}
                              >
                                {message.isTranslating ? (
                                  <>
                                    <IoRefreshOutline className="w-3 h-3 animate-spin" />
                                    {t('chat.translating')}
                                  </>
                                ) : (
                                  <>
                                    <MdTranslate className="w-3 h-3" />
                                    {t('chat.translate')}
                                  </>
                                )}
                              </button>
                              <select
                                value={selectedLang}
                                onChange={(e) => setSelectedLang(e.target.value)}
                                className="text-xs text-gray-600 border border-gray-300 rounded px-2 py-1 hover:bg-gray-50 transition-colors"
                              >
                                {languageOptions.map(lang => (
                                  <option key={lang.code} value={lang.code}>
                                    {lang.flag} {lang.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {message.type === 'audio' && (
                    <div className="space-y-2">
                      {(message as any).mediaUrl ? (
                        // Show audio player if URL loaded
                        <div className="text-whatsapp-darkgray text-sm flex items-center gap-2">
                          <IoMicOutline className="w-6 h-6" />
                          <span>Audio</span>
                          {/* Play/Pause button */}
                          <button
                            onClick={() => {
                              const audioEl = document.getElementById(`audio-${message.id}`) as HTMLAudioElement;
                              if (audioEl) {
                              if (playingAudioId === message.id) {
                                audioEl.pause();
                                setPlayingAudioId(null);
                              } else {
                                // Pause any currently playing audio
                                document.querySelectorAll('audio').forEach(a => (a as HTMLAudioElement).pause());
                                audioEl.play();
                                setPlayingAudioId(message.id);
                              }
                              }
                            }}
                            className="ml-2 text-whatsapp-green hover:text-whatsapp-darkgreen"
                          >
                            {playingAudioId === message.id ? <IoPause className="w-5 h-5" /> : <IoPlay className="w-5 h-5" />}
                          </button>
                        </div>
                      ) : (
                        // Show clickable icon to load audio
                        <div
                          className="text-whatsapp-darkgray text-sm flex items-center gap-2 cursor-pointer hover:bg-gray-100 p-2 rounded-lg transition-colors"
                          onClick={() => handleMediaClick(message, 'audio')}
                        >
                          <IoMicOutline className="w-6 h-6" />
                          <span>Audio</span>
                          {message.filesize && (
                            <span className="text-xs">({(message.filesize / 1024).toFixed(1)} KB)</span>
                          )}
                          {loadingMedia.has(message.id) && (
                            <IoRefreshOutline className="w-4 h-4 animate-spin ml-2" />
                          )}
                        </div>
                      )}
                      {/* Hidden audio element */}
                      <audio
                        id={`audio-${message.id}`}
                        className="hidden"
                        onEnded={() => setPlayingAudioId(null)}
                      >
                        {(message as any).mediaUrl && <source src={(message as any).mediaUrl} type="audio/mpeg" />}
                      </audio>
                      {message.caption && (
                        <>
                          <p className="text-sm whitespace-pre-wrap">{message.caption}</p>
                          {/* Translated caption */}
                          {message.translatedText && (
                            <p className="text-sm whitespace-pre-wrap text-gray-500 mt-1 border-t border-gray-200 pt-1">
                              {message.translatedText}
                            </p>
                          )}
                          {/* Translation controls for audio caption */}
                          {!message.translatedText && (
                            <div className="flex items-center gap-2 mt-2">
                              <button
                                onClick={() => translateMessage(message.id)}
                                className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-100 transition-colors"
                                title="Translate caption"
                                disabled={message.isTranslating}
                              >
                                {message.isTranslating ? (
                                  <>
                                    <IoRefreshOutline className="w-3 h-3 animate-spin" />
                                    {t('chat.translating')}
                                  </>
                                ) : (
                                  <>
                                    <MdTranslate className="w-3 h-3" />
                                    {t('chat.translate')}
                                  </>
                                )}
                              </button>
                              <select
                                value={selectedLang}
                                onChange={(e) => setSelectedLang(e.target.value)}
                                className="text-xs text-gray-600 border border-gray-300 rounded px-2 py-1 hover:bg-gray-50 transition-colors"
                              >
                                {languageOptions.map(lang => (
                                  <option key={lang.code} value={lang.code}>
                                    {lang.flag} {lang.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {message.type === 'document' && (
                    <div className="space-y-2">
                      <div
                        className="text-whatsapp-darkgray text-sm flex items-center gap-2 cursor-pointer hover:bg-gray-100 p-2 rounded-lg transition-colors"
                        onClick={() => handleMediaClick(message, 'document')}
                      >
                        <IoDocumentTextOutline className="w-6 h-6" />
                        <span>Document</span>
                        {message.filename && <span className="text-xs truncate max-w-[200px]">{message.filename}</span>}
                        {message.filesize && (
                          <span className="text-xs">({(message.filesize / 1024).toFixed(1)} KB)</span>
                        )}
                        {loadingMedia.has(message.id) && (
                          <IoRefreshOutline className="w-4 h-4 animate-spin ml-2" />
                        )}
                      </div>
                      {message.caption && (
                        <>
                          <p className="text-sm whitespace-pre-wrap">{message.caption}</p>
                          {/* Translated caption */}
                          {message.translatedText && (
                            <p className="text-sm whitespace-pre-wrap text-gray-500 mt-1 border-t border-gray-200 pt-1">
                              {message.translatedText}
                            </p>
                          )}
                          {/* Translation controls for document caption */}
                          {!message.translatedText && (
                            <div className="flex items-center gap-2 mt-2">
                              <button
                                onClick={() => translateMessage(message.id)}
                                className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-100 transition-colors"
                                title="Translate caption"
                                disabled={message.isTranslating}
                              >
                                {message.isTranslating ? (
                                  <>
                                    <IoRefreshOutline className="w-3 h-3 animate-spin" />
                                    {t('chat.translating')}
                                  </>
                                ) : (
                                  <>
                                    <MdTranslate className="w-3 h-3" />
                                    {t('chat.translate')}
                                  </>
                                )}
                              </button>
                              <select
                                value={selectedLang}
                                onChange={(e) => setSelectedLang(e.target.value)}
                                className="text-xs text-gray-600 border border-gray-300 rounded px-2 py-1 hover:bg-gray-50 transition-colors"
                              >
                                {languageOptions.map(lang => (
                                  <option key={lang.code} value={lang.code}>
                                    {lang.flag} {lang.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {/* PTT messages render as audio with play button */}
                  {message.type === 'ptt' && (
                    <div className="space-y-2">
                      <div className="text-whatsapp-darkgray text-sm flex items-center gap-2">
                        <IoMicOutline className="w-6 h-6" />
                        <span>Voice Note</span>
                        {message.filesize && (
                          <span className="text-xs">({(message.filesize / 1024).toFixed(1)} KB)</span>
                        )}
                        {/* Play/Pause button */}
                        <button
                          onClick={() => {
                            const audioEl = document.getElementById(`audio-${message.id}`) as HTMLAudioElement;
                            if (audioEl) {
                            if (playingAudioId === message.id) {
                              audioEl.pause();
                              setPlayingAudioId(null);
                            } else {
                              // Pause any currently playing audio
                              document.querySelectorAll('audio').forEach(a => (a as HTMLAudioElement).pause());
                              audioEl.play();
                              setPlayingAudioId(message.id);
                            }
                            }
                          }}
                          className="ml-2 text-whatsapp-green hover:text-whatsapp-darkgreen"
                        >
                          {playingAudioId === message.id ? <IoPause className="w-5 h-5" /> : <IoPlay className="w-5 h-5" />}
                        </button>
                        {/* Duration display */}
                        {(message as any).duration && (
                          <span className="text-xs ml-auto">{(message as any).duration}s</span>
                        )}
                      </div>
                      {/* Hidden audio element */}
                      <audio
                        id={`audio-${message.id}`}
                        className="hidden"
                        onEnded={() => setPlayingAudioId(null)}
                      >
                        {(message as any).mediaUrl && <source src={(message as any).mediaUrl} type="audio/mpeg" />}
                      </audio>
                      {message.caption && (
                        <>
                          <p className="text-sm whitespace-pre-wrap">{message.caption}</p>
                          {/* Translated caption */}
                          {message.translatedText && (
                            <p className="text-sm whitespace-pre-wrap text-gray-500 mt-1 border-t border-gray-200 pt-1">
                              {message.translatedText}
                            </p>
                          )}
                          {/* Translation controls for PTT caption */}
                          {!message.translatedText && (
                            <div className="flex items-center gap-2 mt-2">
                              <button
                                onClick={() => translateMessage(message.id)}
                                className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-100 transition-colors"
                                title="Translate caption"
                                disabled={message.isTranslating}
                              >
                                {message.isTranslating ? (
                                  <>
                                    <IoRefreshOutline className="w-3 h-3 animate-spin" />
                                    {t('chat.translating')}
                                  </>
                                ) : (
                                  <>
                                    <MdTranslate className="w-3 h-3" />
                                    {t('chat.translate')}
                                  </>
                                )}
                              </button>
                              <select
                                value={selectedLang}
                                onChange={(e) => setSelectedLang(e.target.value)}
                                className="text-xs text-gray-600 border border-gray-300 rounded px-2 py-1 hover:bg-gray-50 transition-colors"
                              >
                                {languageOptions.map(lang => (
                                  <option key={lang.code} value={lang.code}>
                                    {lang.flag} {lang.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {message.type === 'vcard' && (
                    <div className="space-y-2">
                      <div className="text-whatsapp-darkgray text-sm flex items-center gap-2">
                        <IoPersonOutline className="w-6 h-6" />
                        <span>Contact</span>
                      </div>
                      <p className="text-sm">{message.text}</p>
                    </div>
                  )}
                  {message.type === 'location' && (
                    <div className="space-y-2">
                      <div className="text-whatsapp-darkgray text-sm flex items-center gap-2">
                        <IoLocationOutline className="w-6 h-6" />
                        <span>Location</span>
                      </div>
                      {message.caption || message.text ? (
                        <>
                          <p className="text-sm whitespace-pre-wrap">{message.caption || message.text}</p>
                          {/* Translated caption/text */}
                          {message.translatedText && (
                            <p className="text-sm whitespace-pre-wrap text-gray-500 mt-1 border-t border-gray-200 pt-1">
                              {message.translatedText}
                            </p>
                          )}
                          {/* Translation controls for location caption/text */}
                          {!message.translatedText && (
                            <div className="flex items-center gap-2 mt-2">
                              <button
                                onClick={() => translateMessage(message.id)}
                                className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-100 transition-colors"
                                title="Translate"
                                disabled={message.isTranslating}
                              >
                                {message.isTranslating ? (
                                  <>
                                    <IoRefreshOutline className="w-3 h-3 animate-spin" />
                                    {t('chat.translating')}
                                  </>
                                ) : (
                                  <>
                                    <MdTranslate className="w-3 h-3" />
                                    {t('chat.translate')}
                                  </>
                                )}
                              </button>
                              <select
                                value={selectedLang}
                                onChange={(e) => setSelectedLang(e.target.value)}
                                className="text-xs text-gray-600 border border-gray-300 rounded px-2 py-1 hover:bg-gray-50 transition-colors"
                              >
                                {languageOptions.map(lang => (
                                  <option key={lang.code} value={lang.code}>
                                    {lang.flag} {lang.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </>
                      ) : null}
                    </div>
                  )}
                  {message.type === 'call_log' && (
                    <div className="flex min-w-[180px] items-center gap-3 py-1">
                      <div className={`flex h-10 w-10 items-center justify-center rounded-full ${
                        getCallOutcomeLabel(message.callOutcome) === 'Missed'
                          ? 'bg-red-100 text-red-600'
                          : 'bg-green-100 text-green-600'
                      }`}>
                        {message.isVideoCall ? (
                          <IoVideocamOutline className="h-5 w-5" />
                        ) : (
                          <IoCallOutline className="h-5 w-5" />
                        )}
                      </div>
                      <div>
                        <p className="text-sm font-semibold">
                          {getCallOutcomeLabel(message.callOutcome)}
                        </p>
                        <p className="text-xs text-gray-500">
                          {message.isVideoCall ? 'Video call' : 'Voice call'}
                          {message.callDuration !== undefined &&
                            message.callDuration !== null &&
                            Number(message.callDuration) > 0 && (
                              <> · {Number(message.callDuration)}s</>
                            )}
                        </p>
                      </div>
                    </div>
                  )}
                  {(message.type === 'chat' || message.type === 'unknown') && (
                    <>
                      <p className="text-sm break-words whitespace-pre-wrap">{message.text}</p>
                      {/* Translated text displayed below original */}
                      {message.translatedText && (
                        <p className="text-sm break-words whitespace-pre-wrap text-gray-500 mt-1 border-t border-gray-200 pt-1">
                          {message.translatedText}
                        </p>
                      )}
                      {/* Translation controls row */}
                      {message.type === 'chat' && message.text && !message.translatedText && (
                        <div className="flex items-center gap-2 mt-2">
                          <button
                            onClick={() => translateMessage(message.id)}
                            className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-100 transition-colors"
                            title="Translate"
                            disabled={message.isTranslating}
                          >
                            {message.isTranslating ? (
                              <>
                                <IoRefreshOutline className="w-3 h-3 animate-spin" />
                                Translating...
                              </>
                            ) : (
                              <>
                                <MdTranslate className="w-3 h-3" />
                                Translate
                              </>
                            )}
                          </button>
                          <select
                            value={selectedLang}
                            onChange={(e) => setSelectedLang(e.target.value)}
                            className="text-xs text-gray-600 border border-gray-300 rounded px-2 py-1 hover:bg-gray-50 transition-colors"
                          >
                            {languageOptions.map(lang => (
                              <option key={lang.code} value={lang.code}>
                                {lang.flag} {lang.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </>
                  )}
                  <div className="flex items-center justify-end gap-1 mt-1">
                    <span className="text-xs text-gray-500">
                      {formatMessageTime(message.timestamp)}
                    </span>
                    {message.fromMe && message.status && (
                      message.status === 'read' ? (
                        <MdOutlineDoneAll className="w-4 h-4 text-blue-500" />
                      ) : (
                        <MdOutlineCheck className="w-4 h-4 text-gray-500" />
                      )
                    )}
                  </div>
                </div>
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Input Area - Fixed at bottom */}
      <div className="bg-white px-4 py-3 flex items-center gap-2 border-t border-gray-200 sticky bottom-0 z-20">
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip,.rar"
          onChange={handleSendFile}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="text-whatsapp-darkgray hover:text-gray-600 disabled:opacity-50"
          disabled={sendingFile}
        >
          {sendingFile
            ? <div className="w-6 h-6 border-2 border-whatsapp-green border-t-transparent rounded-full animate-spin" />
            : <IoAttach className="w-6 h-6" />
          }
        </button>

        <form onSubmit={handleSendMessage} className="flex-1 flex gap-2">
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={t('chat.typePlaceholder')}
            className="flex-1 px-4 py-2 bg-gray-100 rounded-full text-sm focus:outline-none focus:ring-2 focus:ring-whatsapp-green"
            disabled={sending}
          />
          <button
            type="button"
            onClick={translateInput}
            disabled={!inputText.trim() || sending}
            className="text-gray-500 hover:text-gray-700 p-2 disabled:opacity-50 disabled:cursor-not-allowed"
            title="Translate"
          >
            <MdTranslate className="w-5 h-5" />
          </button>

          {/* Language selector */}
          <select
            value={selectedLang}
            onChange={(e) => setSelectedLang(e.target.value)}
            className="text-xs text-gray-600 bg-gray-50 px-2 py-2 rounded border border-gray-200 focus:outline-none focus:ring-2 focus:ring-whatsapp-green"
          >
            {languageOptions.map(lang => (
              <option key={lang.code} value={lang.code}>
                {lang.flag} {lang.name}
              </option>
            ))}
          </select>

          <button
            type="submit"
            disabled={!inputText.trim() || sending}
            className="bg-whatsapp-green text-white p-2 rounded-full hover:bg-whatsapp-darkgreen transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <IoSend className="w-5 h-5" />
          </button>
        </form>
      </div>

      {/* Image Preview Modal */}
      {imagePreview.show && (
        <div
          className="fixed inset-0 bg-black/90 z-50 flex flex-col items-center justify-center p-4"
          onClick={() => setImagePreview({ show: false, url: '', caption: '' })}
        >
          <div className="relative max-w-4xl w-full max-h-full flex flex-col">
            {/* Header with close and download buttons */}
            <div className="flex justify-end gap-2 flex-shrink-0">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  // Download image
                  const link = document.createElement('a');
                  link.href = imagePreview.url;
                  link.download = `image_${Date.now()}.jpg`;
                  link.target = '_blank';
                  link.click();
                }}
                className="text-white hover:text-gray-300 transition-colors p-2 rounded-lg hover:bg-white/10"
                title="Download"
              >
                <IoDocumentTextOutline className="w-6 h-6" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setImagePreview({ show: false, url: '', caption: '' });
                }}
                className="text-white hover:text-gray-300 transition-colors p-2 rounded-lg hover:bg-white/10"
                title="Close (Esc)"
              >
                <IoCloseOutline className="w-6 h-6" />
              </button>
            </div>

            {/* Image container - centered */}
            <div className="flex-1 flex items-center justify-center bg-black rounded-lg overflow-hidden min-h-0 my-2">
              <img
                src={imagePreview.url}
                alt={imagePreview.caption || 'Preview'}
                className="max-w-full max-h-full object-contain"
                onClick={(e) => e.stopPropagation()}
              />
            </div>

            {/* Caption below image with scroll */}
            {imagePreview.caption && (
              <div className="flex-shrink-0 max-h-24 overflow-y-auto">
                <p className="text-white text-sm whitespace-pre-wrap p-2">{imagePreview.caption}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
