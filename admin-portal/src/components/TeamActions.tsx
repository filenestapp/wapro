import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Table, Tag, Typography } from 'antd';
import { useT } from '../i18n/useT';
import apiService, { ApiError, type TeamAction } from '../services/api';

const failureText = (error: unknown): string => {
  const code = error instanceof ApiError ? error.code : '';
  if (code === 'UPGRADE_REQUIRED') return 'teamActions.upgrade';
  if (code === 'INTEGRATION_UNAVAILABLE') return 'teamActions.unavailable';
  return 'teamActions.failed';
};

export interface TeamActionList {
  actions: TeamAction[];
  loading: boolean;
  /** The ID of the text that says why there are no actions. */
  failure: string;
  retry: () => void;
}

/** The team actions of a workspace. The settings of all workspaces (0) have none. */
export const useTeamActions = (tenantId: number | undefined): TeamActionList => {
  const [state, setState] = useState<Omit<TeamActionList, 'retry'>>({ actions: [], loading: false, failure: '' });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(previous => previous + 1), []);

  useEffect(() => {
    let current = true;
    setState({ actions: [], loading: Boolean(tenantId), failure: '' });
    if (tenantId) {
      apiService.getTeamActions(tenantId)
        .then(actions => { if (current) setState({ actions, loading: false, failure: '' }); })
        .catch(error => { if (current) setState({ actions: [], loading: false, failure: failureText(error) }); });
    }
    return () => { current = false; };
  }, [tenantId, attempt]);

  return { ...state, retry };
};

/** Says why shared flows and plugins cannot use team actions now. Empty when they can. */
export const TeamActionsNotice: React.FC<{ tenantId: number; list: TeamActionList }> = ({ tenantId, list }) => {
  const t = useT();
  if (tenantId === 0) return <Alert type="info" showIcon message={t('teamActions.global')} />;
  if (list.failure) {
    return (
      <Alert
        type="warning"
        showIcon
        message={t(list.failure)}
        action={<Button size="small" onClick={list.retry}>{t('common.retry')}</Button>}
      />
    );
  }
  if (!list.loading && list.actions.length === 0) return <Alert type="info" showIcon message={t('teamActions.empty')} />;
  return null;
};

/** The IDs of the team actions, for editing flows and plugins as JSON. */
const TeamActions: React.FC<{ list: TeamActionList }> = ({ list }) => {
  const t = useT();
  return (
    <div>
      <Typography.Paragraph type="secondary">{t('teamActions.help')}</Typography.Paragraph>
      <Table<TeamAction>
        size="small"
        rowKey="id"
        loading={list.loading}
        dataSource={list.actions}
        pagination={{ pageSize: 5, hideOnSinglePage: true }}
        scroll={{ x: 'max-content' }}
        columns={[
          { title: t('teamActions.name'), dataIndex: 'name' },
          { title: t('teamActions.connection'), dataIndex: 'connectionName' },
          {
            title: t('teamActions.kind'),
            dataIndex: 'kind',
            render: (kind: TeamAction['kind']) => <Tag>{t(`teamActions.kind.${kind}`)}</Tag>,
          },
          {
            title: t('teamActions.id'),
            dataIndex: 'id',
            render: (id: string) => <Typography.Text code copyable={{ text: id }}>{id}</Typography.Text>,
          },
        ]}
      />
    </div>
  );
};

export default TeamActions;
