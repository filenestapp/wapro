import React, { useEffect, useState } from 'react';
import { Alert, Button, Table, Tag, Typography } from 'antd';
import { useIntl } from 'react-intl';
import apiService, { ApiError, type TeamAction } from '../services/api';

interface TeamActionsProps {
  /** 0 stands for the global settings, which have no team actions. */
  tenantId: number;
}

const failureText = (error: unknown): string => {
  const code = error instanceof ApiError ? error.code : '';
  if (code === 'UPGRADE_REQUIRED') return 'teamActions.upgrade';
  if (code === 'INTEGRATION_UNAVAILABLE') return 'teamActions.unavailable';
  return 'teamActions.failed';
};

/** The team actions that shared Flows and plugins of a workspace can name. */
const TeamActions: React.FC<TeamActionsProps> = ({ tenantId }) => {
  const intl = useIntl();
  const text = (id: string) => intl.formatMessage({ id });
  const [actions, setActions] = useState<TeamAction[]>([]);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setActions([]);
    setFailure('');
    setLoading(tenantId !== 0);
    if (tenantId !== 0) {
      apiService.getTeamActions(tenantId)
        .then(list => { if (current) setActions(list); })
        .catch(error => { if (current) setFailure(failureText(error)); })
        .finally(() => { if (current) setLoading(false); });
    }
    return () => { current = false; };
  }, [tenantId, attempt]);

  if (tenantId === 0) return <Alert type="info" showIcon message={text('teamActions.global')} />;
  if (failure) {
    return (
      <Alert
        type="warning"
        showIcon
        message={text(failure)}
        action={<Button size="small" onClick={() => setAttempt(attempt + 1)}>{text('teamActions.retry')}</Button>}
      />
    );
  }

  return (
    <div>
      <Typography.Paragraph type="secondary">{text('teamActions.help')}</Typography.Paragraph>
      <Table<TeamAction>
        size="small"
        rowKey="id"
        loading={loading}
        dataSource={actions}
        pagination={{ pageSize: 10, hideOnSinglePage: true }}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: text('teamActions.empty') }}
        columns={[
          { title: text('teamActions.name'), dataIndex: 'name' },
          { title: text('teamActions.connection'), dataIndex: 'connectionName' },
          {
            title: text('teamActions.kind'),
            dataIndex: 'kind',
            render: (kind: TeamAction['kind']) => <Tag>{text(`teamActions.kind.${kind}`)}</Tag>,
          },
          { title: text('teamActions.inputs'), dataIndex: 'inputs', render: (inputs: string[]) => inputs.join(', ') || '-' },
          {
            title: text('teamActions.id'),
            dataIndex: 'id',
            render: (id: string) => <Typography.Text code copyable={{ text: id }}>{id}</Typography.Text>,
          },
        ]}
      />
    </div>
  );
};

export default TeamActions;
