import React from 'react';
import { App, Button, Dropdown } from 'antd';
import { EllipsisOutlined } from '@ant-design/icons';
import { useT } from '../../i18n/useT';

export interface RowAction {
  key: string;
  label: string;
  onClick: () => unknown;
  danger?: boolean;
  disabled?: boolean;
  /** Ask first. The dialog stays open while the promise of onClick runs. */
  confirm?: { title: string; description?: string };
}

interface RowActionsProps {
  /** Name of the record, read out by screen readers. */
  name: string;
  /** Falsy entries are left out, so a page can write `canEdit && {...}`. */
  actions: (RowAction | false | null | undefined)[];
  /** How many actions stay visible. The others move into the "more" menu. */
  visible?: number;
}

const RowActions: React.FC<RowActionsProps> = ({ name, actions, visible = 1 }) => {
  const t = useT();
  const { modal } = App.useApp();
  const available = actions.filter((action): action is RowAction => Boolean(action));

  const run = (action: RowAction) => {
    if (!action.confirm) {
      action.onClick();
      return;
    }
    modal.confirm({
      title: action.confirm.title,
      content: action.confirm.description,
      okText: action.label,
      okButtonProps: { danger: action.danger },
      cancelText: t('common.cancel'),
      onOk: () => action.onClick(),
    });
  };

  const direct = available.slice(0, visible);
  const more = available.slice(visible);

  return (
    <div className="portal-row-actions">
      {direct.map(action => (
        <Button
          key={action.key}
          type="link"
          size="small"
          danger={action.danger}
          disabled={action.disabled}
          aria-label={`${action.label} ${name}`}
          onClick={() => run(action)}
        >
          {action.label}
        </Button>
      ))}
      {more.length > 0 && (
        <Dropdown
          trigger={['click']}
          placement="bottomRight"
          menu={{
            items: more.map(({ key, label, danger, disabled }) => ({ key, label, danger, disabled })),
            onClick: ({ key }) => {
              const action = more.find(item => item.key === key);
              if (action) run(action);
            },
          }}
        >
          <Button type="text" size="small" icon={<EllipsisOutlined />} aria-label={t('common.moreActions', { name })} />
        </Dropdown>
      )}
    </div>
  );
};

export default RowActions;
