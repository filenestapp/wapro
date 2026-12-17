'use client';

import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import {
  Paperclip,
  Send,
  Image as ImageIcon,
  Video,
  Phone,
  FileText,
  MapPin,
  User,
  Mic,
  RefreshCw,
  ArrowLeft,
  X,
  AlertCircle,
  MoreHorizontal,
  Play,
  Pause,
  Languages,
  Check,
  CheckCheck,
  Clock,
  RotateCcw,
  Download,
  ArrowDown,
  Copy,
  Sparkles,
  ExternalLink,
  MessageSquare,
} from 'lucide-react';
import { apiClient, ApiError } from '@/lib/api';
import { useContacts, ContactInfo } from '@/lib/contactsContext';
import { markAsRead } from '@/lib/unreadTracker';
import { useI18n } from '@/components/I18nProvider';
import Avatar from '@/components/Avatar';

interface Message {
  id: string;
  fromMe: boolean;
  type:
    | 'chat'
    | 'image'
    | 'video'
    | 'audio'
    | 'document'
    | 'ptt'
    | 'vcard'
    | 'location'
    | 'contacts'
    | 'call_log'
    | 'revoked'
    | 'ciphertext'
    | 'unknown';
  text: string;
  timestamp: string;
  status?: 'sent' | 'delivered' | 'read' | 'pending' | 'failed';
  caption?: string;
  filename?: string;
  mimetype?: string;
  filesize?: number;
  mediaKey?: string;
  mediaUrl?: string;
  author?: string;
  pushname?: string;
  translatedText?: string;
  isTranslating?: boolean;
  pendingFile?: File;
  quotedMessage?: {
    id: string;
    text?: string;
    author?: string;
    pushname?: string;
    type?: string;
  };
  duration?: number;
  callOutcome?: string | null;
  callDuration?: number | null;
  isVideoCall?: boolean | null;
  callParticipants?: unknown[] | null;
}

interface CommercialNotice {
  code: string;
  message: string;
  feature?: string;
  remaining?: number;
  limit?: number;
}

const LANGUAGE_OPTIONS = [
  { code: 'zh', name: '中文' },
  { code: 'en', name: 'English' },
  { code: 'ms', name: 'Bahasa Melayu' },
  { code: 'ta', name: 'தமிழ்' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
  { code: 'pt', name: 'Português' },
  { code: 'ru', name: 'Русский' },
  { code: 'ar', name: 'العربية' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'it', name: 'Italiano' },
];

const BILLING_PORTAL_URL = 'https://admin-portal.wapro.ai/billing';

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
    callOutcome: message.callOutcome ?? (callLogBody.callOutcome as string | null | undefined),
    callDuration: message.callDuration ?? (callLogBody.callDuration as number | null | undefined),
    isVideoCall: message.isVideoCall ?? (callLogBody.isVideoCall as boolean | null | undefined),
    callParticipants: message.callParticipants ?? (callLogBody.callParticipants as unknown[] | null | undefined),
  };
}

function getCallOutcomeKey(outcome?: string | null): { key: string; fallback: string; isMissed: boolean } {
  const normalized = String(outcome || '').trim();
  const compact = normalized.toLowerCase().replace(/[\s_-]+/g, '');

  switch (compact) {
    case 'missed':
      return { key: 'call.missed', fallback: 'Missed', isMissed: true };
    case 'rejected':
    case 'declined':
      return { key: 'call.rejected', fallback: 'Rejected', isMissed: true };
    case 'acceptedelsewhere':
    case 'answeredelsewhere':
      return { key: 'call.acceptedElsewhere', fallback: 'Accepted Elsewhere', isMissed: false };
    case 'accepted':
    case 'answered':
    case 'completed':
    case 'connected':
      return { key: 'call.completed', fallback: 'Completed', isMissed: false };
    case 'ongoing':
    case 'ringing':
      return { key: 'call.inProgress', fallback: 'In Progress', isMissed: false };
    case 'failed':
      return { key: 'call.failed', fallback: 'Failed', isMissed: true };
    default:
      return { key: 'call.default', fallback: normalized || 'Call', isMissed: false };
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
  const reconciledMessages = messages.map((message) => {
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
      changedAny = true;
    }
    return changed ? nextMessage : message;
  });

  return changedAny ? reconciledMessages : messages;
}

async function refreshCallLogStatuses(messages: Message[]): Promise<Message[]> {
  const callMessageCount = messages.filter((message) => message.type === 'call_log').length;
  if (callMessageCount === 0) return messages;

  try {
    const response = await apiClient.getCallLogs(Math.min(200, Math.max(50, callMessageCount * 10)));
    if (response.code === 0) {
      return reconcileMessagesWithCallLogs(messages, response.data || []);
    }
  } catch (err) {
    console.warn('[CallLogReconciliation] Failed to refresh call statuses:', err);
  }
  return messages;
}

interface ChatPanelProps {
  chatId: string;
  onBack?: () => void;
  showBackButton?: boolean;
}

