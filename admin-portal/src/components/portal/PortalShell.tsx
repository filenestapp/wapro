import React, { useMemo, useState } from 'react';
import {
  Avatar,
  Button,
  Drawer,
  Dropdown,
  Layout,
  Menu,
  Space,
  Tag,
  Typography,
} from 'antd';
import type { MenuProps } from 'antd';
import {
  DesktopOutlined,
  GlobalOutlined,
  LogoutOutlined,
  MenuOutlined,
  MoonOutlined,
  SafetyCertificateOutlined,
  SunOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useIntl } from 'react-intl';
import { BsLayoutSidebarInset, BsLayoutSidebarInsetReverse } from 'react-icons/bs';

import type { PortalNavSection, PortalRoleMode, PortalRouteKey } from '../../types/portal';
import type { PortalEffectiveTheme, PortalThemeMode } from '../../contexts/ThemeContext';

const { Sider, Content } = Layout;
const { Text } = Typography;

interface PortalShellProps {
  mode: PortalRoleMode;
  sections: PortalNavSection[];
  currentKey: string | null;
  selectedSectionKey?: string;
  scopeLabel: string;
  userDisplayName?: string;
  userEmail?: string;
  locale: string;
  localeOptions: { label: string; value: string }[];
  themeMode: PortalThemeMode;
  effectiveTheme: PortalEffectiveTheme;
  onLocaleChange: (value: string) => void;
  onThemeModeChange: (mode: PortalThemeMode) => void;
  onNavigate: (key: PortalRouteKey) => void;
  onLogout: () => Promise<void>;
  onChangeMailbox?: () => void;
  children: React.ReactNode;
}

