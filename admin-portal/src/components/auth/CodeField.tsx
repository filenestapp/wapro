import React from 'react';
import { Form, Input, Space } from 'antd';
import { useIntl } from 'react-intl';
import type { EmailCodePurpose } from '../../services/api';
import SendCodeButton from './SendCodeButton';
import { codeRules } from './codeRules';

interface CodeFieldProps {
  purpose: EmailCodePurpose;
  locale: string;
  email: string | undefined;
  validateEmail: () => Promise<string | undefined>;
  onError: (message: string | null) => void;
  /** Shown under the field. */
  hint?: React.ReactNode;
}

type CodeInputProps = Omit<CodeFieldProps, 'onError' | 'hint'> & {
  onSendError: (message: string | null) => void;
  // Injected by Form.Item: value, onChange, id and the aria-* attributes for its help text.
  value?: string;
  onChange?: (value: string) => void;
  id?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'size'>;

// Strips spaces before the 6-digit limit applies, so a pasted "123 456" keeps all digits.
const normalizeCode = (value: string) => value.replace(/\s+/g, '').slice(0, 6);

const CodeInput: React.FC<CodeInputProps> = ({ purpose, locale, email, validateEmail, onSendError, value, onChange, ...inputProps }) => (
  <Space.Compact style={{ width: '100%' }}>
    <Input
      {...inputProps}
      value={value}
      onChange={(event) => onChange?.(normalizeCode(event.target.value))}
      size="large"
      inputMode="numeric"
      autoComplete="one-time-code"
      placeholder="123456"
    />
    <SendCodeButton purpose={purpose} locale={locale} email={email} validateEmail={validateEmail} onError={onSendError} />
  </Space.Compact>
);

// The 6-digit code input with its "Send code" button. The Form.Item owns the field, so the label,
// the input and the error text are linked (htmlFor, id, aria-describedby). The input's id is
// "<form name>_code".
const CodeField: React.FC<CodeFieldProps> = ({ onError, hint, ...props }) => {
  const intl = useIntl();
  return (
    <Form.Item name="code" label={intl.formatMessage({ id: 'auth.code.label', defaultMessage: 'Verification code' })} rules={codeRules(intl)} extra={hint}>
      <CodeInput {...props} onSendError={onError} />
    </Form.Item>
  );
};

// Contract codes that are about the code the user typed; shown on the code field itself.
export const CODE_FIELD_ERRORS = new Set(['INVALID_CODE', 'CODE_EXPIRED', 'TOO_MANY_ATTEMPTS']);

export default CodeField;
