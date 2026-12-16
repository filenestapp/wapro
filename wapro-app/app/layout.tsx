import './globals.css'
import { ContactsProvider } from '@/lib/contactsContext'
import { I18nProvider } from '@/components/I18nProvider'
import ExtensionErrorHandler from '@/components/ExtensionErrorHandler'

export const metadata = {
  title: 'WAPro - WhatsApp Web Pro',
  description: 'WAPro WhatsApp Web Workspace Application',
  viewport: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="zh">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
        <meta name="theme-color" content="#25D366" />
        <script src="/runtime-config.js" />
      </head>
      <body>
        <div className="min-h-screen bg-whatsapp-gray">
          <I18nProvider>
            <ContactsProvider>
              {children}
            </ContactsProvider>
            {/* Global extension error handler */}
            <ExtensionErrorHandler />
          </I18nProvider>
        </div>
      </body>
    </html>
  )
}