const PortalShell: React.FC<PortalShellProps> = ({
  mode,
  sections,
  currentKey,
  selectedSectionKey,
  scopeLabel,
  userDisplayName,
  userEmail,
  locale,
  localeOptions,
  themeMode,
  effectiveTheme,
  onLocaleChange,
  onThemeModeChange,
  onNavigate,
  onLogout,
  onChangeMailbox,
  children,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const menuItems = useMemo<MenuProps['items']>(() => sections.map(section => ({
    key: section.key,
    icon: section.icon,
    label: section.label,
    children: section.children.map(item => ({
      key: item.key,
      icon: item.icon,
      label: item.label,
    })),
  })), [sections]);

  const workspacePrimaryItems = useMemo(() => sections
    .flatMap(section => section.children)
    .filter(item => item.workspacePrimary), [sections]);

  const selectedKeys = currentKey ? [currentKey] : [];
  const openKeys = selectedSectionKey ? [selectedSectionKey] : [];

  const handleMenuClick: MenuProps['onClick'] = ({ key }) => {
    onNavigate(key as PortalRouteKey);
    setMobileMenuOpen(false);
  };

  const intl = useIntl();
  const userMenuItems: MenuProps['items'] = [
    ...(onChangeMailbox ? [{
      key: 'mailbox',
      icon: <SafetyCertificateOutlined />,
      label: intl.formatMessage({ id: mode === 'control' ? 'mailbox.recover' : 'mailbox.change' }),
    }] : []),
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: 'Logout',
    },
  ];

  const themeMenuItems: MenuProps['items'] = [
    {
      key: 'system',
      icon: <DesktopOutlined />,
      label: 'Follow system',
    },
    {
      key: 'light',
      icon: <SunOutlined />,
      label: 'Light',
    },
    {
      key: 'dark',
      icon: <MoonOutlined />,
      label: 'Dark',
    },
  ];

  const localeMenuItems: MenuProps['items'] = localeOptions.map(option => ({
    key: option.value,
    label: option.label,
  }));

  const themeIcon = themeMode === 'system'
    ? <DesktopOutlined />
    : effectiveTheme === 'dark'
      ? <MoonOutlined />
      : <SunOutlined />;

  const renderNavigationMenu = (variant: 'desktop' | 'mobile') => (
    <Menu
      mode="inline"
      selectedKeys={selectedKeys}
      defaultOpenKeys={openKeys}
      items={menuItems}
      onClick={handleMenuClick}
      className={variant === 'desktop' ? 'portal-menu' : 'portal-mobile-drawer-menu'}
    />
  );

  const renderSidebarControls = (variant: 'desktop' | 'mobile') => {
    const compact = variant === 'desktop' && collapsed;
    const currentLocaleLabel = localeOptions.find(option => option.value === locale)?.label || locale;

    return (
      <div className={`portal-sidebar-controls portal-sidebar-controls--${variant}${compact ? ' portal-sidebar-controls--compact' : ''}`}>
        <div className="portal-sidebar-controls__quick-row">
          <Dropdown
            menu={{
              items: themeMenuItems,
              selectedKeys: [themeMode],
              onClick: ({ key }) => onThemeModeChange(key as PortalThemeMode),
            }}
            placement={variant === 'desktop' ? 'topLeft' : 'bottomLeft'}
          >
            <Button
              type="text"
              icon={themeIcon}
              className="portal-sidebar-controls__icon-button"
              aria-label="Change theme"
            >
              {!compact && <span>{themeMode === 'system' ? 'System' : themeMode === 'dark' ? 'Dark' : 'Light'}</span>}
            </Button>
          </Dropdown>
          <Dropdown
            menu={{
              items: localeMenuItems,
              selectedKeys: [locale],
              onClick: ({ key }) => onLocaleChange(String(key)),
            }}
            placement={variant === 'desktop' ? 'topLeft' : 'bottomLeft'}
          >
            <Button
              type="text"
              icon={<GlobalOutlined />}
              className="portal-sidebar-controls__icon-button"
              aria-label="Change language"
            >
              {!compact && <span>{currentLocaleLabel}</span>}
            </Button>
          </Dropdown>
        </div>
        <div className="portal-scope-pill portal-sidebar-controls__scope" title={scopeLabel}>
          <SafetyCertificateOutlined />
          {!compact && (
            <>
              <span>{mode === 'control' ? 'Control' : 'Workspace'}</span>
              <Tag color={mode === 'control' ? 'gold' : 'purple'}>{scopeLabel}</Tag>
            </>
          )}
        </div>
        <Dropdown
          menu={{
            items: userMenuItems,
            onClick: async ({ key }) => {
              if (key === 'mailbox') {
                setMobileMenuOpen(false);
                onChangeMailbox?.();
              }
              if (key === 'logout') {
                await onLogout();
              }
            },
          }}
          placement={variant === 'desktop' ? 'topRight' : 'bottomRight'}
        >
          <Button type="text" className="portal-user-pill portal-sidebar-controls__user">
            <Avatar icon={<UserOutlined />} />
            {!compact && (
              <div>
                <div className="portal-user-pill__name">{userDisplayName || 'Admin'}</div>
                {userEmail && (
                  <div className="portal-user-pill__meta">
                    {userEmail}
                  </div>
                )}
              </div>
            )}
          </Button>
        </Dropdown>
      </div>
    );
  };

  return (
    <Layout className={`portal-app-shell portal-theme-${mode}`}>
      <Sider
        collapsible
        trigger={null}
        collapsed={collapsed}
        onCollapse={setCollapsed}
        width={288}
        collapsedWidth={88}
        className="portal-desktop-sidebar"
      >
        <div className="portal-brand">
          {!collapsed && (
            <div className="portal-brand__identity">
              <img src="/logo.svg" alt="WA Pro" width={40} height={40} style={{ flexShrink: 0 }} />
              <Text className="portal-brand__eyebrow">Admin Portal</Text>
            </div>
          )}
          <Button
            type="text"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            className="portal-sidebar-toggle"
            icon={collapsed ? <BsLayoutSidebarInsetReverse /> : <BsLayoutSidebarInset />}
          />
        </div>

        {renderNavigationMenu('desktop')}
        {renderSidebarControls('desktop')}
      </Sider>

      <Layout className="portal-main-layout">
        <div className="portal-topbar">
          <Space align="center" size={12}>
            <Button
              type="text"
              icon={<MenuOutlined />}
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="portal-mobile-menu-trigger"
            />
            <Text className="portal-topbar__label">Admin Portal</Text>
          </Space>
        </div>

        <Content className="portal-content-area">
          <div className="portal-page-surface">
            {children}
          </div>
        </Content>
      </Layout>

      <Drawer
        title={mode === 'control' ? 'Control Navigation' : 'Workspace Navigation'}
        placement="left"
        width={320}
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
      >
        {renderNavigationMenu('mobile')}
        {renderSidebarControls('mobile')}
      </Drawer>

      {mode === 'workspace' && workspacePrimaryItems.length > 0 && (
        <nav className="portal-mobile-bottom-nav" aria-label="Workspace primary navigation">
          {workspacePrimaryItems.map(item => (
            <Button
              key={item.key}
              type={currentKey === item.key ? 'primary' : 'text'}
              icon={item.icon}
              onClick={() => onNavigate(item.key)}
            >
              {item.shortLabel || item.label}
            </Button>
          ))}
        </nav>
      )}
    </Layout>
  );
};

export default PortalShell;
