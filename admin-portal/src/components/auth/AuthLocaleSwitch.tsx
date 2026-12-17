import React from 'react';
import { Segmented } from 'antd';
import { useIntl } from 'react-intl';
import { useLocale } from '../../contexts/LocaleContext';

// Language choice on the signed-out pages; the choice is saved and used for verification emails.
const AuthLocaleSwitch: React.FC = () => {
  const intl = useIntl();
  const { locale, setLocale } = useLocale();
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
      <Segmented
        size="small"
        aria-label={intl.formatMessage({ id: 'auth.language', defaultMessage: 'Language' })}
        value={locale.startsWith('zh') ? 'zh' : 'en'}
        onChange={(value) => setLocale(String(value))}
        options={[
          { label: 'English', value: 'en' },
          { label: '简体中文', value: 'zh' },
        ]}
      />
    </div>
  );
};

export default AuthLocaleSwitch;
