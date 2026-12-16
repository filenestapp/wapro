import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

const SUPPORTED_LANGUAGES = ['zh', 'en'];

// Initialize i18n at module load time (singleton)
const i18n = i18next
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
      resources: {
        zh: {
          translation: {
          // LoginPage
          'app.title': 'WAPro',
          'app.subtitle': 'WhatsApp Web Pro',
          'login.welcome': '欢迎使用 WAPro',
          'login.subtitle': '请输入您的手机号以继续',
          'login.phoneLabel': '手机号',
          'login.phonePlaceholder': '请输入手机号',
          'login.otpLabel': '输入验证码',
          'login.otpSubtitle': '验证您的手机号',
          'login.otpSentTo': '请输入发送至以下号码的 6 位验证码',
          'login.continue': '继续',
          'login.verify': '验证',
          'login.wrongNumber': '号码有误？',
          'login.sending': '发送中...',
          'login.verifying': '验证中...',
          'login.networkError': '网络错误，请重试。',
          'login.invalidOtp': '验证码无效',
          'login.sendOtpFailed': '发送验证码失败',
          'login.termsNotice': '继续即表示您同意我们的服务条款和隐私政策',

          // ChatsPage
          'chats.title': 'WAPro',
          'chats.searchPlaceholder': 'Search contacts...',
          'chats.loading': 'Loading chats...',
          'chats.noChats': 'No chats yet',
          'chats.startConversation': 'Start a conversation!',
          'chats.noMessages': 'No messages yet',
          'chats.loadingMore': 'Loading more...',
          'chats.showingContacts': 'Showing {{count}} of {{total}} contacts',
          'chats.noMoreContacts': 'No more contacts',
          'chats.groupChat': 'Group Chat',
          'chats.unreadMessages': '{{count}} 个联系人有未读消息',
          'chats.searchCountry': 'Search country...',
          'country.notFound': 'No countries found',

          // ChatDetailPage
          'chat.sendButton': 'Send message',
          'chat.typePlaceholder': 'Type a message',
          'chat.translate': 'Translate',
          'chat.translating': 'Translating...',
          'chat.failedToLoad': 'Failed to load messages',
          'chat.translationFailed': 'Translation failed. Please try again.',
          'chat.failedToSend': 'Failed to send message',
          'chat.startConversation': 'Start the conversation!',
          'chat.noMessagesYet': 'No messages yet',
          'chat.loadMore': 'Load more messages',
          'chat.noMoreMessages': 'No more messages',

          // Media types
          'media.image': 'Image',
          'media.video': 'Video',
          'media.audio': 'Audio',
          'media.document': 'Document',
          'media.contact': 'Contact',
          'media.location': 'Location',
          'media.voiceNote': 'Voice Note',

          // ExtensionErrorHandler
          'error.extensionTitle': '扩展连接失败',
          'error.extensionMessage': '浏览器的 WAPro 扩展没有运行，请确保电脑端的 WhatsApp Web 已打开且 WAPro 扩展正常工作，然后刷新页面',
          'error.refreshButton': '刷新页面',

          // Time formats
          'time.today': 'Today',
          'time.yesterday': 'Yesterday',
        },
      },
      en: {
        translation: {
          // LoginPage
          'app.title': 'WAPro',
          'app.subtitle': 'WhatsApp Web Pro',
          'login.welcome': 'Welcome to WAPro',
          'login.subtitle': 'Enter your phone number to continue',
          'login.phoneLabel': 'Phone Number',
          'login.phonePlaceholder': 'Phone number',
          'login.otpLabel': 'Enter OTP code',
          'login.otpSubtitle': 'Verify your number',
          'login.otpSentTo': 'Enter the 6-digit code sent to',
          'login.continue': 'Continue',
          'login.verify': 'Verify',
          'login.wrongNumber': 'Wrong number?',
          'login.sending': 'Sending...',
          'login.verifying': 'Verifying...',
          'login.networkError': 'Network error. Please try again.',
          'login.invalidOtp': 'Invalid OTP',
          'login.sendOtpFailed': 'Failed to send OTP',
          'login.termsNotice': 'By continuing, you agree to our Terms of Service and Privacy Policy',

          // ChatsPage
          'chats.title': 'WAPro',
          'chats.searchPlaceholder': 'Search contacts...',
          'chats.loading': 'Loading chats...',
          'chats.noChats': 'No chats yet',
          'chats.startConversation': 'Start a conversation!',
          'chats.noMessages': 'No messages yet',
          'chats.loadingMore': 'Loading more...',
          'chats.showingContacts': 'Showing {{count}} of {{total}} contacts',
          'chats.noMoreContacts': 'No more contacts',
          'chats.groupChat': 'Group Chat',
          'chats.unreadMessages': '{{count}} chats with unread messages',
          'chats.searchCountry': 'Search country...',
          'country.notFound': 'No countries found',

          // ChatDetailPage
          'chat.sendButton': 'Send message',
          'chat.typePlaceholder': 'Type a message',
          'chat.translate': 'Translate',
          'chat.translating': 'Translating...',
          'chat.failedToLoad': 'Failed to load messages',
          'chat.translationFailed': 'Translation failed. Please try again.',
          'chat.failedToSend': 'Failed to send message',
          'chat.startConversation': 'Start the conversation!',
          'chat.noMessagesYet': 'No messages yet',
          'chat.loadMore': 'Load more messages',
          'chat.noMoreMessages': 'No more messages',

          // Media types
          'media.image': 'Image',
          'media.video': 'Video',
          'media.audio': 'Audio',
          'media.document': 'Document',
          'media.contact': 'Contact',
          'media.location': 'Location',
          'media.voiceNote': 'Voice Note',

          // ExtensionErrorHandler
          'error.extensionTitle': 'Extension Connection Failed',
          'error.extensionMessage': 'The WAPro extension is not running. Please ensure WhatsApp Web is open and the extension is active, then refresh the page.',
          'error.refreshButton': 'Refresh Page',

          // Time formats
          'time.today': 'Today',
          'time.yesterday': 'Yesterday',
        },
      },
    },
    lng: 'en', // 默认语言，会被 detector 覆盖
    fallbackLng: 'en',
    interpolation: { escapeValue: false },

    detection: {
      // 浏览器语言检测
      order: ['querystring', 'cookie', 'navigator'],
      caches: ['cookie'],
    },
  });

// Export the i18n instance (init returns a promise, but the instance is usable immediately)
export default i18next;
export { i18next as i18n };
