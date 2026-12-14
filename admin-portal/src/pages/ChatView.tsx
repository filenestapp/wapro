import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Button,
  Spin,
  message,
  Tooltip,
  Space,
  Image,
  Modal,
} from 'antd';
import {
  ArrowLeftOutlined,
  ReloadOutlined,
  UserOutlined,
  PhoneOutlined,
  FileImageOutlined,
  FileTextOutlined,
  VideoCameraOutlined,
  FileOutlined,
  PlayCircleOutlined,
  EnvironmentOutlined,
  UserAddOutlined,
  SoundOutlined,
  DeleteOutlined,
  LockOutlined,
  SendOutlined,
  LinkOutlined,
} from '@ant-design/icons';
import apiService from '../services/api';
import {
  type MessageBodyKind,
  getRenderableBodyUrl,
  getImageSourceFromBody,
  getMessageBodyKind,
  getUrlFileName,
  getUrlDisplayLabel,
  normalizeMessageBody,
  resolveMessageBodyKind,
} from '../utils/messageBody';

interface ChatMessage {
  id: string;
  chatId: string;
  from: string;
  to: string;
  body: string;
  type: string;
  timestamp: number;
  isFromMe: boolean;
  isMedia: boolean;
  ack: number;
  hasReaction: boolean;
  isForwarded: boolean;
  extra?: any;
  updatedAt: string;
  version: number;
  deleted: boolean;
  source: string;
  quotedMessageId: string;
  // Extended fields
  caption?: string;
  mimetype?: string;
  filename?: string;
  filesize?: number;
  author?: string;
  pushname?: string;
  duration?: number;
  quoteMsg?: ChatMessage;
  lat?: number;
  lng?: number;
  loc?: string;
}

// WhatsApp double-check SVG icon
const DoubleCheckIcon = ({ color }: { color: string }) => (
  <svg viewBox="0 0 16 11" height="11" width="16" style={{ marginLeft: '3px' }}>
    <path d="M11.071.653a.457.457 0 0 0-.304-.102.493.493 0 0 0-.381.178l-6.19 7.636-2.011-2.095a.434.434 0 0 0-.329-.137.484.484 0 0 0-.354.149.484.484 0 0 0-.134.343c0 .131.043.247.134.343l2.357 2.456a.453.453 0 0 0 .329.137.484.484 0 0 0 .381-.178l6.49-8.018a.484.484 0 0 0 .134-.343.493.493 0 0 0-.122-.329z" fill={color} />
    <path d="M14.071.653a.457.457 0 0 0-.304-.102.493.493 0 0 0-.381.178l-6.19 7.636-1.155-1.202a.457.457 0 0 0-.329-.137.484.484 0 0 0-.354.149.484.484 0 0 0-.134.343c0 .131.043.247.134.343l1.5 1.56a.453.453 0 0 0 .329.137.484.484 0 0 0 .381-.178l6.49-8.018a.484.484 0 0 0 .134-.343.493.493 0 0 0-.121-.329z" fill={color} />
  </svg>
);

// WhatsApp single check SVG icon
const SingleCheckIcon = ({ color }: { color: string }) => (
  <svg viewBox="0 0 12 11" height="11" width="12" style={{ marginLeft: '3px' }}>
    <path d="M11.071.653a.457.457 0 0 0-.304-.102.493.493 0 0 0-.381.178l-6.19 7.636-2.011-2.095a.434.434 0 0 0-.329-.137.484.484 0 0 0-.354.149.484.484 0 0 0-.134.343c0 .131.043.247.134.343l2.357 2.456a.453.453 0 0 0 .329.137.484.484 0 0 0 .381-.178l6.49-8.018a.484.484 0 0 0 .134-.343.493.493 0 0 0-.122-.329z" fill={color} />
  </svg>
);

// Author name colors for group chats (WhatsApp palette)
const AUTHOR_COLORS = ['#E17076', '#7BC862', '#65AADD', '#A695C7', '#EE7AE4', '#6EC9CB', '#FAA774', '#53BDEB'];

