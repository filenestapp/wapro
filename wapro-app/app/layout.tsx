import type { Metadata, Viewport } from 'next'
import './globals.css'
import { ContactsProvider } from '@/lib/contactsContext'
import { I18nProvider } from '@/components/I18nProvider'
import ExtensionErrorHandler from '@/components/ExtensionErrorHandler'
import AccountEmailDialog from '@/components/AccountEmailDialog'

export const metadata: Metadata = {
  title: 'WAPro - WhatsApp Web Pro',
  description: 'WAPro WhatsApp Web Workspace Application',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#5B3BEA',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script src="/runtime-config.js" />
      </head>
      <body className="min-h-screen bg-[#FAF9FF] text-[#16132B]">
        <I18nProvider>
          <ContactsProvider>
            {children}
          </ContactsProvider>
          {/* Global extension error handler */}
          <ExtensionErrorHandler />
          <AccountEmailDialog />
        </I18nProvider>
      </body>
    </html>
  )
}
