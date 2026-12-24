import React, { useMemo, useState } from 'react';
import { Avatar, Button, Drawer, Dropdown, Layout, Menu } from 'antd';
import type { MenuProps } from 'antd';
import {
  DesktopOutlined,
  GlobalOutlined,
  LogoutOutlined,
  MenuOutlined,
  MoonOutlined,
  SafetyCertificateOutlined,
  SunOutlined,
  UpOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { BsLayoutSidebarInset, BsLayoutSidebarInsetReverse } from 'react-icons/bs';

import { useT } from '../../i18n/useT';
import type { PortalNavItem, PortalNavSection, PortalRoleMode, PortalRouteKey } from '../../types/portal';
import type { PortalThemeMode } from '../../contexts/ThemeContext';

const { Sider, Content } = Layout;

interface PortalShellProps {
  mode: PortalRoleMode;
  sections: PortalNavSection[];
  currentKey: string | null;
  scopeLabel: string;
  userDisplayName?: string;
  userEmail?: string;
  locale: string;
  localeOptions: { label: string; value: string }[];
  themeMode: PortalThemeMode;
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
  scopeLabel,
  userDisplayName,
  userEmail,
  locale,
  localeOptions,
  themeMode,
  onLocaleChange,
  onThemeModeChange,
  onNavigate,
  onLogout,
  onChangeMailbox,
  children,
}) => {
  const t = useT();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const itemLabel = (item: PortalNavItem) => t(item.labelId || `nav.${item.key}`);
  const toMenuItem = (item: PortalNavItem) => ({ key: item.key, icon: item.icon, label: itemLabel(item) });

  // The narrow sidebar has no room for group headings, so lines separate the groups there.
  const menuItems = (compact: boolean) => sections.flatMap<NonNullable<MenuProps['items']>[number]>((section, index) => {
    const items = section.children.map(toMenuItem);
    if (compact) return index > 0 ? [{ type: 'divider' as const, key: `${section.key}-line` }, ...items] : items;
    if (section.untitled) return items;
    return [{ type: 'group' as const, key: section.key, label: t(`nav.section.${section.key}.${mode}`), children: items }];
  });

  const primaryItems = useMemo(
    () => sections.flatMap(section => section.children).filter(item => item.workspacePrimary),
    [sections],
  );

  const handleMenuClick: MenuProps['onClick'] = ({ key }) => {
    onNavigate(key as PortalRouteKey);
    setMobileMenuOpen(false);
  };

  const accountItems: MenuProps['items'] = [
    {
      type: 'group',
      label: t('shell.theme'),
      children: [
        { key: 'theme:system', icon: <DesktopOutlined />, label: t('shell.theme.system') },
        { key: 'theme:light', icon: <SunOutlined />, label: t('shell.theme.light') },
        { key: 'theme:dark', icon: <MoonOutlined />, label: t('shell.theme.dark') },
      ],
    },
    {
      type: 'group',
      label: t('shell.language'),
      children: localeOptions.map(option => ({
        key: `locale:${option.value}`,
        icon: <GlobalOutlined />,
        label: option.label,
      })),
    },
    { type: 'divider' },
    ...(onChangeMailbox ? [{
      key: 'mailbox',
      icon: <SafetyCertificateOutlined />,
      label: t(mode === 'control' ? 'mailbox.recover' : 'mailbox.change'),
    }] : []),
    { key: 'logout', icon: <LogoutOutlined />, label: t('shell.logout') },
  ];

  const handleAccountClick: MenuProps['onClick'] = ({ key }) => {
    if (key.startsWith('theme:')) onThemeModeChange(key.slice(6) as PortalThemeMode);
    else if (key.startsWith('locale:')) onLocaleChange(key.slice(7));
    else if (key === 'mailbox') {
      setMobileMenuOpen(false);
      onChangeMailbox?.();
    } else if (key === 'logout') void onLogout();
  };

  const name = userDisplayName || userEmail || t('shell.account');
  const renderNavigation = (compact: boolean) => (
    <>
      <Menu
        mode="inline"
        selectedKeys={currentKey ? [currentKey] : []}
        items={menuItems(compact)}
        onClick={handleMenuClick}
        className="portal-menu"
      />
      <div className="portal-account">
        <Dropdown
          menu={{
            items: accountItems,
            selectable: true,
            multiple: true,
            selectedKeys: [`theme:${themeMode}`, `locale:${locale}`],
            onClick: handleAccountClick,
          }}
          placement="topLeft"
          trigger={['click']}
        >
          <button type="button" className="portal-account__button" aria-label={`${t('shell.account')}: ${name}`} title={userEmail}>
            <Avatar size={32} icon={<UserOutlined />} className="portal-account__avatar" />
            {!compact && (
              <>
                <span className="portal-account__text">
                  <span className="portal-account__name">{name}</span>
                  <span className="portal-account__scope">{scopeLabel}</span>
                </span>
                <UpOutlined className="portal-account__arrow" />
              </>
            )}
          </button>
        </Dropdown>
      </div>
    </>
  );

  return (
    <Layout className={`portal-app-shell portal-theme-${mode}`}>
      <Sider
        collapsible
        trigger={null}
        collapsed={collapsed}
        onCollapse={setCollapsed}
        width={240}
        collapsedWidth={72}
        className="portal-desktop-sidebar"
      >
        <div className="portal-brand">
          {!collapsed && (
            <div className="portal-brand__identity">
              <img src="/logo.svg" alt="" width={28} height={28} />
              <span className="portal-brand__name">WA Pro</span>
            </div>
          )}
          <Button
            type="text"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={t(collapsed ? 'shell.expand' : 'shell.collapse')}
            className="portal-sidebar-toggle"
            icon={collapsed ? <BsLayoutSidebarInsetReverse /> : <BsLayoutSidebarInset />}
          />
        </div>
        {renderNavigation(collapsed)}
      </Sider>

      <Layout className="portal-main-layout">
        <div className="portal-topbar">
          <Button
            type="text"
            icon={<MenuOutlined />}
            onClick={() => setMobileMenuOpen(true)}
            aria-label={t('shell.openMenu')}
          />
          <img src="/logo.svg" alt="" width={24} height={24} />
          <span className="portal-brand__name">WA Pro</span>
        </div>

        <Content className="portal-content-area">{children}</Content>
      </Layout>

      <Drawer
        title="WA Pro"
        placement="left"
        width={288}
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        className="portal-mobile-drawer"
      >
        {renderNavigation(false)}
      </Drawer>

      {mode === 'workspace' && primaryItems.length > 0 && (
        <nav className="portal-mobile-bottom-nav" aria-label={t('shell.primaryNav')}>
          {primaryItems.map(item => (
            <button
              key={item.key}
              type="button"
              aria-current={currentKey === item.key ? 'page' : undefined}
              onClick={() => onNavigate(item.key)}
            >
              {item.icon}
              <span>{itemLabel(item)}</span>
            </button>
          ))}
        </nav>
      )}
    </Layout>
  );
};

export default PortalShell;