const ChatView: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  const hasMoreRef = useRef(true);
  const authorColorMap = useRef<Map<string, string>>(new Map());
  const keepLatestVisibleRef = useRef(false);

  // Extract params from URL: /chat/{userId}/{externalId}
  const pathSegments = location.pathname.split('/').filter(segment => segment.length > 0);
  const userId = pathSegments[1] || '';
  const externalId = pathSegments[2] || '';

  const queryParams = new URLSearchParams(location.search);
  const contactName = queryParams.get('contactName') || externalId;
  const previewTimestamp = Number(queryParams.get('previewTimestamp') || 0);
  const previewMessageId = queryParams.get('previewMessageId') || '';

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [scrolledToTop, setScrolledToTop] = useState(false);
  const [mediaModal, setMediaModal] = useState<{
    visible: boolean;
    type: 'image' | 'video' | 'document';
    url: string;
    title: string;
  }>({
    visible: false,
    type: 'image',
    url: '',
    title: '',
  });
  const [resolvedBodyKinds, setResolvedBodyKinds] = useState<Record<string, MessageBodyKind>>({});

  // Detect group chat
  const isGroupChat = externalId.includes('@g.us');

  // Get consistent author color
  const getAuthorColor = (authorId: string): string => {
    if (!authorColorMap.current.has(authorId)) {
      const colorIndex = authorColorMap.current.size % AUTHOR_COLORS.length;
      authorColorMap.current.set(authorId, AUTHOR_COLORS[colorIndex]);
    }
    return authorColorMap.current.get(authorId)!;
  };

  // ---- Time helpers ----
  const normalizeTimestampMs = (timestamp: number): number => {
    if (!Number.isFinite(timestamp) || timestamp <= 0) return 0;
    return timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
  };

  const formatTimeOnly = (timestamp: number): string => {
    const date = new Date(normalizeTimestampMs(timestamp));
    if (isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  };

  const isSameDay = (ts1: number, ts2: number): boolean => {
    const d1 = new Date(normalizeTimestampMs(ts1));
    const d2 = new Date(normalizeTimestampMs(ts2));
    return d1.getFullYear() === d2.getFullYear()
      && d1.getMonth() === d2.getMonth()
      && d1.getDate() === d2.getDate();
  };

  const getDateLabel = (timestamp: number): string => {
    const date = new Date(normalizeTimestampMs(timestamp));
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const msgDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const diffDays = Math.floor((today.getTime() - msgDay.getTime()) / (1000 * 60 * 60 * 24));
    if (isNaN(date.getTime())) return '';
    if (diffDays === 0) return 'TODAY';
    if (diffDays === 1) return 'YESTERDAY';
    if (diffDays < 7) return date.toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase();
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase();
  };

  // ---- Read receipt ----
  const renderReadReceipt = (ack: number) => {
    if (ack === 0) return null;
    if (ack === 1) return <SingleCheckIcon color="#8696A0" />;
    if (ack === 2) return <DoubleCheckIcon color="#8696A0" />;
    if (ack >= 3) return <DoubleCheckIcon color="#53BDEB" />;
    return null;
  };

  // ---- Media helpers ----
  const handleMediaClick = (msg: ChatMessage) => {
    const body = msg.body || '';
    const type = msg.type.toLowerCase();
    if (type === 'image' || type.includes('picture')) {
      const src = getImageSourceFromBody(body);
      if (src) setMediaModal({ visible: true, type: 'image', url: src, title: 'Image' });
    } else if (type === 'video') {
      setMediaModal({ visible: true, type: 'video', url: getRenderableBodyUrl(body) || body, title: 'Video' });
    } else if (type === 'document' || type === 'pdf' || type.includes('doc')) {
      const url = getRenderableBodyUrl(body);
      if (url) window.open(url, '_blank');
    } else {
      const url = getRenderableBodyUrl(body);
      if (url) setMediaModal({ visible: true, type: 'document', url, title: msg.type });
    }
  };

  // ---- Message type renderers ----

  const renderImageMessage = (msg: ChatMessage) => {
    const src = getImageSourceFromBody(msg.body || '') || getRenderableBodyUrl(msg.body || '');
    if (src) {
      return (
        <div>
          <img
            src={src}
            alt={msg.caption || 'Image'}
            style={{ maxWidth: '330px', borderRadius: '6px', cursor: 'pointer', display: 'block' }}
            onClick={() => setMediaModal({ visible: true, type: 'image', url: src, title: 'Image' })}
            onLoad={() => {
              const container = containerRef.current;
              if (keepLatestVisibleRef.current) {
                container?.scrollTo({ top: container.scrollHeight });
              }
            }}
            loading="lazy"
          />
          {msg.caption && (
            <div style={{ marginTop: '4px', color: '#111B21', fontSize: '14.2px', whiteSpace: 'pre-wrap', lineHeight: '19px', marginBottom: '14px' }}>
              {msg.caption}
            </div>
          )}
        </div>
      );
    }
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#54656F', marginBottom: '14px' }}>
        <FileImageOutlined style={{ fontSize: '20px' }} />
        <span>Image</span>
        {msg.filesize && <span style={{ fontSize: '12px' }}>({(msg.filesize / 1024).toFixed(1)} KB)</span>}
      </div>
    );
  };

  const renderUrlBody = (body: string) => (
    <a
      href={getRenderableBodyUrl(body) || body}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => event.stopPropagation()}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        maxWidth: '280px',
        color: '#006CFF',
        fontSize: '14.2px',
        lineHeight: '19px',
        textDecoration: 'none',
        wordBreak: 'break-all',
      }}
      title={body}
    >
      <LinkOutlined style={{ flexShrink: 0 }} />
      <span>{getUrlDisplayLabel(body)}</span>
    </a>
  );

  const renderVideoBody = (body: string) => (
    <video
      src={getRenderableBodyUrl(body) || body}
      controls
      style={{ maxWidth: '330px', borderRadius: '6px', display: 'block' }}
      preload="metadata"
      onClick={(event) => event.stopPropagation()}
      onLoadedMetadata={() => {
        const container = containerRef.current;
        if (keepLatestVisibleRef.current) {
          container?.scrollTo({ top: container.scrollHeight });
        }
      }}
    />
  );

  const renderAudioBody = (body: string) => (
    <div
      style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: '220px', marginBottom: '14px' }}
      onClick={(event) => event.stopPropagation()}
    >
      <audio controls style={{ height: '36px', maxWidth: '260px' }}>
        <source src={getRenderableBodyUrl(body) || body} />
      </audio>
    </div>
  );

  const renderDocumentUrlBody = (body: string) => (
    <a
      href={getRenderableBodyUrl(body) || body}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => event.stopPropagation()}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '8px',
        borderRadius: '6px',
        backgroundColor: 'rgba(0,0,0,0.04)',
        color: '#111B21',
        textDecoration: 'none',
        minWidth: '220px',
        maxWidth: '330px',
      }}
      title={body}
    >
      <div style={{ width: '42px', height: '42px', backgroundColor: '#E8E8E8', borderRadius: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <FileOutlined style={{ fontSize: '22px', color: '#54656F' }} />
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: '14px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {getUrlFileName(body)}
        </div>
        <div style={{ fontSize: '12px', color: '#667781' }}>
          Document
        </div>
      </div>
    </a>
  );

  const renderBodyContent = (body?: string | null) => {
    const value = normalizeMessageBody(body);
    const kind = resolvedBodyKinds[value] || getMessageBodyKind(value);

    if (kind === 'image') {
      const src = getImageSourceFromBody(value) || getRenderableBodyUrl(value);
      return (
        <img
          src={src}
          alt="Image"
          style={{ maxWidth: '330px', borderRadius: '6px', cursor: 'pointer', display: 'block' }}
          onClick={(event) => {
            event.stopPropagation();
            setMediaModal({ visible: true, type: 'image', url: src, title: 'Image' });
          }}
          onLoad={() => {
            const container = containerRef.current;
            if (keepLatestVisibleRef.current) {
              container?.scrollTo({ top: container.scrollHeight });
            }
          }}
          loading="lazy"
        />
      );
    }

    if (kind === 'url') {
      return renderUrlBody(value);
    }
    if (kind === 'video') {
      return renderVideoBody(value);
    }
    if (kind === 'audio') {
      return renderAudioBody(value);
    }
    if (kind === 'document') {
      return renderDocumentUrlBody(value);
    }

    return (
      <span style={{ color: '#111B21', fontSize: '14.2px', whiteSpace: 'pre-wrap', lineHeight: '19px' }}>
        {value || 'No content'}
      </span>
    );
  };

  const renderVideoMessage = (msg: ChatMessage) => {
    const src = msg.body || '';
    if (src.startsWith('http')) {
      return (
        <div>
          <video
            src={src}
            controls
            style={{ maxWidth: '330px', borderRadius: '6px', display: 'block' }}
            preload="metadata"
          />
          {msg.caption && (
            <div style={{ marginTop: '4px', color: '#111B21', fontSize: '14.2px', whiteSpace: 'pre-wrap', lineHeight: '19px', marginBottom: '14px' }}>
              {msg.caption}
            </div>
          )}
        </div>
      );
    }
    return (
      <div>
        <div
          style={{ width: '100%', height: '200px', backgroundColor: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '6px', cursor: 'pointer' }}
          onClick={() => handleMediaClick(msg)}
        >
          <PlayCircleOutlined style={{ fontSize: '48px', color: '#fff', opacity: 0.8 }} />
        </div>
        {msg.caption && (
          <div style={{ marginTop: '4px', color: '#111B21', fontSize: '14.2px', whiteSpace: 'pre-wrap', lineHeight: '19px', marginBottom: '14px' }}>
            {msg.caption}
          </div>
        )}
      </div>
    );
  };

  const renderAudioMessage = (msg: ChatMessage) => {
    const src = msg.body || '';
    const duration = msg.duration || 0;
    const durationStr = `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, '0')}`;

    if (src.startsWith('http') || src.startsWith('data:')) {
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: '200px', marginBottom: '14px' }}>
          <audio controls style={{ height: '36px' }}>
            <source src={src} type={msg.mimetype || 'audio/mpeg'} />
          </audio>
          {duration > 0 && <span style={{ fontSize: '11px', color: '#667781' }}>{durationStr}</span>}
        </div>
      );
    }

    // Fallback: waveform placeholder
    const barCount = 30;
    const seed = msg.id.charCodeAt(0) || 0;
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: '200px', marginBottom: '14px' }}>
        <PlayCircleOutlined style={{ fontSize: '24px', color: '#075E54', cursor: 'pointer' }} />
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '2px', height: '20px' }}>
          {Array.from({ length: barCount }, (_, i) => (
            <div key={i} style={{
              width: '3px',
              height: `${Math.max(4, ((seed * (i + 1)) % 16) + 4)}px`,
              backgroundColor: '#8696A0',
              borderRadius: '1.5px',
            }} />
          ))}
        </div>
        {duration > 0 && <span style={{ fontSize: '11px', color: '#667781' }}>{durationStr}</span>}
      </div>
    );
  };

  const renderDocumentMessage = (msg: ChatMessage) => {
    const fileSizeStr = msg.filesize ? `${(msg.filesize / 1024).toFixed(1)} KB` : '';
    const ext = (msg.mimetype || 'file').split('/').pop()?.toUpperCase() || '';
    return (
      <div
        style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px', borderRadius: '6px', cursor: 'pointer', backgroundColor: 'rgba(0,0,0,0.04)', marginBottom: '14px' }}
        onClick={() => handleMediaClick(msg)}
      >
        <div style={{ width: '48px', height: '48px', backgroundColor: '#E8E8E8', borderRadius: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <FileOutlined style={{ fontSize: '24px', color: '#54656F' }} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '14px', color: '#111B21', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {msg.filename || 'Document'}
          </div>
          <div style={{ fontSize: '12px', color: '#667781' }}>
            {ext} {fileSizeStr && ` - ${fileSizeStr}`}
          </div>
        </div>
      </div>
    );
  };

  const renderContactMessage = (msg: ChatMessage) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#111B21', marginBottom: '14px' }}>
      <div style={{ width: '36px', height: '36px', backgroundColor: '#00A884', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <UserAddOutlined style={{ color: '#fff', fontSize: '18px' }} />
      </div>
      <span style={{ whiteSpace: 'pre-wrap' }}>{msg.body || 'Contact'}</span>
    </div>
  );

  const renderLocationMessage = (msg: ChatMessage) => (
    <div style={{ color: '#111B21', marginBottom: '14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#54656F', marginBottom: '4px' }}>
        <EnvironmentOutlined />
        <span>Location</span>
      </div>
      {(msg.caption || msg.loc || msg.body) && (
        <span style={{ whiteSpace: 'pre-wrap' }}>{msg.caption || msg.loc || msg.body}</span>
      )}
    </div>
  );

  const renderRevokedMessage = () => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#8696A0', fontStyle: 'italic', marginBottom: '14px' }}>
      <DeleteOutlined style={{ fontSize: '14px' }} />
      <span>This message was deleted</span>
    </div>
  );

  const renderCiphertextMessage = () => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#8696A0', marginBottom: '14px' }}>
      <LockOutlined style={{ fontSize: '14px' }} />
      <span>Security code changed</span>
    </div>
  );

  // ---- Quoted message ----
  const renderQuotedMessage = (msg: ChatMessage) => {
    const quoted = msg.quoteMsg;
    if (!quoted && !msg.quotedMessageId) return null;

    // Try to find quoted message in loaded messages
    const quotedMsg = quoted || messages.find(m => m.id === msg.quotedMessageId);
    if (!quotedMsg) return null;

    return (
      <div style={{
        borderLeft: '4px solid #00A884',
        backgroundColor: 'rgba(0,0,0,0.06)',
        borderRadius: '4px',
        padding: '4px 8px',
        marginBottom: '4px',
        maxWidth: '280px',
      }}>
        <div style={{ fontSize: '12.5px', fontWeight: 600, color: '#00A884', marginBottom: '2px' }}>
          {quotedMsg.isFromMe ? 'You' : (quotedMsg.pushname || contactName)}
        </div>
        <div style={{ fontSize: '13px', color: '#667781', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {quotedMsg.type === 'image' && <span><FileImageOutlined /> Image</span>}
          {quotedMsg.type === 'video' && <span><VideoCameraOutlined /> Video</span>}
          {(quotedMsg.type === 'audio' || quotedMsg.type === 'ptt') && <span><SoundOutlined /> Audio</span>}
          {(quotedMsg.type === 'chat' || quotedMsg.type === 'unknown') && (quotedMsg.body || '')}
        </div>
      </div>
    );
  };

  // ---- Content dispatcher ----
  const renderMessageContent = (msg: ChatMessage) => {
    const type = msg.type?.toLowerCase() || 'chat';
    switch (type) {
      case 'image':
      case 'picture':
        return renderImageMessage(msg);
      case 'video':
        return renderVideoMessage(msg);
      case 'audio':
      case 'ptt':
        return renderAudioMessage(msg);
      case 'document':
      case 'pdf':
        return renderDocumentMessage(msg);
      case 'vcard':
      case 'contacts':
        return renderContactMessage(msg);
      case 'location':
        return renderLocationMessage(msg);
      case 'revoked':
        return renderRevokedMessage();
      case 'ciphertext':
        return renderCiphertextMessage();
      case 'chat':
      case 'unknown':
      default:
        return renderBodyContent(msg.body);
    }
  };

  // ---- Main message renderer ----
  const renderMessage = (msg: ChatMessage) => {
    const isFromMe = msg.isFromMe;

    return (
      <div style={{
        display: 'flex',
        justifyContent: isFromMe ? 'flex-end' : 'flex-start',
        marginBottom: '3px',
        padding: isFromMe ? '0 12px 0 60px' : '0 60px 0 12px',
      }}>
        <div style={{
          backgroundColor: isFromMe ? '#DCF8C6' : '#FFFFFF',
          padding: '6px 7px 8px 9px',
          borderRadius: '7.5px',
          borderTopRightRadius: isFromMe ? '0' : '7.5px',
          borderTopLeftRadius: isFromMe ? '7.5px' : '0',
          boxShadow: '0 1px 0.5px rgba(11,20,26,0.13)',
          maxWidth: '65%',
          position: 'relative',
          wordBreak: 'break-word',
          cursor: msg.isMedia ? 'pointer' : 'default',
        }}
        onClick={msg.isMedia ? () => handleMediaClick(msg) : undefined}
        >
          {/* Bubble tail */}
          <span style={{
            position: 'absolute',
            top: '0',
            width: '0',
            height: '0',
            ...(isFromMe
              ? { right: '-8px', borderTop: '8px solid #DCF8C6', borderRight: '8px solid transparent' }
              : { left: '-8px', borderTop: '8px solid #FFFFFF', borderLeft: '8px solid transparent' }),
          }} />

          {/* Group author name */}
          {isGroupChat && !isFromMe && msg.author && (
            <div style={{ fontSize: '12.5px', fontWeight: 700, color: getAuthorColor(msg.author), marginBottom: '2px' }}>
              {msg.pushname || msg.author.split('@')[0]}
            </div>
          )}

          {/* Forwarded label */}
          {msg.isForwarded && (
            <div style={{ fontSize: '12px', color: '#00A884', marginBottom: '2px' }}>
              <SendOutlined style={{ fontSize: '10px', marginRight: '4px', transform: 'rotate(180deg)' }} />
              Forwarded
            </div>
          )}

          {/* Quoted message */}
          {renderQuotedMessage(msg)}

          {/* Message content by type */}
          {renderMessageContent(msg)}

          {/* Timestamp + read receipt */}
          <div style={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: '3px',
            float: 'right',
            marginLeft: '10px',
            marginTop: '3px',
            position: 'relative',
            bottom: '-2px',
          }}>
            <span style={{ fontSize: '11px', color: '#667781', lineHeight: '15px', letterSpacing: '-0.2px' }}>
              {formatTimeOnly(msg.timestamp)}
            </span>
            {isFromMe && renderReadReceipt(msg.ack)}
          </div>
        </div>
      </div>
    );
  };

  // ---- Data loading ----
  const scrollToLatestMessage = useCallback((behavior: ScrollBehavior = 'auto') => {
    const container = containerRef.current;
    if (container) {
      container.scrollTo({ top: container.scrollHeight, behavior });
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior });
  }, []);

  const scheduleScrollToLatestMessage = useCallback(() => {
    keepLatestVisibleRef.current = true;
    [0, 80, 240, 600].forEach((delay) => {
      window.setTimeout(() => scrollToLatestMessage(delay === 0 ? 'auto' : 'smooth'), delay);
    });
  }, [scrollToLatestMessage]);

  const loadMessages = useCallback(async (page: number = 1, isLoadMore: boolean = false) => {
    if (!externalId || !userId) return;
    if (loadingRef.current || (!hasMoreRef.current && page > 1)) return;

    try {
      loadingRef.current = true;
      if (isLoadMore) {
        setLoadingMore(true);
      } else if (page === 1) {
        setCurrentPage(1);
        hasMoreRef.current = true;
        setLoading(true);
      }

      const response = await apiService.getMessagesByContactExternalId(
        userId,
        externalId,
        page,
        20,
        page === 1 && previewTimestamp > 0 ? previewTimestamp : undefined,
        page === 1 ? previewMessageId : undefined,
      );

      if (response.data && response.data.length > 0) {
        const newMessages = [...response.data];
        if (page === 1) {
          setMessages(newMessages.reverse());
          scheduleScrollToLatestMessage();
        } else {
          // Save scroll position before prepending older messages
          const container = containerRef.current;
          const prevScrollHeight = container ? container.scrollHeight : 0;
          setMessages(prev => [...newMessages.reverse(), ...prev]);
          // Restore scroll position after DOM update
          setTimeout(() => {
            if (container) {
              const newScrollHeight = container.scrollHeight;
              container.scrollTop = newScrollHeight - prevScrollHeight;
            }
          }, 0);
        }
        const nextHasMore = response.data.length === 20;
        setHasMore(nextHasMore);
        hasMoreRef.current = nextHasMore;
      } else {
        if (page === 1) setMessages([]);
        setHasMore(false);
        hasMoreRef.current = false;
      }
    } catch (error: any) {
      console.error('Failed to load messages:', error);
      message.error(error.message || 'Failed to load messages');
      if (page === 1) setMessages([]);
    } finally {
      loadingRef.current = false;
      if (isLoadMore) setLoadingMore(false);
      else if (page === 1) setLoading(false);
    }
  }, [userId, externalId, previewTimestamp, previewMessageId, scheduleScrollToLatestMessage]);

  useEffect(() => {
    if (!externalId || !userId) return;
    loadMessages(1, false);
  }, [userId, externalId, loadMessages]);

  useEffect(() => {
    const candidates = Array.from(new Set(
      messages
        .map((msg) => normalizeMessageBody(msg.body))
        .filter((body) => body && getMessageBodyKind(body) === 'url' && !resolvedBodyKinds[body])
    ));
    if (candidates.length === 0) return;

    const controller = new AbortController();
    candidates.forEach((body) => {
      resolveMessageBodyKind(body, controller.signal).then((kind) => {
        if (controller.signal.aborted) return;
        setResolvedBodyKinds((prev) => {
          if (prev[body]) return prev;
          return { ...prev, [body]: kind };
        });
      });
    });

    return () => controller.abort();
  }, [messages, resolvedBodyKinds]);

  const handleRebuildChatList = async () => {
    try {
      setRebuilding(true);
      await apiService.rebuildChatList(userId, externalId);
      message.success('Chat list rebuilt successfully');
      setCurrentPage(1);
      hasMoreRef.current = true;
      loadMessages(1, false);
    } catch (error: any) {
      message.error(error.message || 'Failed to rebuild chat list');
    } finally {
      setRebuilding(false);
    }
  };

  const handleScroll = useCallback(() => {
    if (!containerRef.current || loadingRef.current || !hasMoreRef.current) return;
    const scrollTop = containerRef.current.scrollTop;
    if (scrollTop <= 100 && !scrolledToTop) {
      setScrolledToTop(true);
      const nextPage = currentPage + 1;
      setCurrentPage(nextPage);
      hasMoreRef.current = hasMore;
      loadMessages(nextPage, true);
      setTimeout(() => setScrolledToTop(false), 1000);
    } else if (scrollTop > 200) {
      setScrolledToTop(false);
    }
    const distanceFromBottom = containerRef.current.scrollHeight - containerRef.current.clientHeight - scrollTop;
    if (distanceFromBottom > 300) {
      keepLatestVisibleRef.current = false;
    }
  }, [currentPage, hasMore, scrolledToTop, loadMessages]);

  // ---- WhatsApp doodle background ----
  const doodleBg = `url("data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23ece5dd' fill-opacity='0.4'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")`;

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: '#ECE5DD' }}>
      {/* Header */}
      <div style={{
        backgroundColor: '#075E54',
        padding: '10px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexShrink: 0,
        zIndex: 10,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button
            type="text"
            icon={<ArrowLeftOutlined />}
            onClick={() => navigate('/contacts')}
            style={{ color: '#FFFFFF', padding: '4px 8px' }}
          />
          <div style={{
            width: '40px', height: '40px', borderRadius: '50%',
            backgroundColor: '#25D366', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <UserOutlined style={{ color: '#fff', fontSize: '20px' }} />
          </div>
          <div>
            <div style={{ color: '#FFFFFF', fontSize: '16px', fontWeight: 600, lineHeight: '21px' }}>
              {contactName}
            </div>
            <div style={{ color: '#DCF8C6', fontSize: '13px', lineHeight: '20px' }}>
              <PhoneOutlined style={{ marginRight: '4px', fontSize: '11px' }} />
              {externalId}
            </div>
          </div>
        </div>
        <Space>
          <Tooltip title="Rebuild Chat List">
            <Button
              type="text"
              icon={<ReloadOutlined />}
              onClick={handleRebuildChatList}
              loading={rebuilding}
              style={{ color: '#FFFFFF' }}
            />
          </Tooltip>
        </Space>
      </div>

      {/* Messages Container */}
      <div
        ref={containerRef}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px 0',
          backgroundColor: '#ECE5DD',
          backgroundImage: doodleBg,
        }}
        onScroll={handleScroll}
      >
        {loading && currentPage === 1 ? (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '200px' }}>
            <Spin size="large" />
          </div>
        ) : messages.length === 0 ? (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '200px' }}>
            <div style={{
              backgroundColor: '#FFFFFF', padding: '5px 12px', borderRadius: '7.5px',
              boxShadow: '0 1px 0.5px rgba(11,20,26,0.13)', fontSize: '12.5px', color: '#54656F',
            }}>
              No messages
            </div>
          </div>
        ) : (
          <>
            {loadingMore && (
              <div style={{ display: 'flex', justifyContent: 'center', padding: '12px' }}>
                <Spin />
              </div>
            )}
            <div>
              {messages.map((msg, index) => {
                const prevMsg = index > 0 ? messages[index - 1] : null;
                const showDateSep = !prevMsg || !isSameDay(prevMsg.timestamp, msg.timestamp);

                return (
                  <React.Fragment key={msg.id}>
                    {showDateSep && (
                      <div style={{ display: 'flex', justifyContent: 'center', margin: '12px 0' }}>
                        <span style={{
                          backgroundColor: '#FFFFFF',
                          padding: '5px 12px',
                          borderRadius: '7.5px',
                          boxShadow: '0 1px 0.5px rgba(11,20,26,0.13)',
                          fontSize: '12.5px',
                          color: '#54656F',
                          fontWeight: 500,
                        }}>
                          {getDateLabel(msg.timestamp)}
                        </span>
                      </div>
                    )}
                    {renderMessage(msg)}
                  </React.Fragment>
                );
              })}
            </div>
            <div ref={messagesEndRef} />
          </>
        )}
      </div>

      {/* Footer - WhatsApp-style input bar (view-only) */}
      <div style={{
        backgroundColor: '#F0F2F5',
        padding: '5px 10px',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        borderTop: '1px solid #E9EDEF',
        flexShrink: 0,
      }}>
        <div style={{
          flex: 1,
          backgroundColor: '#FFFFFF',
          borderRadius: '8px',
          padding: '9px 12px',
          fontSize: '14px',
          color: '#8696A0',
        }}>
          View-only mode
        </div>
      </div>

      {/* Media Modal */}
      <Modal
        title={mediaModal.title}
        open={mediaModal.visible}
        onCancel={() => setMediaModal({ ...mediaModal, visible: false })}
        footer={null}
        width={mediaModal.type === 'image' ? '80%' : '60%'}
        style={{ top: 20 }}
      >
        {mediaModal.type === 'image' && (
          <Image
            src={mediaModal.url}
            alt={mediaModal.title}
            style={{ width: '100%', maxHeight: '70vh' }}
            preview
          />
        )}
        {mediaModal.type === 'video' && (
          <video
            src={mediaModal.url}
            controls
            style={{ width: '100%', maxHeight: '70vh' }}
            autoPlay
          />
        )}
        {mediaModal.type === 'document' && (
          <div style={{ textAlign: 'center', padding: '20px' }}>
            <FileTextOutlined style={{ fontSize: '48px', marginBottom: '16px', color: '#666' }} />
            <br />
            <Button
              type="primary"
              href={mediaModal.url}
              target="_blank"
              style={{ marginTop: '16px' }}
              icon={<PlayCircleOutlined />}
            >
              Open File
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default ChatView;
