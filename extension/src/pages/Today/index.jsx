import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cake, Check, Clock, ListChecks, ListPlus, MessageCircle, Plus, Send, Sparkles } from 'lucide-react';
import { SmartFollowUp } from './SmartFollowUp';
import { useSmartFollowUp, useTodaySession } from './useSmartFollowUp';
import { WaitingTodoDialog } from './WaitingTodoDialog';
import { readWaitingLinks, waitingTodo } from './waitingTodo';
import { account } from '../../services/smartFollowUp';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import { useTranslation } from '../../hooks/useTranslation';
import whatsappService from '../../services/whatsapp';
import { todoService } from '../../services/todoService';
import { campaignService } from '../../services/campaignService';
import { timeBasedReplyService } from '../../services/timeBasedReplyService';
import { contactService } from '../../services/contactService';
import { GetTodoBadgeCount, isBirthdayToday } from '../../utils/functions';
import { getCurrentDatabase } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import {
  activeCampaigns,
  describeDue,
  describeWait,
  dismissWaitingChat,
  enabledReplies,
  filterDismissedWaiting,
  loadDismissedWaiting,
  saveDismissedWaiting,
} from './todayModel';
import { formatDate } from '../../utils/localFormat';
import { campaignTitle } from '../../utils/valueLabels';

const REFRESH_MS = 30000;

// Soft avatar colours, picked by name so a person keeps the same one.
const AVATAR_TONES = [
  'bg-[#FDE7D9] text-[#8A3B12]',
  'bg-[#E0F2FE] text-[#075985]',
  'bg-[#F3F0FF] text-[#4A2BC9]',
  'bg-[#FEF3C7] text-[#92400E]',
  'bg-[#DCFCE7] text-[#166534]',
];

function avatarTone(name) {
  let sum = 0;
  for (const ch of String(name || '')) sum = (sum + ch.charCodeAt(0)) % 997;
  return AVATAR_TONES[sum % AVATAR_TONES.length];
}

function initialOf(name) {
  const trimmed = String(name || '').trim();
  return trimmed ? Array.from(trimmed)[0].toUpperCase() : '?';
}

const KIND_LABEL_KEYS = {
  image: 'todayKindImage',
  video: 'todayKindVideo',
  audio: 'todayKindAudio',
  document: 'todayKindDocument',
  sticker: 'todayKindSticker',
  location: 'todayKindLocation',
  contact: 'todayKindContact',
  poll: 'todayKindPoll',
  call: 'todayKindCall',
  pending: 'todayKindPending',
  other: 'todayKindOther',
};


function messagePreview(chat, t) {
  if (!chat.kind || chat.kind === 'text') return chat.lastMessage;
  const label = `[${t(KIND_LABEL_KEYS[chat.kind] || 'todayKindOther')}]`;
  return chat.lastMessage ? `${label} ${chat.lastMessage}` : label;
}

