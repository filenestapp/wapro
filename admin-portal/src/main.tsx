import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ConfigProvider, App as AntdApp, theme } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';

import App from './App';
import RecoveryPage from './pages/Recovery';
import { IntlProvider } from './i18n';
import { LocaleProvider, useLocale } from './contexts/LocaleContext';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider, usePortalTheme } from './contexts/ThemeContext';
import './styles/tokens.css';
import './styles.css';
import './styles/portal.css';

// Read the fragment once before routing, including under StrictMode.
const recovering = window.location.pathname === '/recover-account';
const token = recovering ? window.location.hash.slice(1) : '';
if (recovering) window.history.replaceState(null, '', '/recover-account');

const Root: React.FC = () => {
  const { locale } = useLocale();
  const { effectiveTheme } = usePortalTheme();
  const antdLocale = locale.startsWith('zh') ? zhCN : enUS;
  const isDark = effectiveTheme === 'dark';

  return (
    <ConfigProvider
      locale={antdLocale}
      theme={{
        algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: isDark ? '#7C63F7' : '#5B3BEA',
          colorLink: isDark ? '#B9A8FF' : '#5B3BEA',
          colorInfo: isDark ? '#7C63F7' : '#5B3BEA',
          colorSuccess: isDark ? '#34D399' : '#16A34A',
          colorWarning: isDark ? '#FBBF24' : '#D97706',
          colorError: isDark ? '#F87171' : '#DC2626',
          borderRadius: 8,
          borderRadiusLG: 12,
          fontFamily: "'Onest', 'PingFang SC', 'Microsoft YaHei', -apple-system, BlinkMacSystemFont, sans-serif",
          fontFamilyCode: "'Fira Code', ui-monospace, monospace",
          colorBgLayout: isDark ? '#111827' : '#FAF9FF',
          colorBgContainer: isDark ? '#1F2937' : '#FFFFFF',
          colorBgElevated: isDark ? '#273244' : '#FFFFFF',
          colorBorder: isDark ? '#374151' : '#E8E6F2',
          colorText: isDark ? '#F9FAFB' : '#16132B',
          colorTextSecondary: isDark ? '#D1D5DB' : '#46435C',
        },
      }}
    >
      <IntlProvider locale={locale}>
        <AntdApp>
          {recovering ? <RecoveryPage token={token} /> : <AuthProvider><App /></AuthProvider>}
        </AntdApp>
      </IntlProvider>
    </ConfigProvider>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <LocaleProvider>
        <ThemeProvider>
          <Root />
        </ThemeProvider>
      </LocaleProvider>
    </BrowserRouter>
  </React.StrictMode>
);
