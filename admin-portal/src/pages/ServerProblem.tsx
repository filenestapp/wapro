import React from 'react';
import { Button } from 'antd';
import { useIntl } from 'react-intl';
import AuthPage from '../components/auth/AuthPage';
import { authErrorMessage } from '../utils/authErrors';

interface ServerProblemProps {
  error: unknown;
  onSignOut: () => void;
}

/** Shown when the stored session could not be checked. The session stays, so a reload tries again. */
const ServerProblem: React.FC<ServerProblemProps> = ({ error, onSignOut }) => {
  const intl = useIntl();
  return (
    <AuthPage
      title={intl.formatMessage({ id: 'serverProblem.title' })}
      subtitle={(
        <>
          {authErrorMessage(intl, error, intl.formatMessage({ id: 'error.server' }))}{' '}
          {intl.formatMessage({ id: 'serverProblem.signedIn' })}
        </>
      )}
      footer={<Button type="link" onClick={onSignOut}>{intl.formatMessage({ id: 'shell.logout' })}</Button>}
    >
      <Button type="primary" size="large" block onClick={() => window.location.reload()}>
        {intl.formatMessage({ id: 'common.retry' })}
      </Button>
    </AuthPage>
  );
};

export default ServerProblem;
