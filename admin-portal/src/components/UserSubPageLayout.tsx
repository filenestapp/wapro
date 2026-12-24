import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import apiService from '../services/api';
import { useT } from '../i18n/useT';
import PagedSelect, { type OptionPage, type PagedOption } from './portal/PagedSelect';

const PAGE_SIZE = 50;

interface UserItem {
  id: number;
  email?: string;
  displayName?: string;
  phone?: string;
  whatsappExtensionOnline?: boolean;
  whatsappExtensionConnections?: number;
}

/** One page of WhatsApp users to choose from, by name. */
export const loadUserOptions = async (page: number, tenantId?: string): Promise<OptionPage> => {
  const { data } = await apiService.getUsers(page, PAGE_SIZE, tenantId);
  return {
    options: ((data || []) as UserItem[]).map(user => ({
      value: String(user.id),
      label: user.displayName || user.email || user.phone || `#${user.id}`,
      detail: user.email || user.phone,
      online: Boolean(user.whatsappExtensionOnline || (user.whatsappExtensionConnections || 0) > 0),
    })),
    hasMore: (data || []).length >= PAGE_SIZE,
  };
};

const loadUsers = (page: number) => loadUserOptions(page);

const UserFilterContext = createContext<ReactNode>(null);

/** The WhatsApp user filter of the current page. FilterToolbar shows it, pages do not need to. */
export const useUserFilter = () => useContext(UserFilterContext);

interface UserSubPageLayoutProps {
  /** The page works on one user, so a workspace with a single user gets that user chosen. */
  requireUser?: boolean;
  children: (userId: string | null) => ReactNode;
}

export default function UserSubPageLayout({ requireUser = false, children }: UserSubPageLayoutProps) {
  const t = useT();
  // The whole choice, so the filter of the next page can show the name before that user is loaded.
  const [selectedUser, setSelectedUser] = useState<PagedOption | null>(null);
  const [onlyUserId, setOnlyUserId] = useState<string | null>(null);

  const handleLoaded = useCallback((options: PagedOption[], complete: boolean) => {
    setOnlyUserId(complete && options.length === 1 ? options[0].value : null);
  }, []);

  const filter = useMemo(() => (
    <span hidden={onlyUserId !== null}>
      <PagedSelect
        loadPage={loadUsers}
        value={selectedUser?.value}
        known={selectedUser || undefined}
        onChange={(_, option) => setSelectedUser(option || null)}
        onLoaded={handleLoaded}
        placeholder={t(requireUser ? 'userFilter.choose' : 'userFilter.all')}
      />
    </span>
  ), [handleLoaded, onlyUserId, requireUser, selectedUser, t]);

  const userId = selectedUser?.value ?? (requireUser ? onlyUserId : null);

  return <UserFilterContext.Provider value={filter}>{children(userId)}</UserFilterContext.Provider>;
}
