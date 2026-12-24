import React from 'react';
import { Button, Tooltip } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { useT } from '../../i18n/useT';

const RefreshButton: React.FC<{ onClick: () => unknown; loading?: boolean }> = ({ onClick, loading }) => {
  const t = useT();
  return (
    <Tooltip title={t('common.refresh')}>
      <Button icon={<ReloadOutlined />} aria-label={t('common.refresh')} loading={loading} onClick={() => onClick()} />
    </Tooltip>
  );
};

export default RefreshButton;
