'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MessageSquare } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useContacts } from '@/lib/contactsContext';
import { useI18n } from '@/components/I18nProvider';
import ChatListSidebar from '@/components/ChatListSidebar';
import ChatPanel from '@/components/ChatPanel';

interface ChatWorkspaceProps {
  initialChatId?: string;
}

export default function ChatWorkspace({ initialChatId }: ChatWorkspaceProps) {
  const router = useRouter();
  const { t } = useI18n();
  const { ensureContactsLoaded } = useContacts();
  const [activeChatId, setActiveChatId] = useState<string | null>(initialChatId || null);

  useEffect(() => {
    setActiveChatId(initialChatId || null);
  }, [initialChatId]);

  useEffect(() => {
    if (!apiClient.isAuthenticated()) {
      router.replace('/');
      return;
    }
    ensureContactsLoaded();
  }, [router, ensureContactsLoaded]);

  const handleSelectChat = (chatId: string) => {
    setActiveChatId(chatId);
  };

  const handleBack = () => {
    if (initialChatId) {
      router.push('/chats');
    } else {
      setActiveChatId(null);
    }
  };

  return (
    <div className="h-screen bg-[#FAF9FF] lg:p-4 flex justify-center overflow-hidden">
      <div className="w-full max-w-6xl mx-auto h-full bg-white lg:rounded-2xl lg:border lg:border-[#E8E6F2] lg:shadow-sm flex overflow-hidden">
        {/* Left Chat List Sidebar (visible on mobile only when no chat is active, always visible on lg+) */}
        <div
          className={`${
            activeChatId ? 'hidden lg:flex' : 'flex'
          } w-full lg:w-[340px] lg:flex-shrink-0 lg:border-r lg:border-[#E8E6F2] h-full`}
        >
          <ChatListSidebar activeChatId={activeChatId} onSelectChat={handleSelectChat} />
        </div>

        {/* Right Active Chat or Desktop Empty Placeholder */}
        <main
          className={`${
            activeChatId ? 'flex' : 'hidden lg:flex'
          } flex-1 min-w-0 h-full bg-[#FAF9FF]`}
        >
          {activeChatId ? (
            <ChatPanel chatId={activeChatId} onBack={handleBack} showBackButton />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-16 h-16 rounded-2xl bg-[#F3F0FF] text-[#5B3BEA] border border-[#E8E6F2] flex items-center justify-center mb-4">
                <MessageSquare className="w-8 h-8" strokeWidth={1.8} />
              </div>
              <h2 className="text-lg font-semibold text-[#16132B] mb-2">
                {t('chats.selectPromptTitle')}
              </h2>
              <p className="text-sm text-[#46435C] max-w-sm leading-relaxed">
                {t('chats.selectPromptDesc')}
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
