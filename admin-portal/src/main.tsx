import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ConfigProvider, App as AntdApp, theme } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';

import App from './App';
import { IntlProvider } from './i18n';
import { LocaleProvider, useLocale } from './contexts/LocaleContext';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider, usePortalTheme } from './contexts/ThemeContext';
import './styles.css';
import './styles/tokens.css';
import './styles/portal.css';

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
          colorPrimary: '#2563EB',
          colorInfo: '#2563EB',
          colorSuccess: '#0F766E',
          colorWarning: '#F97316',
          borderRadius: 18,
          fontFamily: '"Work Sans", "Segoe UI", sans-serif',
          colorBgLayout: isDark ? '#0B1120' : '#F6F8FB',
          colorBgContainer: isDark ? '#111827' : '#FFFFFF',
          colorBorder: isDark ? '#253044' : '#DBE3EF',
          colorText: isDark ? '#E5ECF7' : '#102033',
        },
      }}
    >
      <IntlProvider locale={locale}>
        <AntdApp>
          <App />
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
          <AuthProvider>
            <Root />
          </AuthProvider>
        </ThemeProvider>
      </LocaleProvider>
    </BrowserRouter>
  </React.StrictMode>
);
