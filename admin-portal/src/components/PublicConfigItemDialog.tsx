import React, { useEffect, useState } from 'react';
import { Alert, DatePicker, Form, Input, Modal, Radio, Select, Switch } from 'antd';
import dayjs from 'dayjs';
import { useT } from '../i18n/useT';
import {
  answersWithFlow, hasOtherAudience, isScheduled, isSpecialContent, itemId, toFields,
  type ConfigItem, type FlowType, type ItemFields, type ItemKind,
} from '../pages/publicConfigItems';
import { TeamActionsNotice, type TeamActionList } from './TeamActions';

interface PublicConfigItemDialogProps {
  kind: ItemKind;
  /** Undefined adds a new entry. */
  item?: ConfigItem;
  open: boolean;
  tenantId: number;
  /** The shared templates that a flow can send. */
  templates: ConfigItem[];
  teamActions: TeamActionList;
  saving: boolean;
  onCancel: () => void;
  onSave: (fields: ItemFields) => void;
}

const newFields = (kind: ItemKind, tenantId: number): ItemFields => ({
  ...toFields(kind, {}),
  ...(kind === 'flows' ? { flowType: (tenantId === 0 ? 'message' : 'action') as FlowType } : {}),
});

const PublicConfigItemDialog: React.FC<PublicConfigItemDialogProps> = ({
  kind, item, open, tenantId, templates, teamActions, saving, onCancel, onSave,
}) => {
  const t = useT();
  const [form] = Form.useForm<ItemFields>();
  const [initial, setInitial] = useState<ItemFields>({});
  const flowType = Form.useWatch('flowType', form);
  const templateId = Form.useWatch('templateId', form);
  const tags = Form.useWatch('tags', form);

  useEffect(() => {
    if (!open) return;
    const fields = item ? toFields(kind, item) : newFields(kind, tenantId);
    setInitial(fields);
    form.resetFields();
    form.setFieldsValue(fields);
  }, [form, item, kind, open, tenantId]);

  const required = { required: true, whitespace: true, message: t('common.required') };
  // Pictures, lists and answers that run a flow are kept as they are.
  const fixedContent = item !== undefined && (isSpecialContent(initial.content) || (kind === 'knowledgeBase' && answersWithFlow(item)));

  const contentField = (labelId: string, helpId?: string) => (fixedContent
    ? <Alert type="info" showIcon className="portal-form-note" message={t('publicConfig.fixedContent')} />
    : (
      <Form.Item name="content" label={t(labelId)} extra={helpId && t(helpId)} rules={[required]}>
        <Input.TextArea rows={5} />
      </Form.Item>
    ));

  const actionOptions = (onlyRead: boolean, saved?: string | null) => {
    const options = teamActions.actions
      .filter(action => !onlyRead || action.kind === 'read' || action.id === saved)
      .map(action => ({ value: action.id, label: action.connectionName ? `${action.name} · ${action.connectionName}` : action.name }));
    return !saved || teamActions.loading || options.some(option => option.value === saved)
      ? options
      : [...options, { value: saved, label: t('publicConfig.actionMissing') }];
  };

  const actionSelect = (allowClear = false, onlyRead = false, saved?: string | null) => (
    <Select
      showSearch
      optionFilterProp="label"
      allowClear={allowClear}
      loading={teamActions.loading}
      placeholder={t(allowClear ? 'publicConfig.noAction' : 'publicConfig.chooseAction')}
      options={actionOptions(onlyRead, saved)}
    />
  );

  const flowFields = () => (
    <>
      <Form.Item name="description" label={t('common.description')}>
        <Input placeholder={t('publicConfig.flow.description')} />
      </Form.Item>
      {flowType === 'chart' ? (
        <>
          <Form.Item name="flowType" hidden><Input /></Form.Item>
          <Alert type="info" showIcon className="portal-form-note" message={t('publicConfig.flow.chartNote')} />
        </>
      ) : (
        <Form.Item name="flowType" label={t('publicConfig.flow.does')}>
          <Radio.Group
            options={[
              { value: 'action', label: t('publicConfig.flow.action'), disabled: tenantId === 0 },
              { value: 'message', label: t('publicConfig.flow.message') },
            ]}
          />
        </Form.Item>
      )}
      {flowType === 'action' && (
        <>
          <div className="portal-form-note"><TeamActionsNotice tenantId={tenantId} list={teamActions} /></div>
          <Form.Item name="actionId" label={t('teamActions.name')} extra={t('publicConfig.action.help')} rules={[required]}>
            {actionSelect(false, false, initial.actionId)}
          </Form.Item>
        </>
      )}
      {flowType === 'message' && (
        <>
          <Form.Item name="templateId" label={t('publicConfig.flow.source')}>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={t('publicConfig.flow.ownText')}
              options={[
                ...templates.filter(template => itemId('messageTemplates', template)).map(template => ({
                  value: itemId('messageTemplates', template),
                  label: toFields('messageTemplates', template).name || itemId('messageTemplates', template),
                })),
                ...(initial.templateId && !templates.some(template => itemId('messageTemplates', template) === initial.templateId)
                  ? [{ value: initial.templateId, label: t('publicConfig.templateMissing') }]
                  : []),
              ]}
            />
          </Form.Item>
          {!templateId && contentField('common.content')}
          <Form.Item name="tags" label={t('publicConfig.flow.audience')} extra={t('publicConfig.flow.audience.help')}>
            <Select mode="tags" tokenSeparators={[',', '，']} open={false} suffixIcon={null} placeholder={t('publicConfig.tags.placeholder')} />
          </Form.Item>
          {item && hasOtherAudience(item)
            ? <Alert type="info" showIcon className="portal-form-note" message={t('publicConfig.flow.moreConditions')} />
            : !tags?.length && <Alert type="warning" showIcon className="portal-form-note" message={t('publicConfig.flow.everyone')} />}
        </>
      )}
      {item && isScheduled(item) && <Alert type="info" showIcon className="portal-form-note" message={t('publicConfig.flow.scheduled')} />}
      <Form.Item name="inChat" label={t('publicConfig.flow.inChat')} extra={t('publicConfig.flow.inChat.help')} valuePropName="checked">
        <Switch />
      </Form.Item>
    </>
  );

  const fields: Record<ItemKind, () => React.ReactNode> = {
    messageTemplates: () => (
      <>
        {contentField('common.content', 'publicConfig.content.help')}
        <Form.Item name="enabled" label={t('common.active')} extra={t('publicConfig.template.enabled.help')} valuePropName="checked"><Switch /></Form.Item>
      </>
    ),
    knowledgeBase: () => (
      <>
        {contentField('knowledge.answer')}
        <Form.Item name="tags" label={t('nav.user-customTags')}>
          <Select mode="tags" tokenSeparators={[',', '，']} open={false} suffixIcon={null} placeholder={t('publicConfig.tags.placeholder')} />
        </Form.Item>
      </>
    ),
    tasks: () => (
      <>
        <Form.Item
          name="dueDate"
          label={t('todos.dueDate')}
          getValueProps={(value?: string | null) => {
            const date = value ? dayjs(value) : null;
            return { value: date?.isValid() ? date : null };
          }}
          normalize={(value?: dayjs.Dayjs | null) => (value ? value.toISOString() : null)}
        >
          <DatePicker showTime={{ format: 'HH:mm' }} format="YYYY-MM-DD HH:mm" className="portal-full-width" />
        </Form.Item>
        <Form.Item name="completed" label={t('todos.done')} valuePropName="checked"><Switch /></Form.Item>
      </>
    ),
    flows: flowFields,
    plugins: () => (
      <>
        <div className="portal-form-note"><TeamActionsNotice tenantId={tenantId} list={teamActions} /></div>
        <Form.Item name="actionId" label={t('publicConfig.plugin.action')} extra={t('publicConfig.plugin.action.help')} rules={[required]}>
          {actionSelect(false, true, initial.actionId)}
        </Form.Item>
        <Form.Item name="syncActionId" label={t('publicConfig.plugin.sync')} extra={t('publicConfig.plugin.sync.help')}>
          {actionSelect(true, false, initial.syncActionId)}
        </Form.Item>
        <div className="portal-form-pair">
          <Form.Item name="scope" label={t('publicConfig.plugin.scope')}>
            <Select options={['individual', 'group', 'all'].map(value => ({ value, label: t(`publicConfig.plugin.scope.${value}`) }))} />
          </Form.Item>
          <Form.Item name="position" label={t('publicConfig.plugin.position')}>
            <Select options={['below-name', 'right-of-name'].map(value => ({ value, label: t(`publicConfig.plugin.position.${value}`) }))} />
          </Form.Item>
        </div>
        <Form.Item name="enabled" label={t('common.active')} valuePropName="checked"><Switch /></Form.Item>
      </>
    ),
  };

  return (
    <Modal
      title={t(item ? `publicConfig.${kind}.edit` : `publicConfig.${kind}.add`)}
      open={open}
      onCancel={onCancel}
      onOk={() => form.submit()}
      okText={t('common.save')}
      cancelText={t('common.cancel')}
      confirmLoading={saving}
      cancelButtonProps={{ disabled: saving }}
      closable={!saving}
      maskClosable={false}
      keyboard={!saving}
      forceRender
    >
      <Form form={form} layout="vertical" disabled={saving} onFinish={(values) => onSave({ ...initial, ...values })}>
        <Form.Item
          name="name"
          label={t(kind === 'knowledgeBase' ? 'knowledge.question' : kind === 'tasks' ? 'todos.todo' : 'common.name')}
          rules={[required]}
        >
          <Input />
        </Form.Item>
        {fields[kind]()}
      </Form>
    </Modal>
  );
};

export default PublicConfigItemDialog;
