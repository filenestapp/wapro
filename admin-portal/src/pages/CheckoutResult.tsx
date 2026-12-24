import React from 'react';
import { CheckCircleFilled, InfoCircleFilled } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import { Link } from 'react-router-dom';
import AuthPage from '../components/auth/AuthPage';

/**
 * Where Stripe sends a customer without an Admin Portal session, for example after a payment from
 * the extension (contract §6). It shows no account data.
 */
const CheckoutResult: React.FC<{ canceled: boolean }> = ({ canceled }) => {
  const intl = useIntl();
  const id = canceled ? 'checkout.canceled' : 'checkout.success';
  return (
    <AuthPage
      title={intl.formatMessage({ id: `${id}.title` })}
      subtitle={intl.formatMessage({ id: `${id}.text` })}
      footer={<Link to="/login">{intl.formatMessage({ id: 'checkout.signIn' })}</Link>}
    >
      <div className="auth-page__result" aria-hidden="true">
        {canceled
          ? <InfoCircleFilled style={{ color: 'var(--portal-muted)' }} />
          : <CheckCircleFilled style={{ color: 'var(--portal-primary)' }} />}
      </div>
    </AuthPage>
  );
};

export default CheckoutResult;