const Section = ({ title, count, aside, children }) => (
  <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
    <header className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2">
      <h2 className="min-w-0 break-words text-[15px] font-semibold text-[#16132B] dark:text-gray-100">{title}</h2>
      {count > 0 && (
        <span className="rounded-full bg-[#F3F0FF] px-2 text-xs font-semibold leading-5 text-[#4A2BC9] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]">
          {count}
        </span>
      )}
      {aside && <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">{aside}</span>}
    </header>
    <div className="px-2 pb-2">{children}</div>
  </section>
);

const Empty = ({ children }) => (
  <p className="px-2 pb-3 pt-1 text-sm text-gray-500 dark:text-gray-400">{children}</p>
);

const TodayView = ({ onPageChange }) => {
  const { t, currentLanguage } = useTranslation();
  const { hasOperation, hasPage } = useExtensionPermissions();
  const canAddTodo = hasPage('todolist') && hasOperation('todolist:create');
  // The account this page was opened for. A session change opens the page again.
  const [scope] = useState(account);
  const [todoChat, setTodoChat] = useState(null);
  const [todoSavedFor, setTodoSavedFor] = useState(null);
  const chatButtons = useRef(new Map());
  // The button that opened the form is gone after a save. Keep the focus in the same row.
  useEffect(() => {
    if (todoSavedFor) chatButtons.current.get(todoSavedFor)?.focus();
  }, [todoSavedFor]);
  const [now, setNow] = useState(() => new Date());
  const [waiting, setWaiting] = useState([]);
  const [dismissedWaiting, setDismissedWaiting] = useState(() => loadDismissedWaiting(undefined, getCurrentDatabase().name));
  const [todos, setTodos] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [replies, setReplies] = useState([]);
  const [birthdays, setBirthdays] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const [waitingRows, todoRows, campaignRows, replyRows, contacts] = await Promise.all([
      whatsappService.getWaitingChats(20).catch(() => []),
      todoService.list().catch(() => []),
      campaignService.list().catch(() => []),
      timeBasedReplyService.list().catch(() => []),
      contactService.list().catch(() => []),
    ]);
    setWaiting(waitingRows);
    setTodos(todoRows);
    setCampaigns(campaignRows);
    setReplies(replyRows);
    setBirthdays(contacts.filter((c) => isBirthdayToday(c.customData?.birthday)).length);
    setNow(new Date());
    setLoaded(true);
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    // The panel can load before WhatsApp is ready; reload once it is.
    const onReady = () => load();
    whatsappService.on('ready', onReady);
    return () => {
      clearInterval(timer);
      whatsappService.off('ready', onReady);
    };
  }, [load]);

  const refreshTodos = useCallback(async () => {
    const rows = await todoService.list();
    setTodos(rows);
    const { pendingCount, overdueCount } = await GetTodoBadgeCount(rows);
    const badge = { pendingCount, overdueCount };
    whatsappService.sendToContent('TODO_BADGE_UPDATE', badge);
    window.postMessage({ type: 'TODO_BADGE_UPDATE', payload: badge }, '*');
  }, []);
  const followUp = useSmartFollowUp(todos, refreshTodos, filterDismissedWaiting(waiting, dismissedWaiting), now, currentLanguage);
  const { waiting: visibleWaiting, todayTodos, count: pendingCount } = followUp;
  // Reclassify as the first appointment becomes due, even if the chat refresh is slow.
  const nextCallback = followUp.nextCallback;
  useEffect(() => {
    if (!Number.isFinite(nextCallback)) return;
    const updateClock = () => setNow(new Date());
    const delay = Math.max(0, nextCallback - Date.now());
    const timer = setTimeout(updateClock, Math.min(delay, 2147483647));
    document.addEventListener('visibilitychange', updateClock);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', updateClock);
    };
  }, [nextCallback]);

  const running = useMemo(() => activeCampaigns(campaigns), [campaigns]);
  const autoReplies = useMemo(() => enabledReplies(replies, now), [replies, now]);

  const openChat = async (chatId) => {
    try {
      await whatsappService.request('OPEN_CHAT', { chatId });
    } catch (error) {
      debugLogger.error('[Today] open chat failed:', error);
    }
  };

  const dismissChat = (chat) => {
    setDismissedWaiting((prev) => {
      const next = dismissWaitingChat(prev, chat.chatId, chat.timestamp, Math.floor(Date.now() / 1000));
      saveDismissedWaiting(next, undefined, getCurrentDatabase().name);
      return next;
    });
  };

  const completeTodo = async (todo) => {
    try {
      await todoService.update(todo.id, { completed: true });
      await refreshTodos();
    } catch (error) {
      debugLogger.error('[Today] complete to-do failed:', error);
    }
  };

  const openBirthdays = () => {
    sessionStorage.setItem('birthdayFilter', 'today');
    onPageChange?.('contacts');
  };

  const waitingLinks = readWaitingLinks(scope);
  const dateLabel = formatDate(now, { month: 'long', day: 'numeric', weekday: 'long' });

  return (
    <div className="flex-1 overflow-y-auto bg-[#FAF9FF] p-3 sm:p-5 dark:bg-gray-900">
      <div className="mx-auto flex max-w-3xl flex-col gap-3">
        <header className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0 flex-[1_1_210px]">
            <p className="text-sm text-gray-500 dark:text-gray-400">{dateLabel}</p>
            <h1 className="mt-1 text-xl sm:text-2xl font-semibold text-[#16132B] dark:text-gray-50">
              {!loaded
                ? t('todayLoading')
                : pendingCount > 0
                  ? t('todayHeadline', { count: pendingCount })
                  : t('todayHeadlineClear')}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => onPageChange?.('bulk-message')}
            className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-[#4A2BC9] hover:bg-[#F3F0FF] dark:border-gray-600 dark:bg-gray-800 dark:text-[#B9A8FF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus-visible:ring-offset-2"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            {t('todayNewBulk')}
          </button>
        </header>

        <SmartFollowUp model={followUp} openChat={openChat} />

        <Section
          title={t('todayWaitingTitle')}
          count={visibleWaiting.length}
          aside={visibleWaiting.length > 0 && (
            <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
              {visibleWaiting.length > 1 && <span>{t('todayWaitingSort')}</span>}
              {followUp.access !== 'none' && (
                <button
                  type="button"
                  disabled={followUp.busy}
                  onClick={() => followUp.choose(visibleWaiting)}
                  className="inline-flex items-center gap-1 rounded-full bg-[#F3F0FF] px-3 py-1 font-medium text-[#4A2BC9] hover:bg-[#E6DFFF] disabled:opacity-50 dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF] dark:hover:bg-[#7C63F7]/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus-visible:ring-offset-2"
                >
                  <Sparkles className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
                  {t('todayAnalyzeWaiting')}
                </button>
              )}
            </span>
          )}
        >
          {todoSavedFor && <p role="status" className="px-2 pb-1 text-xs text-gray-500 dark:text-gray-400">{t('sf_saved')}</p>}
          {visibleWaiting.length === 0 ? (
            <Empty>{loaded ? t('todayWaitingEmpty') : '…'}</Empty>
          ) : (
            <ul>
              {visibleWaiting.map((chat) => {
                const wait = describeWait(chat.timestamp, now.getTime());
                return (
                  <li key={chat.chatId} className="group flex flex-wrap items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-700/50">
                    <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-full text-sm font-semibold ${avatarTone(chat.name)}`} aria-hidden="true">
                      {initialOf(chat.name)}
                    </span>
                    <span className="min-w-0 flex-[1_1_80px]">
                      <span className="flex items-center gap-1.5 truncate text-sm font-medium text-[#16132B] dark:text-gray-100">
                        <span className="truncate">{chat.name}</span>
                        {chat.unreadCount > 0 && (
                          <span className="flex-none rounded-full bg-[#5B3BEA] px-1.5 text-[11px] font-semibold leading-4 text-white">
                            {chat.unreadCount}
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[13px] text-gray-500 dark:text-gray-400">{messagePreview(chat, t)}</span>
                    </span>
                    <span className={`flex-none text-xs ${wait.late ? 'font-medium text-[#B42318] dark:text-red-300' : 'text-gray-500 dark:text-gray-400'}`}>
                      {t(wait.key, { count: wait.value })}
                    </span>
                    <button
                      type="button"
                      onClick={() => dismissChat(chat)}
                      aria-label={t('todayDismissWaitingAria', { name: chat.name })}
                      className="inline-flex flex-none items-center gap-1 rounded-full border border-transparent px-1.5 sm:px-2.5 py-1 text-xs font-medium text-gray-500 hover:border-gray-200 hover:bg-white hover:text-[#16132B] dark:text-gray-400 dark:hover:border-gray-600 dark:hover:bg-gray-700 dark:hover:text-gray-100"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only sm:not-sr-only">{t('todayDismissWaiting')}</span>
                    </button>
                    {waitingTodo(todos, chat, waitingLinks) ? (
                      <span title={t('todayTodoAdded')} className="inline-flex flex-none items-center gap-1 px-1.5 py-1 text-xs text-gray-500 sm:px-2.5 dark:text-gray-400">
                        <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="sr-only sm:not-sr-only">{t('todayTodoAdded')}</span>
                      </span>
                    ) : canAddTodo && (
                      <button
                        type="button"
                        onClick={() => {
                          setTodoSavedFor(null);
                          setTodoChat(chat);
                        }}
                        aria-label={t('todayAddTodoAria', { name: chat.name })}
                        title={t('todayAddTodo')}
                        className="inline-flex flex-none items-center gap-1 rounded-full border border-gray-200 px-1.5 sm:px-3 py-1 text-xs font-medium text-[#4A2BC9] hover:border-[#5B3BEA] hover:bg-[#F3F0FF] dark:border-gray-600 dark:text-[#B9A8FF] dark:hover:bg-[#7C63F7]/20"
                      >
                        <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="sr-only sm:not-sr-only">{t('todayAddTodo')}</span>
                      </button>
                    )}
                    <button
                      ref={(element) => {
                        if (element) chatButtons.current.set(chat.chatId, element);
                        else chatButtons.current.delete(chat.chatId);
                      }}
                      type="button"
                      onClick={() => openChat(chat.chatId)}
                      title={t('todayOpenChat')}
                      className="inline-flex flex-none items-center gap-1 rounded-full border border-gray-200 px-1.5 sm:px-3 py-1 text-xs font-medium text-[#4A2BC9] hover:border-[#5B3BEA] hover:bg-[#F3F0FF] dark:border-gray-600 dark:text-[#B9A8FF] dark:hover:bg-[#7C63F7]/20"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only sm:not-sr-only">{t('todayOpenChat')}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section
          title={t('todayTodosTitle')}
          count={todayTodos.length}
          aside={
            <button type="button" onClick={() => onPageChange?.('todolist')} className="font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
              {t('todayAllTodos')}
            </button>
          }
        >
          {todayTodos.length === 0 ? (
            <Empty>{t('todayTodosEmpty')}</Empty>
          ) : (
            <ul>
              {todayTodos.map(({ todo, due }) => {
                const d = describeDue(due, now);
                const callback = followUp.itemFor(todo);
                return (
                  <li key={todo.id} className="flex items-start gap-3 rounded-xl px-2 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/50">
                    <button
                      type="button"
                      onClick={() => completeTodo(todo)}
                      aria-label={t('todayMarkDone', { title: todo.title })}
                      className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-md border-2 border-gray-300 text-transparent hover:border-[#5B3BEA] hover:text-[#5B3BEA] dark:border-gray-500"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <span className="min-w-0 flex-1">
                      {callback ? (
                        <button type="button" className="block max-w-full break-words text-left text-sm font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]"
                          onClick={() => followUp.show(callback)}>
                          {todo.title}
                        </button>
                      ) : <span className="block text-sm text-[#16132B] dark:text-gray-100">{todo.title}</span>}
                      <span className={`mt-0.5 block text-xs ${d.late ? 'text-[#B42318] dark:text-red-300' : 'text-gray-500 dark:text-gray-400'}`}>
                        {t(d.key, { count: d.value, time: d.time })}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <button
            type="button"
            onClick={() => onPageChange?.('todolist')}
            className="ml-2 mb-2 inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-[#4A2BC9] dark:text-gray-400 dark:hover:text-[#B9A8FF]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {t('todayAddTodo')}
          </button>
        </Section>

        {todoChat && (
          <WaitingTodoDialog
            chat={todoChat}
            preview={messagePreview(todoChat, t)}
            scope={scope}
            onClose={() => setTodoChat(null)}
            onSaved={() => {
              setTodoSavedFor(todoChat.chatId);
              setTodoChat(null);
              refreshTodos().catch((error) => debugLogger.error('[Today] refresh to-dos failed:', error));
            }}
          />
        )}

        {(running.length > 0 || autoReplies.length > 0 || birthdays > 0) && (
          <Section title={t('todayRunningTitle')}>
            <ul>
              {running.map(({ campaign, total, done, percent }) => (
                <li key={campaign.id} className="rounded-xl px-2 py-2">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium text-[#16132B] dark:text-gray-100">{campaignTitle(campaign, t)}</span>
                    {campaign.status === 'paused' && (
                      <span className="rounded-full bg-[#FEF3C7] px-2 text-xs leading-5 text-[#92400E]">{t('todayPaused')}</span>
                    )}
                    <span className="tabular-nums text-xs text-gray-500 dark:text-gray-400">{done} / {total}</span>
                    <button type="button" onClick={() => onPageChange?.('stats-history')} className="text-xs font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
                      {t('todayView')}
                    </button>
                  </div>
                  <div
                    className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                    aria-label={campaignTitle(campaign, t)}
                  >
                    <div className="h-full rounded-full bg-[#5B3BEA]" style={{ width: `${percent}%` }} />
                  </div>
                </li>
              ))}
              {autoReplies.map(({ reply, activeNow }) => (
                <li key={reply.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                  <Clock className="h-4 w-4 flex-none text-gray-400" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-[#16132B] dark:text-gray-100">{reply.name}</span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {t('todayReplyHours', { start: reply.startTime, end: reply.endTime })}
                      {activeNow ? ` · ${t('todayReplyOnNow')}` : ''}
                    </span>
                  </span>
                  <button type="button" onClick={() => onPageChange?.('auto-reply')} className="text-xs font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
                    {t('todayAdjust')}
                  </button>
                </li>
              ))}
              {birthdays > 0 && (
                <li className="flex items-center gap-3 rounded-xl px-2 py-2">
                  <Cake className="h-4 w-4 flex-none text-[#B7791F]" aria-hidden="true" />
                  <span className="min-w-0 flex-1 text-sm text-[#16132B] dark:text-gray-100">{t('todayBirthdays', { count: birthdays })}</span>
                  <button type="button" onClick={openBirthdays} className="text-xs font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
                    {t('todayView')}
                  </button>
                </li>
              )}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
};

export default function Today(props) {
  const session = useTodaySession();
  return <TodayView key={session} {...props} />;
}
