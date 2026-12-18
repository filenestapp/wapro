import type { IntlShape } from 'react-intl';
import type { Rule } from 'antd/es/form';

// A verification code is 6 digits (contract §4.1 item 6).
export const codeRules = (intl: IntlShape): Rule[] => [
  { required: true, message: intl.formatMessage({ id: 'auth.code.required', defaultMessage: 'Please enter the 6-digit code' }) },
  { pattern: /^\d{6}$/, message: intl.formatMessage({ id: 'auth.code.invalid', defaultMessage: 'The code has 6 digits' }) },
];

// New passwords: at least 8 characters, at most 72 bytes (bcrypt limit, contract §4.1 item 7).
export const newPasswordRules = (intl: IntlShape): Rule[] => [
  { required: true, message: intl.formatMessage({ id: 'auth.password.required', defaultMessage: 'Please choose a password' }) },
  {
    validator(_, value: string | undefined) {
      if (!value) return Promise.resolve();
      if ([...value].length < 8) {
        return Promise.reject(new Error(intl.formatMessage({ id: 'auth.password.min', defaultMessage: 'Password must be at least 8 characters' })));
      }
      if (new TextEncoder().encode(value).length > 72) {
        return Promise.reject(new Error(intl.formatMessage({ id: 'auth.error.PASSWORD_TOO_LONG', defaultMessage: 'The password is too long (72 bytes at most).' })));
      }
      return Promise.resolve();
    },
  },
];
