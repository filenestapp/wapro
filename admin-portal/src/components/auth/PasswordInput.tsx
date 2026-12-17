import React, { useState } from 'react';
import { Button, Input } from 'antd';
import type { InputProps } from 'antd';
import { EyeInvisibleOutlined, EyeOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';

// A password field whose show/hide control is a keyboard-operable button with a localized name.
const PasswordInput: React.FC<Omit<InputProps, 'type' | 'suffix'>> = (props) => {
  const intl = useIntl();
  const [visible, setVisible] = useState(false);
  const label = visible
    ? intl.formatMessage({ id: 'auth.password.hide', defaultMessage: 'Hide password' })
    : intl.formatMessage({ id: 'auth.password.show', defaultMessage: 'Show password' });
  return (
    <Input
      {...props}
      type={visible ? 'text' : 'password'}
      suffix={
        <Button
          type="text"
          size="small"
          aria-label={label}
          aria-pressed={visible}
          title={label}
          icon={visible ? <EyeOutlined /> : <EyeInvisibleOutlined />}
          onClick={() => setVisible((value) => !value)}
          style={{ marginInlineEnd: -6 }}
        />
      }
    />
  );
};

export default PasswordInput;
