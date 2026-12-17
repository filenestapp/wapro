'use client';

import Link from 'next/link';
import { ArrowLeft, MessageSquareOff } from 'lucide-react';
import { useI18n } from '@/components/I18nProvider';

export default function NotFound() {
  const { t } = useI18n();

  return (
    <div className="min-h-screen bg-[#FAF9FF] flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-[#E8E6F2] shadow-sm p-8 text-center">
        <div className="w-12 h-12 rounded-xl bg-[#F3F0FF] text-[#5B3BEA] flex items-center justify-center mx-auto mb-4">
          <MessageSquareOff className="w-6 h-6" />
        </div>
        <p className="text-xs font-semibold uppercase tracking-wider text-[#5B3BEA] mb-1 tabular-nums">
          404
        </p>
        <h1 className="text-xl font-bold text-[#16132B] mb-2">
          {t('notFound.title')}
        </h1>
        <p className="text-sm text-[#46435C] mb-6">
          {t('notFound.description')}
        </p>
        <Link
          href="/chats"
          className="inline-flex items-center justify-center gap-2 bg-[#5B3BEA] hover:bg-[#4A2BC9] active:bg-[#3C20B0] text-white text-sm font-medium px-5 py-2.5 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus-visible:ring-offset-2"
        >
          <ArrowLeft className="w-4 h-4" />
          {t('notFound.backToChats')}
        </Link>
      </div>
    </div>
  );
}
