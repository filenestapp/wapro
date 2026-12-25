import React, { useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import { useIntl } from 'react-intl';
import AuthPage from '../components/auth/AuthPage';
import { authErrorMessage } from '../utils/authErrors';

interface ServerProblemProps {
  error: unknown;
  onSignOut: () => Promise<void>;
}

/** Shown when the stored session could not be checked. The session stays, so a reload tries again. */
const ServerProblem: React.FC<ServerProblemProps> = ({ error, onSignOut }) => {
  const intl = useIntl();
  const [signingOut, setSigningOut] = useState(false);
  // Screen readers may not read an alert that is there from the start.
  const message = useRef<HTMLSpanElement>(null);
  useEffect(() => message.current?.focus(), []);
  const signOut = () => {
    setSigningOut(true);
    void onSignOut();
  };
  return (
    <AuthPage
      title={intl.formatMessage({ id: 'serverProblem.title' })}
      subtitle={(
        <span ref={message} role="alert" tabIndex={-1} style={{ outline: 'none' }}>
          {authErrorMessage(intl, error, intl.formatMessage({ id: 'error.server' }))}{' '}
          {intl.formatMessage({ id: 'serverProblem.signedIn' })}
        </span>
      )}
      footer={<Button type="link" loading={signingOut} onClick={signOut}>{intl.formatMessage({ id: 'shell.logout' })}</Button>}
    >
      <Button type="primary" size="large" block disabled={signingOut} onClick={() => window.location.reload()}>
        {intl.formatMessage({ id: 'common.retry' })}
      </Button>
    </AuthPage>
  );
};

export default ServerProblem;
