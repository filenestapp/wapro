import React from 'react';
import { Segmented } from 'antd';
import { useIntl } from 'react-intl';
import type { BillingInterval, PaidPlanCode } from '../../services/api';
import { findPlan, formatPlanPrice } from '../../config/billingPlans';

export interface SignUpPlan {
  code: PaidPlanCode;
  interval: BillingInterval;
}

interface PlanChoiceProps {
  value: SignUpPlan;
  onChange: (plan: SignUpPlan) => void;
  disabled?: boolean;
}

/** Plan of a new account: the Pro trial, or Business, which is paid right after sign-up. */
const PlanChoice: React.FC<PlanChoiceProps> = ({ value, onChange, disabled }) => {
  const intl = useIntl();
  const text = (id: string) => intl.formatMessage({ id });
  const business = findPlan('business')!;
  const price = (interval: BillingInterval) =>
    intl.formatMessage({ id: `register.price.${interval}` }, { price: formatPlanPrice(business, interval).amount });

  const card = (code: PaidPlanCode, title: string, lines: string[]) => (
    <label className="auth-plan__card">
      <input type="radio" name="plan" value={code} checked={value.code === code} onChange={() => onChange({ ...value, code })} />
      <strong>{title}</strong>
      {lines.map((line) => <span key={line}>{line}</span>)}
    </label>
  );

  return (
    <fieldset className="auth-plan" disabled={disabled}>
      <legend>{text('register.plan')}</legend>
      <div className="auth-plan__cards">
        {card('pro', 'Pro', [text('register.pro.use'), text('register.pro.trial')])}
        {card('business', 'Business', [
          text('register.business.use'),
          intl.formatMessage({ id: 'register.business.price' }, { price: price('month') }),
        ])}
      </div>
      {value.code === 'business' && (
        <div className="auth-plan__interval">
          <Segmented<BillingInterval>
            aria-label={text('register.interval')}
            disabled={disabled}
            value={value.interval}
            onChange={(interval) => onChange({ ...value, interval })}
            options={[
              { label: text('register.monthly'), value: 'month' },
              { label: text('register.yearly'), value: 'year' },
            ]}
          />
          <strong className="portal-tabular-nums">{price(value.interval)}</strong>
        </div>
      )}
    </fieldset>
  );
};

export default PlanChoice;
