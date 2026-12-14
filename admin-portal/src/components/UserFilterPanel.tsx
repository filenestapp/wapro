import { useState, useEffect, useCallback } from 'react';
import { Input, List, Avatar, Spin, Tooltip } from 'antd';
import { UserOutlined, SearchOutlined } from '@ant-design/icons';
import { apiService } from '../services/api';

export interface UserItem {
  id: number;
  email: string;
  displayName?: string;
  phone?: string;
  profileImage?: string;
  whatsappExtensionOnline?: boolean;
  whatsappExtensionConnections?: number;
}

interface UserFilterPanelProps {
  selectedUserId?: string | null;
  onUserSelect: (userId: string, user: UserItem) => void;
}

export default function UserFilterPanel({ selectedUserId, onUserSelect }: UserFilterPanelProps) {
  const [users, setUsers] = useState<UserItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const pageSize = 50;

  const fetchUsers = useCallback(async (p: number, s: string, append = false) => {
    setLoading(true);
    try {
      const result = await apiService.getUsers(p, pageSize);
      const items = result.data || [];
      setUsers(prev => append ? [...prev, ...items] : items);
      setTotal(result.pagination?.total || 0);
      setHasMore(items.length >= pageSize);
    } catch {
      // ignore
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    setPage(1);
    fetchUsers(1, search);
  }, [search, fetchUsers]);

  const loadMore = () => {
    const nextPage = page + 1;
    setPage(nextPage);
    fetchUsers(nextPage, search, true);
  };

  const filteredUsers = search
    ? users.filter(u =>
        u.email?.toLowerCase().includes(search.toLowerCase()) ||
        u.displayName?.toLowerCase().includes(search.toLowerCase())
      )
    : users;

  return (
    <div className="portal-user-filter-panel">
      <div className="portal-user-filter-panel__search">
        <Input
          prefix={<SearchOutlined />}
          placeholder="Search users..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          allowClear
        />
      </div>
      <div className="portal-user-filter-panel__list">
        <Spin spinning={loading && page === 1}>
          <List
            dataSource={filteredUsers}
            renderItem={(user) => {
                const connections = user.whatsappExtensionConnections || 0;
                const online = Boolean(user.whatsappExtensionOnline || connections > 0);
                const statusLabel = online
                  ? `Extension online${connections > 1 ? ` · ${connections} connections` : ''}`
                  : 'Extension offline';

                return (
                  <List.Item
                    key={user.id}
                    onClick={() => onUserSelect(String(user.id), user)}
                    className={`portal-user-filter-panel__item${selectedUserId === String(user.id) ? ' portal-user-filter-panel__item--selected' : ''}`}
                  >
                    <List.Item.Meta
                      avatar={(
                        <Tooltip title={statusLabel}>
                          <span className="portal-user-filter-panel__avatar">
                            <Avatar
                              size="small"
                              src={user.profileImage || undefined}
                              icon={<UserOutlined />}
                            />
                            <span
                              aria-label={statusLabel}
                              className={`portal-user-filter-panel__status-dot${online ? ' portal-user-filter-panel__status-dot--online' : ''}`}
                              role="img"
                            />
                          </span>
                        </Tooltip>
                      )}
                      title={<span className="portal-user-filter-panel__item-title">{user.displayName || user.email}</span>}
                      description={<span className="portal-user-filter-panel__item-description">{user.email}</span>}
                    />
                  </List.Item>
                );
              }}
          />
          {hasMore && !loading && (
            <div className="portal-user-filter-panel__load-more">
              <a onClick={loadMore}>Load More</a>
            </div>
          )}
          {loading && page > 1 && (
            <div className="portal-user-filter-panel__load-more">
              <Spin size="small" />
            </div>
          )}
        </Spin>
      </div>
      <div className="portal-user-filter-panel__footer">
        {total} users total
      </div>
    </div>
  );
}
