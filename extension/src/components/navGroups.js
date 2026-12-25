// Panel navigation: six places plus Settings, and on the Business plan also
// Workspace. Each place holds one or more existing pages, shown as tabs at the
// top when there is more than one.

export const NAV_GROUPS = [
  {
    id: 'today',
    labelKey: 'navToday',
    pages: [
      { id: 'dashboard', labelKey: 'tabToday' },
      { id: 'todolist', labelKey: 'tabTodos' },
    ],
  },
  {
    id: 'contacts',
    labelKey: 'navContacts',
    pages: [
      { id: 'contacts', labelKey: 'tabPeople' },
      { id: 'groups', labelKey: 'tabGroups' },
      { id: 'call-logs', labelKey: 'tabCalls' },
    ],
  },
  {
    id: 'bulk',
    labelKey: 'navBulk',
    pages: [
      { id: 'bulk-message', labelKey: 'tabNewBulk' },
      { id: 'stats-history', labelKey: 'tabBulkHistory' },
    ],
  },
  {
    id: 'library',
    labelKey: 'navLibrary',
    pages: [
      { id: 'knowledge-base', labelKey: 'tabQuickReplies' },
      { id: 'message-templates', labelKey: 'tabTemplates' },
      { id: 'media-library', labelKey: 'tabMedia' },
    ],
  },
  {
    id: 'automation',
    labelKey: 'navAutomation',
    pages: [
      { id: 'auto-reply', labelKey: 'tabRules' },
      { id: 'workflow', labelKey: 'tabFlows' },
      { id: 'message-forwarding', labelKey: 'tabForwarding' },
    ],
  },
  {
    id: 'reports',
    labelKey: 'navReports',
    pages: [
      { id: 'message-stats', labelKey: 'tabMetrics' },
      { id: 'ai-analysis', labelKey: 'tabChatAnalysis' },
    ],
  },
];

// What a team shares. Only in the menu on the Business plan.
export const WORKSPACE_GROUP = {
  id: 'workspace',
  labelKey: 'navWorkspace',
  pages: [
    { id: 'credentials', labelKey: 'spConnections' },
    { id: 'plugins', labelKey: 'tabPlugins' },
  ],
};

export const SETTINGS_GROUP = {
  id: 'settings',
  labelKey: 'navSettings',
  pages: [
    { id: 'settings', labelKey: 'navSettings' },
  ],
};

export const ALL_NAV_GROUPS = [...NAV_GROUPS, WORKSPACE_GROUP, SETTINGS_GROUP];

export function findGroupForPage(pageId) {
  return ALL_NAV_GROUPS.find((group) => group.pages.some((page) => page.id === pageId)) || null;
}

// Pages split out of an older page keep that page's permission, so a team
// member who was kept out of the old page stays out of the new one.
const PERMISSION_SOURCE = {
  'auto-reply': 'knowledge-base',
  groups: 'contacts',
};

export function permissionKey(pageId) {
  return PERMISSION_SOURCE[pageId] || pageId;
}

export function isPageAllowed(pagePermissions, pageId) {
  return (pagePermissions || {})[permissionKey(pageId)] !== false;
}

/**
 * The page to open for a group: the one last visited in it if still allowed,
 * otherwise its first allowed page. Null when every page is blocked.
 */
export function pickGroupPage(group, pagePermissions, lastVisited) {
  if (lastVisited && group.pages.some((p) => p.id === lastVisited) && isPageAllowed(pagePermissions, lastVisited)) {
    return lastVisited;
  }
  const allowed = group.pages.find((p) => isPageAllowed(pagePermissions, p.id));
  return allowed ? allowed.id : null;
}
