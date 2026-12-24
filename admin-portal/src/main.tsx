import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ConfigProvider, App as AntdApp, theme } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import 'dayjs/locale/zh-cn';

import App from './App';
import AcceptInvitationPage from './pages/AcceptInvitation';
import RecoveryPage from './pages/Recovery';
import { IntlProvider } from './i18n';
import { LocaleProvider, useLocale } from './contexts/LocaleContext';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider, usePortalTheme } from './contexts/ThemeContext';
import './styles/tokens.css';
import './styles.css';
import './styles/portal.css';

// Read the fragment once before routing, including under StrictMode.
const path = window.location.pathname.replace(/\/+$/, '');
const recovering = path === '/recover-account';
const joining = path === '/accept-invitation';
const token = recovering
  ? window.location.hash.slice(1)
  : joining ? new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '' : '';
if (recovering || joining) window.history.replaceState(null, '', path);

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
          boxShadowTertiary: 'none',
        },
        components: {
          Button: { primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none', fontWeight: 500 },
          // A stronger border, so that an empty box is easy to see.
          Checkbox: { colorBorder: isDark ? '#6B7280' : '#A9A5C0' },
          Segmented: { trackBg: isDark ? '#111827' : '#EFEDF7' },
          Menu: {
            itemHeight: 34,
            itemBorderRadius: 8,
            itemMarginInline: 0,
            itemMarginBlock: 1,
            itemColor: isDark ? '#D1D5DB' : '#46435C',
            itemSelectedBg: isDark ? 'rgba(124, 99, 247, 0.2)' : '#EEEAFF',
            itemSelectedColor: isDark ? '#B9A8FF' : '#5B3BEA',
            groupTitleColor: isDark ? '#9CA3AF' : '#6B6882',
            groupTitleFontSize: 12,
          },
          Table: {
            headerBg: isDark ? '#273244' : '#FAF9FF',
            headerColor: isDark ? '#D1D5DB' : '#6B6882',
            headerSplitColor: 'transparent',
            rowHoverBg: isDark ? '#273244' : '#FAF9FF',
            borderColor: isDark ? '#374151' : '#EFEDF7',
          },
        },
      }}
    >
      <IntlProvider locale={locale}>
        <AntdApp>
          {recovering ? <RecoveryPage token={token} />
            : joining ? <AcceptInvitationPage token={token} />
              : <AuthProvider><App /></AuthProvider>}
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
