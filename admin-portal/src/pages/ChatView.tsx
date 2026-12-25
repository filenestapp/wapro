import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { App, Avatar, Button, Image, Spin } from 'antd';
import {
  ArrowLeftOutlined,
  BarChartOutlined,
  CalendarOutlined,
  CheckOutlined,
  DeleteOutlined,
  EnvironmentOutlined,
  FileImageOutlined,
  FileOutlined,
  InfoCircleOutlined,
  LinkOutlined,
  LockOutlined,
  PhoneOutlined,
  SendOutlined,
  ShoppingOutlined,
  SoundOutlined,
  TeamOutlined,
  UnorderedListOutlined,
  UserOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import { useIntl } from 'react-intl';
import apiService from '../services/api';
import EmptyState from '../components/portal/EmptyState';
import { useFormat, useT } from '../i18n/useT';
import { useErrorText } from '../i18n/errorText';
import {
  type MessageBodyKind,
  getImageSourceFromBody,
  getMessageBodyKind,
  getRenderableBodyUrl,
  getUrlDisplayLabel,
  getUrlFileName,
  normalizeMessageBody,
  resolveMessageBodyKind,
} from '../utils/messageBody';
import {
  captionOf,
  isFileData,
  isMissedCall,
  messageDetails,
  messageTitle,
  messageTypeKind,
  readMessageContent,
  type MessageContent,
  type MessageKind,
} from '../utils/messageContent';

interface ChatMessage {
  id: string;
  from: string;
  body: string;
  type: string;
  timestamp: number;
  isFromMe: boolean;
  ack: number;
  isForwarded: boolean;
  deleted: boolean;
  quotedMessageId?: string;
}

const PAGE_SIZE = 20;

const KIND_ICONS: Partial<Record<MessageKind, React.ReactNode>> = {
  image: <FileImageOutlined />,
  video: <VideoCameraOutlined />,
  audio: <SoundOutlined />,
  document: <FileOutlined />,
  contact: <UserOutlined />,
  location: <EnvironmentOutlined />,
  deleted: <DeleteOutlined />,
  encrypted: <LockOutlined />,
  call: <PhoneOutlined />,
  poll: <BarChartOutlined />,
  event: <CalendarOutlined />,
  list: <UnorderedListOutlined />,
  product: <ShoppingOutlined />,
  order: <ShoppingOutlined />,
  invite: <TeamOutlined />,
  notice: <InfoCircleOutlined />,
  unsupported: <InfoCircleOutlined />,
};

// The server stores seconds, older records milliseconds.
const dateOf = (message: ChatMessage) => (
  new Date(message.timestamp < 1_000_000_000_000 ? message.timestamp * 1000 : message.timestamp)
);

const numberOf = (address: string) => address.split('@')[0];

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** Address of a file in the message, also of one stored inside the text. */
const mediaUrlOf = (body: string) => (
  getImageSourceFromBody(body) || getRenderableBodyUrl(body) || (isFileData(body) && body.startsWith('data:') ? body : '')
);

const ChatView: React.FC = () => {
  const t = useT();
  const errorText = useErrorText();
  const intl = useIntl();
  const format = useFormat();
  const { message: toast } = App.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  // /chat/{userId}/{externalId}
  const [, userId = '', externalId = ''] = location.pathname.split('/').filter(Boolean).map(decode);
  const isGroup = externalId.endsWith('@g.us');
  const contactName = new URLSearchParams(location.search).get('contactName') || numberOf(externalId);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const known = Boolean(userId && externalId);
  const [loading, setLoading] = useState(known);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [failed, setFailed] = useState(false);
  const [resolvedKinds, setResolvedKinds] = useState<Record<string, MessageBodyKind>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  const busy = useRef(false);
  const nextPage = useRef(1);
  const hasOlder = useRef(true);
  // Stay at the newest message while images load, until the reader scrolls up.
  const atEnd = useRef(true);
  const lastTop = useRef(0);
  const heightBelow = useRef<number | null>(null);

  const loadPage = useCallback(async () => {
    if (!known || busy.current || !hasOlder.current) return;
    const current = run.current;
    const page = nextPage.current;
    busy.current = true;
    setFailed(false);
    if (page > 1) setLoadingOlder(true);
    else setLoading(true);
    try {
      const { data } = await apiService.getMessagesByContactExternalId(userId, externalId, page, PAGE_SIZE);
      if (current !== run.current) return;
      const older = ([...(data || [])] as ChatMessage[]).reverse();
      const list = listRef.current;
      heightBelow.current = page > 1 && list ? list.scrollHeight - list.scrollTop : null;
      setMessages(previous => {
        // A message that arrived meanwhile moves the pages, so one can come twice.
        const shown = new Set(previous.map(item => item.id));
        return [...older.filter(item => !shown.has(item.id)), ...previous];
      });
      hasOlder.current = older.length === PAGE_SIZE;
      nextPage.current = page + 1;
    } catch (error) {
      if (current !== run.current) return;
      setFailed(true);
      toast.error(errorText(error, 'common.loadFailed'));
    } finally {
      if (current === run.current) {
        busy.current = false;
        setLoading(false);
        setLoadingOlder(false);
      }
    }
  }, [errorText, externalId, known, toast, userId]);

  useEffect(() => {
    run.current += 1;
    busy.current = false;
    nextPage.current = 1;
    hasOlder.current = true;
    atEnd.current = true;
    lastTop.current = 0;
    heightBelow.current = null;
    setMessages([]);
    setFailed(false);
    setLoadingOlder(false);
    setLoading(known);
    loadPage();
    return () => { run.current += 1; };
    // A changed language must not load the chat again.
  }, [userId, externalId]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (heightBelow.current !== null) {
      // Older messages came in above: keep the same message in view.
      list.scrollTop = list.scrollHeight - heightBelow.current;
      heightBelow.current = null;
    } else if (atEnd.current) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    const list = listRef.current;
    const content = contentRef.current;
    if (!list || !content) return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) list.scrollTop = list.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  // A page that does not fill the view cannot be scrolled to load the next one.
  useEffect(() => {
    const list = listRef.current;
    if (list && messages.length > 0 && !failed && list.scrollHeight <= list.clientHeight) loadPage();
  }, [failed, loadPage, messages]);

  const handleScroll = () => {
    const list = listRef.current;
    if (!list || loading) return;
    // A picture that loads moves the end away without a scroll up.
    const fromEnd = list.scrollHeight - list.clientHeight - list.scrollTop;
    if (fromEnd < 80) atEnd.current = true;
    else if (list.scrollTop < lastTop.current) atEnd.current = false;
    lastTop.current = list.scrollTop;
    // After a failure only the button tries again.
    if (list.scrollTop <= 100 && !failed) loadPage();
  };

  useEffect(() => {
    const bodies = Array.from(new Set(
      messages
        .map(item => normalizeMessageBody(item.body))
        .filter(body => getMessageBodyKind(body) === 'url' && !resolvedKinds[body])
    ));
    if (bodies.length === 0) return;
    const controller = new AbortController();
    bodies.forEach(body => {
      resolveMessageBodyKind(body, controller.signal).then(kind => {
        if (!controller.signal.aborted) setResolvedKinds(previous => (previous[body] ? previous : { ...previous, [body]: kind }));
      });
    });
    return () => controller.abort();
  }, [messages, resolvedKinds]);

  const contentOf = (item: ChatMessage): MessageContent | null => (
    item.deleted ? { kind: 'deleted' } : readMessageContent(item.body || '', item.type, item.isFromMe)
  );

  /** Of a text, a link or a file. */
  const kindOf = (item: ChatMessage): MessageKind => {
    const byType = messageTypeKind(item.type);
    if (byType) return byType;
    const body = normalizeMessageBody(item.body);
    const kind = resolvedKinds[body] || getMessageBodyKind(body);
    return kind === 'empty' ? 'text' : kind;
  };

  const dayLabel = (date: Date) => {
    const today = new Date();
    const days = Math.round((
      new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
      - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
    ) / 86_400_000);
    if (days === 0 || days === 1) return t(days === 0 ? 'chat.today' : 'chat.yesterday');
    if (days > 1 && days < 7) return intl.formatDate(date, { weekday: 'long' });
    return intl.formatDate(date, { year: 'numeric', month: 'short', day: 'numeric' });
  };

  // Without a label, the text beside the icon says the same.
  const renderIcon = (icon: React.ReactNode, label?: string) => (
    label ? <span role="img" aria-label={label}>{icon}</span> : <span aria-hidden="true">{icon}</span>
  );

  /** A file without an address: its caption, or what it is. */
  const renderLabel = (kind: MessageKind, body: string) => {
    const caption = captionOf(body);
    const name = t(`chat.kind.${kind}`);
    return (
      <span className="portal-chat__label">
        {renderIcon(KIND_ICONS[kind], caption && name)} <span className="portal-pre">{caption || name}</span>
      </span>
    );
  };

  const renderContent = (content: MessageContent) => {
    const details = messageDetails(content, t, format.dateTime);
    return (
      <span className={`portal-chat__label${isMissedCall(content) ? ' portal-chat__label--missed' : ''}`}>
        {renderIcon(content.call?.video ? KIND_ICONS.video : KIND_ICONS[content.kind])}
        <span className="portal-record__text">
          <span className="portal-pre">{messageTitle(content, t)}</span>
          {details && <span className="portal-record__meta">{details}</span>}
        </span>
      </span>
    );
  };

  const renderBody = (item: ChatMessage) => {
    const content = contentOf(item);
    if (content) return renderContent(content);
    const kind = kindOf(item);
    const body = normalizeMessageBody(item.body);
    const url = mediaUrlOf(body);
    switch (kind) {
      case 'image':
        return url ? <Image className="portal-chat__media" src={url} alt={t('chat.kind.image')} /> : renderLabel(kind, body);
      case 'video':
        // WhatsApp gives only a small picture of some videos.
        if (getImageSourceFromBody(body)) return <Image className="portal-chat__media" src={url} alt={t('chat.kind.video')} />;
        return url ? <video className="portal-chat__media" src={url} controls preload="metadata" /> : renderLabel(kind, body);
      case 'audio':
        return url ? <audio className="portal-chat__audio" src={url} controls preload="metadata" /> : renderLabel(kind, body);
      case 'document':
        // A file inside the text cannot be opened as a page.
        return getRenderableBodyUrl(body)
          ? (
            <a className="portal-chat__label" href={getRenderableBodyUrl(body)} target="_blank" rel="noreferrer" title={body}>
              {KIND_ICONS.document} <span>{getUrlFileName(body)}</span>
            </a>
          )
          : renderLabel(kind, body);
      case 'url':
        return (
          <a className="portal-chat__label" href={getRenderableBodyUrl(body) || body} target="_blank" rel="noreferrer" title={body}>
            <LinkOutlined /> <span>{getUrlDisplayLabel(body)}</span>
          </a>
        );
      default:
        return <span className="portal-pre">{body || t('chat.empty.message')}</span>;
    }
  };

  const renderQuote = (item: ChatMessage) => {
    const quoted = item.quotedMessageId && messages.find(other => other.id === item.quotedMessageId);
    if (!quoted) return null;
    const content = contentOf(quoted);
    const kind = kindOf(quoted);
    return (
      <div className="portal-chat__quote">
        <strong>{quoted.isFromMe ? t('chat.me') : isGroup ? numberOf(quoted.from || '') : contactName}</strong>
        <span>{content ? messageTitle(content, t) : kind === 'text' || kind === 'url' ? quoted.body : captionOf(quoted.body || '') || t(`chat.kind.${kind}`)}</span>
      </div>
    );
  };

  const renderReceipt = (ack: number) => {
    if (ack < 1) return null;
    const label = t(ack === 1 ? 'chat.sent' : ack === 2 ? 'chat.delivered' : 'chat.read');
    return (
      <span className={`portal-chat__receipt${ack > 2 ? ' portal-chat__receipt--read' : ''}`} role="img" aria-label={label} title={label}>
        <CheckOutlined />
        {ack > 1 && <CheckOutlined />}
      </span>
    );
  };

  return (
    <div className="portal-card portal-chat">
      <header className="portal-chat__header">
        <Button type="text" icon={<ArrowLeftOutlined />} aria-label={t('chat.back')} onClick={() => navigate('/user-contacts')} />
        <Avatar size={36} className="portal-record__avatar">{contactName.slice(0, 1).toUpperCase()}</Avatar>
        <span className="portal-record__text">
          <h1 className="portal-chat__title">{contactName}</h1>
          <span className="portal-record__meta">{isGroup ? externalId : numberOf(externalId)}</span>
        </span>
        <span className="portal-badge portal-badge--default">{t('chat.readOnly')}</span>
      </header>

      <div className="portal-chat__messages" ref={listRef} onScroll={handleScroll} tabIndex={0} role="region" aria-label={t('chat.messages')}>
        <div ref={contentRef}>
          {(loading || loadingOlder) && <div className="portal-chat__loading"><Spin /></div>}
          {!loading && failed && (
            <div className="portal-chat__loading"><Button onClick={loadPage}>{t('common.retry')}</Button></div>
          )}
          {!loading && !failed && messages.length === 0 && (
            <EmptyState
              variant="inline"
              title={t(known ? 'contacts.noMessages' : 'chat.unknown')}
              description={t(known ? 'chat.empty.help' : 'chat.unknown.help')}
            />
          )}
          {messages.map((item, index) => {
            const date = dateOf(item);
            const previous = messages[index - 1];
            return (
              <React.Fragment key={item.id}>
                {(!previous || dateOf(previous).toDateString() !== date.toDateString()) && (
                  <div className="portal-chat__day"><span>{dayLabel(date)}</span></div>
                )}
                <div className={`portal-chat__message${item.isFromMe ? ' portal-chat__message--mine' : ''}`}>
                  {isGroup && !item.isFromMe && item.from && item.from !== externalId && (
                    <strong className="portal-chat__author">{numberOf(item.from)}</strong>
                  )}
                  {item.isForwarded && <span className="portal-record__meta"><SendOutlined /> {t('chat.forwarded')}</span>}
                  {renderQuote(item)}
                  {renderBody(item)}
                  <span className="portal-chat__time">
                    {intl.formatDate(date, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
                    {item.isFromMe && messageTypeKind(item.type) !== 'call' && renderReceipt(item.ack)}
                  </span>
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default ChatView;
