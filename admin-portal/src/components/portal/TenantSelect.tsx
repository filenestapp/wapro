import React from 'react';
import apiService from '../../services/api';
import { useT } from '../../i18n/useT';
import PagedSelect, { type OptionPage, type PagedOption } from './PagedSelect';

const PAGE_SIZE = 100;

const loadTenants = async (page: number): Promise<OptionPage> => {
  const { data } = await apiService.getTenants(page, PAGE_SIZE);
  return {
    options: (data || []).map((tenant: { id: number; name?: string; code?: string }) => ({
      value: String(tenant.id),
      label: tenant.name || tenant.code || `#${tenant.id}`,
      detail: tenant.code,
    })),
    hasMore: (data || []).length >= PAGE_SIZE,
  };
};

interface TenantSelectProps {
  value?: string | null;
  onChange?: (value: string | null, option?: PagedOption) => void;
  /** Text without a choice. Default: all workspaces. */
  placeholder?: string;
  allowClear?: boolean;
  id?: string;
  /** The saved workspace, shown by name before the list is loaded. */
  known?: PagedOption;
}

/** Choose a workspace by name. Only platform admins see more than their own workspace. */
const TenantSelect: React.FC<TenantSelectProps> = ({ placeholder, ...props }) => {
  const t = useT();
  return <PagedSelect {...props} loadPage={loadTenants} placeholder={placeholder || t('common.allWorkspaces')} />;
};

export default TenantSelect;