export default function ChatPanel({ chatId, onBack, showBackButton = true }: ChatPanelProps) {
  const { t } = useI18n();
  const { getContactById, getMainIdsByDuplicateId, contactsMap, markChatAsRead } = useContacts();

  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingFile, setSendingFile] = useState(false);
  const [translatingInput, setTranslatingInput] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [contactName, setContactName] = useState('');
  const [contactInfo, setContactInfo] = useState<ContactInfo | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isInitialLoad = useRef(true);
  const [isGroupChat, setIsGroupChat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commercialNotice, setCommercialNotice] = useState<CommercialNotice | null>(null);
  const [selectedLang, setSelectedLang] = useState<string>('en');
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const [imagePreview, setImagePreview] = useState<{ show: boolean; url: string; caption: string }>({
    show: false,
    url: '',
    caption: '',
  });
  const [mediaUrls, setMediaUrls] = useState<Map<string, string>>(new Map());
  const [loadingMedia, setLoadingMedia] = useState<Set<string>>(new Set());

  const decodedChatId = useMemo(() => {
    try {
      return decodeURIComponent(chatId);
    } catch {
      return chatId;
    }
  }, [chatId]);

  const formatMessageTime = useCallback(
    (timestamp: string): string => {
      const now = new Date();
      const msgDate = new Date(timestamp);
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

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  const handleApiError = useCallback(
    (err: unknown, fallbackMsg: string): string => {
      if (err instanceof ApiError && err.isCommercialGate) {
        setCommercialNotice({
          code: String(err.code),
          message: err.message,
          feature: err.feature,
          remaining: err.remaining,
          limit: err.limit,
        });
        return err.message;
      }
      return err instanceof Error ? err.message : fallbackMsg;
    },
    []
  );

  const loadMessages = useCallback(
    async (isLoadMore = false, oldestId?: string) => {
      if (!chatId) return;
      if (isLoadMore) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setLoadError(null);
      }

      try {
        const limit = 20;
        const response = await apiClient.getChatMessages(
          chatId,
          limit,
          isLoadMore ? oldestId : undefined,
          isLoadMore ? 'before' : undefined
        );
        if (response.code === 0) {
          const apiMessages = response.data || [];
          const transformedMessages: Message[] = await refreshCallLogStatuses(
            apiMessages.map(transformApiMessage)
          );

          if (isLoadMore) {
            if (transformedMessages.length === 0 || transformedMessages.length < limit) {
              setHasMore(false);
            }
            if (transformedMessages.length > 0) {
              setMessages((prev) => [...transformedMessages, ...prev]);
              isInitialLoad.current = false;
            }
          } else {
            setMessages(transformedMessages);
            setHasMore(transformedMessages.length >= limit);
          }
        }
      } catch (err) {
        console.error('Failed to load messages:', err);
        const msg = handleApiError(err, t('chat.failedToLoad'));
        if (!isLoadMore) {
          setLoadError(msg);
        } else {
          setError(msg);
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [chatId, handleApiError, t]
  );

  // Initialize chat when chatId changes
  useEffect(() => {
    if (!chatId) return;

    isInitialLoad.current = true;
    setMessages([]);
    setLoadError(null);
    setError(null);
    setCommercialNotice(null);
    setHasMore(true);
    setMenuOpen(false);
    setImagePreview({ show: false, url: '', caption: '' });

    const mainIds = getMainIdsByDuplicateId(decodedChatId);
    const contactIdToUse = mainIds.length > 0 ? mainIds[0] : decodedChatId;
    const currentContact = getContactById(contactIdToUse);
    if (currentContact) {
      setContactInfo(currentContact);
      setContactName(currentContact.name);
    } else {
      setContactInfo(null);
      setContactName(decodedChatId.split('@')[0] || `Chat ${chatId.slice(0, 8)}`);
    }

    setIsGroupChat(decodedChatId.includes('@g.us'));
    markChatAsRead(chatId);
    loadMessages(false);
  }, [chatId, decodedChatId, getContactById, getMainIdsByDuplicateId, markChatAsRead, loadMessages]);

  // Sync contact info once contactsMap loads
  useEffect(() => {
    if (contactsMap.size > 0) {
      const mainIds = getMainIdsByDuplicateId(decodedChatId);
      const contactIdToUse = mainIds.length > 0 ? mainIds[0] : decodedChatId;
      const currentContact = getContactById(contactIdToUse) || getContactById(chatId);
      if (currentContact) {
        setContactInfo(currentContact);
        setContactName(currentContact.name);
      }
    }
  }, [contactsMap, chatId, decodedChatId, getContactById, getMainIdsByDuplicateId]);

  useEffect(() => {
    if (isInitialLoad.current && messages.length > 0) {
      scrollToBottom();
      isInitialLoad.current = false;
    }
  }, [messages, scrollToBottom]);

  // Auto-refresh new messages every 10 seconds
  useEffect(() => {
    if (loading || messages.length === 0) return;

    const intervalId = setInterval(async () => {
      const serverMessages = messages.filter((m) => !m.id.startsWith('temp_'));
      const latestMessageId = serverMessages[serverMessages.length - 1]?.id;
      if (!latestMessageId) return;

      try {
        const response = await apiClient.getChatMessages(chatId, 20, latestMessageId, 'after');
        if (response.code === 0) {
          const apiMessages = response.data || [];
          const transformedMessages: Message[] = apiMessages.map(transformApiMessage);
          const refreshedMessages = await refreshCallLogStatuses([
            ...messages,
            ...transformedMessages,
          ]);

          if (apiMessages.length > 0 || refreshedMessages !== messages) {
            setMessages(refreshedMessages);
            const latestTs = apiMessages[apiMessages.length - 1]?.t;
            if (latestTs) {
              markAsRead(chatId, latestTs);
            }
            if (apiMessages.length > 0) {
              scrollToBottom();
            }
          }
        }
      } catch (err) {
        console.error('[Auto-refresh] Failed to fetch new messages:', err);
      }
    }, 10000);

    return () => clearInterval(intervalId);
  }, [chatId, messages, loading, scrollToBottom]);

  // Close image preview on Escape & close dropdown on Escape / outside click
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (imagePreview.show) {
          setImagePreview({ show: false, url: '', caption: '' });
        }
        if (menuOpen) {
          setMenuOpen(false);
        }
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [imagePreview.show, menuOpen]);

  // Auto-dismiss transient error after 5 seconds
  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => setError(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [error]);

  const handleLoadMore = () => {
    if (!loadingMore && messages.length > 0) {
      loadMessages(true, messages[0].id);
    }
  };

  const translateMessage = async (messageId: string) => {
    const messageIndex = messages.findIndex((m) => m.id === messageId);
    const message = messages[messageIndex];
    const textToTranslate = message?.caption || message?.text;
    if (!message || !textToTranslate || message.isTranslating) return;

    const contextStartIndex = Math.max(0, messageIndex - 5);
    const chatContent = messages.slice(contextStartIndex, messageIndex).map((msg) => ({
      id: msg.id,
      type: msg.type,
      body: msg.text || '',
      caption: msg.caption || '',
      timestamp: Math.floor(new Date(msg.timestamp).getTime() / 1000),
      from: msg.fromMe ? chatId : msg.author || '',
      to: msg.fromMe ? msg.author || chatId : chatId,
      chatId,
      fromMe: msg.fromMe,
      author: msg.author,
    }));

    setMessages((prev) =>
      prev.map((msg) => (msg.id === messageId ? { ...msg, isTranslating: true } : msg))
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
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId
              ? { ...msg, translatedText: response.data.translatedText, isTranslating: false }
              : msg
          )
        );
      } else {
        throw new Error(response.message || t('chat.translationFailed'));
      }
    } catch (err) {
      console.error('Translation failed:', err);
      setMessages((prev) =>
        prev.map((msg) => (msg.id === messageId ? { ...msg, isTranslating: false } : msg))
      );
      const msg = handleApiError(err, t('chat.translationFailed'));
      if (!(err instanceof ApiError && err.isCommercialGate)) {
        setError(msg);
      }
    }
  };

  const translateInput = async () => {
    if (!inputText.trim() || translatingInput) return;

    const originalText = inputText;
    setTranslatingInput(true);

    try {
      const response = await apiClient.translateText(originalText, selectedLang);
      if (response.code === 0 && response.data?.translatedText) {
        setInputText(response.data.translatedText);
      } else {
        throw new Error(response.message || t('chat.translationFailed'));
      }
    } catch (err) {
      console.error('Translation failed:', err);
      setInputText(originalText);
      const msg = handleApiError(err, t('chat.translationFailed'));
      if (!(err instanceof ApiError && err.isCommercialGate)) {
        setError(msg);
      }
    } finally {
      setTranslatingInput(false);
    }
  };

  const getMediaUrl = async (message: Message): Promise<string | null> => {
    if (mediaUrls.has(message.id)) {
      return mediaUrls.get(message.id) || null;
    }
    if (loadingMedia.has(message.id)) {
      return null;
    }

    setLoadingMedia((prev) => new Set(prev).add(message.id));

    try {
      const response = await apiClient.getMedia(message.id, {
        blob: true,
        imageCompress: false,
      });

      if (response.code === 0 && response.data?.url) {
        setMediaUrls((prev) => new Map(prev).set(message.id, response.data.url));
        return response.data.url;
      } else {
        throw new Error(response.message || 'Failed to get media URL');
      }
    } catch (err) {
      console.error('Failed to get media URL:', err);
      const msg = handleApiError(err, 'Failed to load media. Please try again.');
      if (!(err instanceof ApiError && err.isCommercialGate)) {
        setError(msg);
      }
      return null;
    } finally {
      setLoadingMedia((prev) => {
        const next = new Set(prev);
        next.delete(message.id);
        return next;
      });
    }
  };

  const handleImageClick = async (message: Message) => {
    const url = await getMediaUrl(message);
    let imgSrc = '';

    if (url) {
      imgSrc = url;
    } else {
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
        caption: message.caption || '',
      });
    }
  };

  const handleMediaClick = async (message: Message, messageType: 'video' | 'audio' | 'document') => {
    if (!message.mediaKey) {
      setError('No media key available');
      return;
    }

    const url = await getMediaUrl(message);
    if (!url) return;

    if (messageType === 'document') {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      setMessages((prev) =>
        prev.map((msg) => (msg.id === message.id ? { ...msg, mediaUrl: url } : msg))
      );
    }
  };

  const dispatchTextSend = async (tempId: string, text: string) => {
    try {
      const response = await apiClient.sendTextMessage(chatId, text);
      if (response.code === 0) {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === tempId
              ? { ...msg, status: 'sent', id: response.data?.id || tempId }
              : msg
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((msg) => (msg.id === tempId ? { ...msg, status: 'failed' } : msg))
        );
        setError(response.message || t('chat.failedToSend'));
      }
    } catch (err) {
      console.error('Failed to send message:', err);
      const msg = handleApiError(err, t('chat.failedToSend'));
      if (!(err instanceof ApiError && err.isCommercialGate)) {
        setError(msg);
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m))
      );
    }
  };

  const dispatchFileSend = async (tempId: string, file: File, caption: string) => {
    try {
      const response = await apiClient.sendFileMessage(chatId, file, caption);
      if (response.code === 0) {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === tempId
              ? { ...msg, status: 'sent', pendingFile: undefined, id: response.data?.id || tempId }
              : msg
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((msg) => (msg.id === tempId ? { ...msg, status: 'failed' } : msg))
        );
        setError(response.message || t('chat.failedToSend'));
      }
    } catch (err) {
      console.error('Failed to send file:', err);
      const msg = handleApiError(err, t('chat.failedToSend'));
      if (!(err instanceof ApiError && err.isCommercialGate)) {
        setError(msg);
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m))
      );
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || sending) return;

    const text = inputText.trim();
    const tempId = `temp_${Date.now()}`;
    setInputText('');
    setSending(true);

    const tempMessage: Message = {
      id: tempId,
      fromMe: true,
      type: 'chat',
      text,
      timestamp: new Date().toISOString(),
      status: 'pending',
    };
    setMessages((prev) => [...prev, tempMessage]);
    setTimeout(scrollToBottom, 50);

    try {
      await dispatchTextSend(tempId, text);
    } finally {
      setSending(false);
    }
  };

  const handleSendFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || sendingFile) return;

    if (file.size > 20 * 1024 * 1024) {
      setError(t('chat.fileTooLarge'));
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const caption = inputText.trim();
    if (caption) setInputText('');
    setSendingFile(true);

    const fileType = file.type.startsWith('image/')
      ? 'image'
      : file.type.startsWith('video/')
      ? 'video'
      : file.type.startsWith('audio/')
      ? 'audio'
      : 'document';

    const tempId = `temp_file_${Date.now()}`;
    const tempMessage: Message = {
      id: tempId,
      fromMe: true,
      type: fileType,
      text: '',
      timestamp: new Date().toISOString(),
      status: 'pending',
      caption,
      filename: file.name,
      filesize: file.size,
      mimetype: file.type,
      pendingFile: file,
    };
    setMessages((prev) => [...prev, tempMessage]);
    setTimeout(scrollToBottom, 50);

    try {
      await dispatchFileSend(tempId, file, caption);
    } finally {
      setSendingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const retrySendMessage = async (messageId: string) => {
    const failedMsg = messages.find((m) => m.id === messageId);
    if (!failedMsg || failedMsg.status !== 'failed') return;

    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, status: 'pending' } : m))
    );

    if (failedMsg.pendingFile) {
      await dispatchFileSend(messageId, failedMsg.pendingFile, failedMsg.caption || '');
    } else if (failedMsg.text) {
      await dispatchTextSend(messageId, failedMsg.text);
    }
  };

  const handleCopyChatId = async () => {
    try {
      await navigator.clipboard.writeText(decodedChatId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
    setMenuOpen(false);
  };

  const renderTranslationSection = (message: Message, sourceText?: string) => {
    if (!sourceText) return null;

    if (message.translatedText) {
      return (
        <p className="text-sm break-words whitespace-pre-wrap text-[#46435C] mt-1.5 pt-1.5 border-t border-[#E8E6F2]">
          {message.translatedText}
        </p>
      );
    }

    return (
      <div className="mt-1.5 flex items-center">
        <button
          type="button"
          onClick={() => translateMessage(message.id)}
          disabled={message.isTranslating}
          title={t('chat.translate')}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5B3BEA] hover:text-[#4A2BC9] bg-[#F5F3FC] hover:bg-[#E5DEFF]/70 px-2 py-0.5 rounded-md transition-colors disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
        >
          {message.isTranslating ? (
            <>
              <RefreshCw className="w-3 h-3 animate-spin" />
              <span>{t('chat.translating')}</span>
            </>
          ) : (
            <>
              <Languages className="w-3 h-3" />
              <span>{t('chat.translate')}</span>
            </>
          )}
        </button>
      </div>
    );
  };

  const renderAudioPlayer = (message: Message, label: string) => {
    const hasUrl = Boolean(message.mediaUrl);
    return (
      <div className="space-y-2">
        {hasUrl ? (
          <div className="text-[#46435C] text-sm flex items-center gap-2">
            <Mic className="w-5 h-5 text-[#5B3BEA] flex-shrink-0" />
            <span>{label}</span>
            <button
              type="button"
              onClick={() => {
                const audioEl = document.getElementById(`audio-${message.id}`) as HTMLAudioElement;
                if (!audioEl) return;
                if (playingAudioId === message.id) {
                  audioEl.pause();
                  setPlayingAudioId(null);
                } else {
                  document.querySelectorAll('audio').forEach((a) => (a as HTMLAudioElement).pause());
                  audioEl.play();
                  setPlayingAudioId(message.id);
                }
              }}
              className="ml-1 p-1.5 rounded-full bg-[#F3F0FF] text-[#5B3BEA] hover:bg-[#E5DEFF] transition-colors"
              aria-label={playingAudioId === message.id ? 'Pause' : 'Play'}
            >
              {playingAudioId === message.id ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            {message.duration ? (
              <span className="text-xs text-[#6B6882] ml-auto tabular-nums">{message.duration}s</span>
            ) : null}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => handleMediaClick(message, 'audio')}
            className="text-[#46435C] text-sm flex items-center gap-2 cursor-pointer hover:bg-[#F5F3FC] p-2 rounded-lg transition-colors w-full text-left"
          >
            <Mic className="w-5 h-5 text-[#5B3BEA] flex-shrink-0" />
            <span>{label}</span>
            {message.filesize ? (
              <span className="text-xs text-[#6B6882] tabular-nums">
                ({(message.filesize / 1024).toFixed(1)} KB)
              </span>
            ) : null}
            {loadingMedia.has(message.id) && (
              <RefreshCw className="w-4 h-4 animate-spin ml-auto text-[#5B3BEA]" />
            )}
          </button>
        )}
        <audio
          id={`audio-${message.id}`}
          className="hidden"
          onEnded={() => setPlayingAudioId(null)}
        >
          {message.mediaUrl && <source src={message.mediaUrl} type="audio/mpeg" />}
        </audio>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full w-full min-w-0 bg-[#FAF9FF] relative">
      {/* Header */}
      <header className="bg-white border-b border-[#E8E6F2] px-3 sm:px-4 py-2.5 flex-shrink-0 z-10">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          {showBackButton && onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label={t('chat.back')}
              className="lg:hidden p-1.5 -ml-1 rounded-lg text-[#46435C] hover:text-[#16132B] hover:bg-[#F5F3FC] transition-colors flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}

          <Avatar
            src={contactInfo?.profilePicThumb}
            name={contactName || decodedChatId.slice(0, 8)}
            size="md"
          />

          <div className="flex-1 min-w-0">
            <h2 className="font-semibold text-sm sm:text-base text-[#16132B] truncate">
              {contactName || decodedChatId.slice(0, 12)}
            </h2>
            {contactInfo?.formattedPhone ? (
              <p className="text-xs text-[#6B6882] truncate tabular-nums">{contactInfo.formattedPhone}</p>
            ) : isGroupChat ? (
              <p className="text-xs text-[#6B6882] truncate">{t('chats.groupChat')}</p>
            ) : null}
          </div>

          {/* Single Target Translation Language Selector in Header */}
          <div className="relative inline-flex items-center flex-shrink-0">
            <Languages className="w-3.5 h-3.5 text-[#5B3BEA] absolute left-2.5 pointer-events-none" />
            <select
              value={selectedLang}
              onChange={(e) => setSelectedLang(e.target.value)}
              aria-label={t('chat.targetLanguage')}
              title={t('chat.targetLanguage')}
              className="text-xs font-medium text-[#16132B] bg-[#F5F3FC] hover:bg-[#F3F0FF] border border-[#E8E6F2] rounded-lg pl-7 pr-2 py-1.5 max-w-[118px] sm:max-w-[148px] truncate cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
            >
              {LANGUAGE_OPTIONS.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.name}
                </option>
              ))}
            </select>
          </div>

          {/* Wired More Actions Dropdown */}
          <div className="relative flex-shrink-0" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={t('chat.moreActions')}
              aria-expanded={menuOpen}
              className="p-2 rounded-lg text-[#46435C] hover:text-[#16132B] hover:bg-[#F5F3FC] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-48 bg-white rounded-xl border border-[#E8E6F2] shadow-lg py-1 z-30"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    loadMessages(false);
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs font-medium text-[#16132B] hover:bg-[#F3F0FF] hover:text-[#5B3BEA] flex items-center gap-2 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {t('chat.refreshMessages')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    scrollToBottom();
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs font-medium text-[#16132B] hover:bg-[#F3F0FF] hover:text-[#5B3BEA] flex items-center gap-2 transition-colors"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                  {t('chat.scrollToBottom')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleCopyChatId}
                  className="w-full px-3.5 py-2 text-left text-xs font-medium text-[#16132B] hover:bg-[#F3F0FF] hover:text-[#5B3BEA] flex items-center gap-2 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedId ? t('chat.copiedChatId') : t('chat.copyChatId')}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Commercial Paywall / Quota Banner (402 / 429) */}
      {commercialNotice && (
        <div
          role="alert"
          className="bg-[#FEF2F2] border-b border-[#FECACA] px-4 py-3 flex flex-wrap items-center justify-between gap-3 flex-shrink-0"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div className="w-7 h-7 rounded-lg bg-[#FEE2E2] text-[#DC2626] flex items-center justify-center flex-shrink-0 mt-0.5">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#991B1B]">
                {commercialNotice.code === 'AI_QUOTA_EXCEEDED'
                  ? t('commercial.quotaTitle')
                  : t('commercial.upgradeTitle')}
              </p>
              <p className="text-xs text-[#B42318] mt-0.5">
                {commercialNotice.code === 'AI_QUOTA_EXCEEDED' &&
                typeof commercialNotice.remaining === 'number' &&
                typeof commercialNotice.limit === 'number'
                  ? t('commercial.quotaDetails', {
                      remaining: commercialNotice.remaining,
                      limit: commercialNotice.limit,
                    })
                  : commercialNotice.message}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <a
              href={BILLING_PORTAL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 bg-[#5B3BEA] hover:bg-[#4A2BC9] text-white text-xs font-medium px-3 py-1.5 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
            >
              <span>
                {commercialNotice.code === 'AI_QUOTA_EXCEEDED'
                  ? t('commercial.upgradeCta')
                  : t('commercial.manageBilling')}
              </span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="button"
              onClick={() => setCommercialNotice(null)}
              aria-label={t('commercial.dismiss')}
              className="p-1 text-[#B42318] hover:text-[#7F1D1D] rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Transient Error Banner */}
      {error && (
        <div
          role="alert"
          className="bg-[#FEE2E2] border-b border-[#FECACA] text-[#B42318] px-4 py-2.5 text-xs sm:text-sm font-medium flex items-center justify-between gap-2 flex-shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-[#DC2626]" />
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label={t('commercial.dismiss')}
            className="text-[#B42318] hover:text-[#7F1D1D] flex-shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 bg-[#FAF9FF]">
        {/* Load More Pill */}
        {!loading && messages.length > 0 && (
          <div className="flex justify-center mb-4">
            {hasMore ? (
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="bg-white border border-[#E8E6F2] text-[#5B3BEA] hover:bg-[#F3F0FF] px-4 py-1.5 rounded-full text-xs font-medium shadow-2xs transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
              >
                {loadingMore ? t('chats.loadingMore') : t('chat.loadMore')}
              </button>
            ) : (
              <div className="text-[#6B6882] text-xs py-1.5 px-3.5 bg-white border border-[#E8E6F2] rounded-full">
                {t('chat.noMoreMessages')}
              </div>
            )}
          </div>
        )}

        {/* Messages Skeleton / Error / Empty / List */}
        {loading ? (
          <div className="space-y-3 py-2" aria-label={t('chats.loading')}>
            {Array.from({ length: 6 }).map((_, idx) => {
              const isRight = idx % 2 === 1;
              return (
                <div key={idx} className={`flex ${isRight ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`rounded-2xl p-3.5 animate-pulse space-y-2 ${
                      isRight
                        ? 'w-52 sm:w-64 bg-[#F3F0FF] border border-[#E8E6F2]'
                        : 'w-56 sm:w-72 bg-white border border-[#E8E6F2]'
                    }`}
                  >
                    <div className="h-3 bg-[#E8E6F2]/80 rounded w-4/5" />
                    <div className="h-3 bg-[#E8E6F2]/60 rounded w-3/5" />
                  </div>
                </div>
              );
            })}
          </div>
        ) : loadError && messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
            <div className="w-11 h-11 rounded-xl bg-[#FEE2E2] text-[#DC2626] flex items-center justify-center mb-3">
              <AlertCircle className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[#16132B] mb-1">{t('chat.failedToLoad')}</p>
            <p className="text-xs text-[#6B6882] mb-4 max-w-xs">{loadError}</p>
            <button
              type="button"
              onClick={() => loadMessages(false)}
              className="inline-flex items-center gap-1.5 bg-[#5B3BEA] hover:bg-[#4A2BC9] text-white text-xs font-medium px-4 py-2 rounded-lg transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t('chats.retry')}
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
            <div className="w-11 h-11 rounded-xl bg-[#F3F0FF] text-[#5B3BEA] flex items-center justify-center mb-3">
              <MessageSquare className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[#16132B] mb-1">{t('chat.noMessagesYet')}</p>
            <p className="text-xs text-[#6B6882]">{t('chat.startConversation')}</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {messages.map((message) => {
              const isFailed = message.status === 'failed';
              return (
                <div
                  key={message.id}
                  className={`flex ${message.fromMe ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[82%] sm:max-w-[72%] px-3.5 py-2.5 rounded-2xl border ${
                      isFailed
                        ? 'bg-[#FEF2F2] border-[#FECACA] text-[#16132B] rounded-tr-sm'
                        : message.fromMe
                        ? 'bg-[#F3F0FF] border-[#E2DCFD] text-[#16132B] rounded-tr-sm'
                        : 'bg-white border-[#E8E6F2] text-[#16132B] rounded-tl-sm shadow-2xs'
                    }`}
                  >
                    {/* Group chat author name */}
                    {isGroupChat && !message.fromMe && message.author && (
                      <div className="text-xs font-semibold text-[#5B3BEA] mb-1">
                        {contactsMap.get(message.author)?.name ||
                          message.pushname ||
                          message.author.split('@')[0]}
                      </div>
                    )}

                    {/* Quoted message */}
                    {message.quotedMessage && (
                      <div className="relative pl-3 mb-2 border-l-[3px] border-[#5B3BEA]/50 py-1 bg-[#FAF9FF] rounded-r-md pr-2">
                        <div className="text-[11px] font-medium text-[#5B3BEA] mb-0.5">
                          {message.quotedMessage.pushname ||
                            message.quotedMessage.author?.split('@')[0] ||
                            'Unknown'}
                        </div>
                        <div className="text-xs text-[#46435C] truncate max-w-[240px]">
                          {message.quotedMessage.type === 'image' && (
                            <span className="inline-flex items-center gap-1">
                              <ImageIcon className="w-3.5 h-3.5" />
                              {t('media.image')}
                            </span>
                          )}
                          {message.quotedMessage.type === 'video' && (
                            <span className="inline-flex items-center gap-1">
                              <Video className="w-3.5 h-3.5" />
                              {t('media.video')}
                            </span>
                          )}
                          {(message.quotedMessage.type === 'audio' ||
                            message.quotedMessage.type === 'ptt') && (
                            <span className="inline-flex items-center gap-1">
                              <Mic className="w-3.5 h-3.5" />
                              {t('media.audio')}
                            </span>
                          )}
                          {message.quotedMessage.text && (
                            <span className="line-clamp-2">{message.quotedMessage.text}</span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Image */}
                    {message.type === 'image' && (
                      <div className="space-y-2">
                        {(() => {
                          const imgText = message.text || '';
                          let imgSrc = '';
                          if (imgText.startsWith('data:image')) {
                            imgSrc = imgText;
                          } else if (
                            imgText.startsWith('/9j/') ||
                            imgText.startsWith('iVBORw0KGgo')
                          ) {
                            const format = imgText.startsWith('/9j/') ? 'jpeg' : 'png';
                            imgSrc = `data:image/${format};base64,${imgText}`;
                          }

                          if (imgSrc) {
                            return (
                              <img
                                src={imgSrc}
                                alt={message.caption || t('media.image')}
                                className="max-w-full rounded-xl cursor-pointer hover:opacity-95 transition-opacity border border-[#E8E6F2]"
                                loading="lazy"
                                onClick={() => handleImageClick(message)}
                              />
                            );
                          }

                          return (
                            <div className="text-[#46435C] text-sm flex items-center gap-2">
                              <ImageIcon className="w-5 h-5 text-[#5B3BEA]" />
                              <span>{message.filename || t('media.image')}</span>
                              {message.filesize ? (
                                <span className="text-xs text-[#6B6882] tabular-nums">
                                  ({(message.filesize / 1024).toFixed(1)} KB)
                                </span>
                              ) : null}
                            </div>
                          );
                        })()}
                        {message.caption && (
                          <div>
                            <p className="text-sm whitespace-pre-wrap break-words">{message.caption}</p>
                            {renderTranslationSection(message, message.caption)}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Video */}
                    {message.type === 'video' && (
                      <div className="space-y-2">
                        {message.mediaUrl ? (
                          <video controls className="max-w-full rounded-xl" src={message.mediaUrl} />
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleMediaClick(message, 'video')}
                            className="text-[#46435C] text-sm flex items-center gap-2 cursor-pointer hover:bg-[#F5F3FC] p-2 rounded-lg transition-colors w-full text-left"
                          >
                            <Video className="w-5 h-5 text-[#5B3BEA] flex-shrink-0" />
                            <span className="truncate">{message.filename || t('media.video')}</span>
                            {message.filesize ? (
                              <span className="text-xs text-[#6B6882] tabular-nums">
                                ({(message.filesize / 1024).toFixed(1)} KB)
                              </span>
                            ) : null}
                            {loadingMedia.has(message.id) && (
                              <RefreshCw className="w-4 h-4 animate-spin ml-auto text-[#5B3BEA]" />
                            )}
                          </button>
                        )}
                        {message.caption && (
                          <div>
                            <p className="text-sm whitespace-pre-wrap break-words">{message.caption}</p>
                            {renderTranslationSection(message, message.caption)}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Audio */}
                    {message.type === 'audio' && (
                      <div className="space-y-2">
                        {renderAudioPlayer(message, t('media.audio'))}
                        {message.caption && (
                          <div>
                            <p className="text-sm whitespace-pre-wrap break-words">{message.caption}</p>
                            {renderTranslationSection(message, message.caption)}
                          </div>
                        )}
                      </div>
                    )}

                    {/* PTT Voice Note */}
                    {message.type === 'ptt' && (
                      <div className="space-y-2">
                        {renderAudioPlayer(message, t('media.voiceNote'))}
                        {message.caption && (
                          <div>
                            <p className="text-sm whitespace-pre-wrap break-words">{message.caption}</p>
                            {renderTranslationSection(message, message.caption)}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Document */}
                    {message.type === 'document' && (
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() => handleMediaClick(message, 'document')}
                          className="text-[#46435C] text-sm flex items-center gap-2 cursor-pointer hover:bg-[#F5F3FC] p-2 rounded-lg transition-colors w-full text-left"
                        >
                          <FileText className="w-5 h-5 text-[#5B3BEA] flex-shrink-0" />
                          <span className="truncate max-w-[200px]">
                            {message.filename || t('media.document')}
                          </span>
                          {message.filesize ? (
                            <span className="text-xs text-[#6B6882] tabular-nums flex-shrink-0">
                              ({(message.filesize / 1024).toFixed(1)} KB)
                            </span>
                          ) : null}
                          {loadingMedia.has(message.id) && (
                            <RefreshCw className="w-4 h-4 animate-spin ml-auto text-[#5B3BEA]" />
                          )}
                        </button>
                        {message.caption && (
                          <div>
                            <p className="text-sm whitespace-pre-wrap break-words">{message.caption}</p>
                            {renderTranslationSection(message, message.caption)}
                          </div>
                        )}
                      </div>
                    )}

                    {/* vCard */}
                    {message.type === 'vcard' && (
                      <div className="space-y-1.5">
                        <div className="text-[#46435C] text-sm flex items-center gap-2 font-medium">
                          <User className="w-4 h-4 text-[#5B3BEA]" />
                          <span>{t('media.contact')}</span>
                        </div>
                        <p className="text-sm break-words">{message.text}</p>
                      </div>
                    )}

                    {/* Location */}
                    {message.type === 'location' && (
                      <div className="space-y-1.5">
                        <div className="text-[#46435C] text-sm flex items-center gap-2 font-medium">
                          <MapPin className="w-4 h-4 text-[#5B3BEA]" />
                          <span>{t('media.location')}</span>
                        </div>
                        {(message.caption || message.text) && (
                          <div>
                            <p className="text-sm whitespace-pre-wrap break-words">
                              {message.caption || message.text}
                            </p>
                            {renderTranslationSection(message, message.caption || message.text)}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Call log */}
                    {message.type === 'call_log' && (() => {
                      const outcome = getCallOutcomeKey(message.callOutcome);
                      return (
                        <div className="flex min-w-[180px] items-center gap-3 py-0.5">
                          <div
                            className={`flex h-9 w-9 items-center justify-center rounded-full flex-shrink-0 ${
                              outcome.isMissed
                                ? 'bg-[#FEE2E2] text-[#DC2626]'
                                : 'bg-[#ECFDF5] text-[#16A34A]'
                            }`}
                          >
                            {message.isVideoCall ? (
                              <Video className="h-4 w-4" />
                            ) : (
                              <Phone className="h-4 w-4" />
                            )}
                          </div>
                          <div>
                            <p className="text-sm font-semibold text-[#16132B]">
                              {t(outcome.key, { defaultValue: outcome.fallback })}
                            </p>
                            <p className="text-xs text-[#6B6882] tabular-nums">
                              {message.isVideoCall ? t('call.videoCall') : t('call.voiceCall')}
                              {message.callDuration !== undefined &&
                                message.callDuration !== null &&
                                Number(message.callDuration) > 0 && (
                                  <> · {Number(message.callDuration)}s</>
                                )}
                            </p>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Text / Unknown */}
                    {(message.type === 'chat' || message.type === 'unknown') && (
                      <div>
                        <p className="text-sm break-words whitespace-pre-wrap">{message.text}</p>
                        {message.type === 'chat' && renderTranslationSection(message, message.text)}
                      </div>
                    )}

                    {/* Bubble Footer: Timestamp & Delivery Status */}
                    <div className="flex items-center justify-end gap-1.5 mt-1.5">
                      <span className="text-[11px] text-[#6B6882] tabular-nums">
                        {formatMessageTime(message.timestamp)}
                      </span>
                      {message.fromMe && message.status && (
                        message.status === 'failed' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#DC2626]">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>{t('chat.messageFailed')}</span>
                            <button
                              type="button"
                              onClick={() => retrySendMessage(message.id)}
                              className="inline-flex items-center gap-0.5 underline hover:text-[#991B1B] font-semibold ml-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] rounded"
                            >
                              <RotateCcw className="w-3 h-3" />
                              {t('chat.retrySend')}
                            </button>
                          </span>
                        ) : message.status === 'pending' ? (
                          <Clock className="w-3.5 h-3.5 text-[#6B6882]" />
                        ) : message.status === 'read' ? (
                          <CheckCheck className="w-3.5 h-3.5 text-[#5B3BEA]" />
                        ) : message.status === 'delivered' ? (
                          <CheckCheck className="w-3.5 h-3.5 text-[#16A34A]" />
                        ) : (
                          <Check className="w-3.5 h-3.5 text-[#6B6882]" />
                        )
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="bg-white border-t border-[#E8E6F2] px-3 sm:px-4 py-2.5 flex items-center gap-2 flex-shrink-0">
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
          disabled={sendingFile}
          title={t('chat.attachFile')}
          aria-label={t('chat.attachFile')}
          className="p-2 rounded-lg text-[#46435C] hover:text-[#5B3BEA] hover:bg-[#F3F0FF] transition-colors disabled:opacity-50 flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
        >
          {sendingFile ? (
            <RefreshCw className="w-5 h-5 animate-spin text-[#5B3BEA]" />
          ) : (
            <Paperclip className="w-5 h-5" />
          )}
        </button>

        <form onSubmit={handleSendMessage} className="flex-1 min-w-0 flex items-center gap-2">
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={t('chat.typePlaceholder')}
            disabled={sending || translatingInput}
            className="flex-1 min-w-0 px-3.5 py-2 bg-[#F5F3FC] border border-[#E8E6F2] rounded-xl text-sm text-[#16132B] placeholder-[#6B6882] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#5B3BEA] focus:border-[#5B3BEA] transition-colors"
          />

          <button
            type="button"
            onClick={translateInput}
            disabled={!inputText.trim() || sending || translatingInput}
            title={t('chat.translateInput')}
            aria-label={t('chat.translateInput')}
            className="p-2 rounded-lg text-[#46435C] hover:text-[#5B3BEA] hover:bg-[#F3F0FF] transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]"
          >
            {translatingInput ? (
              <RefreshCw className="w-4 h-4 animate-spin text-[#5B3BEA]" />
            ) : (
              <Languages className="w-5 h-5" />
            )}
          </button>

          <button
            type="submit"
            disabled={!inputText.trim() || sending}
            title={t('chat.sendButton')}
            aria-label={t('chat.sendButton')}
            className="bg-[#5B3BEA] hover:bg-[#4A2BC9] active:bg-[#3C20B0] text-white p-2.5 rounded-xl transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus-visible:ring-offset-1"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>

      {/* Image Preview Lightbox */}
      {imagePreview.show && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-[#16132B]/90 backdrop-blur-xs z-50 flex flex-col items-center justify-center p-4"
          onClick={() => setImagePreview({ show: false, url: '', caption: '' })}
        >
          <div className="relative max-w-4xl w-full max-h-full flex flex-col">
            <div className="flex justify-end gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const link = document.createElement('a');
                  link.href = imagePreview.url;
                  link.download = `image_${Date.now()}.jpg`;
                  link.target = '_blank';
                  link.click();
                }}
                className="text-white hover:text-[#E5DEFF] transition-colors p-2 rounded-lg hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#7C63F7]"
                title={t('chat.downloadImage')}
                aria-label={t('chat.downloadImage')}
              >
                <Download className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setImagePreview({ show: false, url: '', caption: '' });
                }}
                className="text-white hover:text-[#E5DEFF] transition-colors p-2 rounded-lg hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#7C63F7]"
                title={t('chat.closePreview')}
                aria-label={t('chat.closePreview')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 flex items-center justify-center bg-black/60 rounded-xl overflow-hidden min-h-0 my-2">
              <img
                src={imagePreview.url}
                alt={imagePreview.caption || t('media.image')}
                className="max-w-full max-h-full object-contain"
                onClick={(e) => e.stopPropagation()}
              />
            </div>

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
