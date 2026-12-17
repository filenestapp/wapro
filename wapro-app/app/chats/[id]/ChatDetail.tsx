'use client';

import { useParams } from 'next/navigation';
import ChatWorkspace from '@/components/ChatWorkspace';

function getChatIdFromUrl(): string {
  if (typeof window !== 'undefined') {
    const pathParts = window.location.pathname.split('/');
    const chatsIndex = pathParts.indexOf('chats');
    if (chatsIndex !== -1 && pathParts[chatsIndex + 1]) {
      return decodeURIComponent(pathParts[chatsIndex + 1]);
    }
  }
  return '';
}

export default function ChatDetail() {
  const params = useParams();
  const paramId = params?.id as string | undefined;
  const chatId = paramId && paramId !== '_chat_' ? decodeURIComponent(paramId) : getChatIdFromUrl();

  return <ChatWorkspace initialChatId={chatId || undefined} />;
}
