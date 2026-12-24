import React, { useState } from 'react';
import { integrationErrorText, integrationService } from '../../../services/integrationService';
import { AUTH_TYPES, connectionForm, connectionInput, connectionProblem, needsSecret } from '../utils/connectionForm';
import { Drawer, DrawerButtons, Field, Section, Segmented, hintText, problemText, secondaryButton, useUnsaved } from './fields';

/** Creates or edits a connection. A typed key lives only in this form and leaves it only on Save. */
const ConnectionDrawer = ({ connection, isOwner, onSaved, onChangedElsewhere, unsaved, onDelete, onClose, t }) => {
  const [form, setForm] = useState(() => connectionForm(connection));
  useUnsaved(form, unsaved);
  const [problem, setProblem] = useState('');
  const [changed, setChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testPath, setTestPath] = useState('/');
  const [test, setTest] = useState(null); // { running } | { ok, text }

  const change = (patch) => {
    setProblem('');
    setForm((current) => ({ ...current, ...patch }));
  };
  const secretNeeded = needsSecret(form, connection);

  const save = async () => {
    const issue = connectionProblem(form, connection);
    if (issue) {
      setProblem(t(issue));
      return;
    }
    setSaving(true);
    try {
      onSaved(await integrationService.saveConnection(connectionInput(form, connection), connection?.id));
    } catch (err) {
      setChanged(err?.code === 'INTEGRATION_CHANGED');
      setProblem(integrationErrorText(err, t));
      setSaving(false);
    }
  };

  const runTest = async () => {
    setTest({ running: true });
    try {
      const { durationMs } = await integrationService.testAction({
        connectionId: connection.id,
        kind: 'read',
        request: { method: 'GET', path: testPath.trim() || '/' },
        output: {},
      }, {});
      setTest({ ok: true, text: t('cnTestOk', { ms: durationMs }) });
    } catch (err) {
      setTest({ ok: false, text: integrationErrorText(err, t) });
    }
  };

  const footer = (
    <>
      {problem && <p role="alert" className={problemText}>{problem}</p>}
      {changed && <button type="button" onClick={onChangedElsewhere} className={secondaryButton}>{t('cnReload')}</button>}
      {form.authType !== 'none' && <p className={hintText}>{t('cnKeyNote')}</p>}
      <DrawerButtons saving={saving} isNew={!connection} onSave={save} onDelete={onDelete} onClose={onClose} t={t} />
    </>
  );

  return (
    <Drawer title={connection ? t('cnEditConnection') : t('cnNewConnection')} onClose={onClose} footer={footer} t={t}>
      <Section title={t('cnSecSystem')}>
        <Field label={t('cnName')} htmlFor="cn-name">
          <input id="cn-name" maxLength={80} autoFocus={!connection} value={form.name} onChange={(event) => change({ name: event.target.value })} placeholder={t('cnNamePlaceholder')} className="input-field" />
        </Field>
        <Field label={t('cnAddress')} hint={t('cnAddressHint')} htmlFor="cn-address">
          <input id="cn-address" type="text" inputMode="url" spellCheck={false} maxLength={500} value={form.baseUrl} onChange={(event) => change({ baseUrl: event.target.value })} placeholder="https://api.example.com/v1" className="input-field" />
        </Field>
        {!connection && isOwner && (
          <Field label={t('cnWho')} hint={t(`cnWhoHint_${form.scope}`)}>
            <Segmented label={t('cnWho')} value={form.scope} onChange={(scope) => change({ scope })} options={['personal', 'team'].map((value) => ({ value, label: t(`cnScope_${value}`) }))} />
          </Field>
        )}
      </Section>

      <Section title={t('cnSecSignIn')} hint={t('cnSecSignInHint')}>
        <Segmented label={t('cnSecSignIn')} value={form.authType} onChange={(authType) => change({ authType, secret: '' })} options={AUTH_TYPES.map((value) => ({ value, label: t(`cnAuth_${value}`) }))} />
        {form.authType === 'api_key' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('cnKeyName')} htmlFor="cn-key-name">
              <input id="cn-key-name" maxLength={100} spellCheck={false} value={form.keyName} onChange={(event) => change({ keyName: event.target.value })} placeholder="X-Api-Key" className="input-field" />
            </Field>
            <Field label={t('cnKeyIn')} htmlFor="cn-key-in">
              <select id="cn-key-in" value={form.keyIn} onChange={(event) => change({ keyIn: event.target.value })} className="input-field">
                <option value="header">{t('cnKeyIn_header')}</option>
                <option value="query">{t('cnKeyIn_query')}</option>
              </select>
            </Field>
          </div>
        )}
        {form.authType === 'basic' && (
          <Field label={t('cnUsername')} htmlFor="cn-username">
            <input id="cn-username" autoComplete="off" spellCheck={false} value={form.username} onChange={(event) => change({ username: event.target.value })} className="input-field" />
          </Field>
        )}
        {form.authType !== 'none' && (
          <Field label={t(`cnSecret_${form.authType}`)} hint={!secretNeeded ? t('cnSecretKept') : connection ? t('cnSecretAgain') : ''} htmlFor="cn-secret">
            <input id="cn-secret" type="password" autoComplete="new-password" value={form.secret} onChange={(event) => change({ secret: event.target.value })} placeholder={secretNeeded ? '' : '••••••••'} className="input-field" />
          </Field>
        )}
      </Section>

      {connection && (
        <Section title={t('cnTestConnection')} hint={t('cnTestConnectionHint')}>
          <div className="flex gap-2">
            <input aria-label={t('cnTestPath')} spellCheck={false} value={testPath} onChange={(event) => setTestPath(event.target.value)} className="input-field min-w-0 flex-1" />
            <button type="button" onClick={runTest} disabled={test?.running} className={`${secondaryButton} h-10`}>
              {test?.running ? t('cnTesting') : t('cnTest')}
            </button>
          </div>
          {test?.text && <p role="status" className={test.ok ? 'text-sm text-emerald-700 dark:text-emerald-300' : problemText}>{test.text}</p>}
        </Section>
      )}
    </Drawer>
  );
};

export default ConnectionDrawer;
