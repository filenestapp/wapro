import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { INPUT_NAMES, describeInputs, inputLabel } from '../../../components/integrations/actionInputs';
import { integrationErrorText, integrationService } from '../../../services/integrationService';
import {
  METHODS, actionForm, actionInput, actionProblem, answerFields, kindOf, outputName, requestProblem, row, sampleInput, usedInputs,
} from '../utils/connectionForm';
import { Drawer, DrawerButtons, Field, InsertValue, Rows, Section, Segmented, hintText, problemText, secondaryButton, useUnsaved } from './fields';

const TEXT_INPUTS = INPUT_NAMES.filter((name) => name !== 'chat.messages');
const PATH_INPUTS = TEXT_INPUTS.filter((name) => name !== 'contact.tags');

const shorten = (text) => (text.length > 60 ? `${text.slice(0, 60)}…` : text);

/** Creates or edits an action. `connections` are those this person can edit. */
const ActionDrawer = ({ action, connectionId, connections, onSaved, onChangedElsewhere, unsaved, onDelete, onClose, t }) => {
  const [form, setForm] = useState(() => actionForm(action, connectionId));
  useUnsaved(form, unsaved);
  const [problem, setProblem] = useState('');
  const [changed, setChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [samples, setSamples] = useState({});
  const [test, setTest] = useState(null); // { running } | { problem } | { output, durationMs }
  const [found, setFound] = useState([]);

  const change = (patch) => {
    setProblem('');
    setForm((current) => ({ ...current, ...patch }));
  };
  const inputs = usedInputs(form);
  const hasOutput = form.output.some(({ name }) => name.trim());

  const save = async () => {
    const issue = actionProblem(form);
    if (issue) {
      setProblem(t(issue));
      return;
    }
    setSaving(true);
    try {
      onSaved(await integrationService.saveAction(actionInput(form, action), action?.id));
    } catch (err) {
      setChanged(err?.code === 'INTEGRATION_CHANGED');
      setProblem(integrationErrorText(err, t));
      setSaving(false);
    }
  };

  const runTest = async () => {
    const issue = requestProblem(form);
    if (issue) {
      setTest({ problem: t(issue) });
      return;
    }
    setTest({ running: true });
    try {
      const { version, ...draft } = actionInput(form);
      const { output, durationMs } = await integrationService.testAction(draft, sampleInput(inputs, samples));
      setTest({ output, durationMs });
      if (!hasOutput) setFound(answerFields(output));
    } catch (err) {
      setTest({ problem: integrationErrorText(err, t) });
    }
  };

  const pick = (field) => change({ output: [...form.output, row(outputName(field.name, form.output), field.path)] });
  const open = found.filter(({ path }) => !form.output.some((item) => item.value.trim() === path));

  const footer = (
    <>
      {!hasOutput && (
        <p role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-200">
          {t('cnNoOutputWarning')}
        </p>
      )}
      {problem && <p role="alert" className={problemText}>{problem}</p>}
      {changed && <button type="button" onClick={onChangedElsewhere} className={secondaryButton}>{t('cnReload')}</button>}
      <DrawerButtons saving={saving} isNew={!action} onSave={save} onDelete={onDelete} onClose={onClose} t={t} />
    </>
  );

  return (
    <Drawer title={action ? t('cnEditAction') : t('cnNewAction')} onClose={onClose} footer={footer} t={t}>
      <Section title={t('cnSecAction')}>
        <Field label={t('cnName')} htmlFor="cn-action-name">
          <input id="cn-action-name" maxLength={80} autoFocus={!action} value={form.name} onChange={(event) => change({ name: event.target.value })} placeholder={t('cnActionPlaceholder')} className="input-field" />
        </Field>
        <Field label={t('cnConnection')} htmlFor="cn-action-connection">
          <select id="cn-action-connection" value={form.connectionId} onChange={(event) => change({ connectionId: event.target.value })} className="input-field">
            <option value="">{t('cnChooseConnection')}</option>
            {connections.filter(({ scope }) => !action || scope === action.scope).map((connection) => (
              <option key={connection.id} value={connection.id}>{connection.name}</option>
            ))}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
          <Field label={t('cnMethod')} htmlFor="cn-method">
            <select id="cn-method" value={form.method} onChange={(event) => change({ method: event.target.value })} className="input-field">
              {METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
            </select>
          </Field>
          <Field label={t('cnPath')} htmlFor="cn-path">
            <input id="cn-path" spellCheck={false} maxLength={1000} value={form.path} onChange={(event) => change({ path: event.target.value })} placeholder="/orders" className="input-field" />
          </Field>
        </div>
        <InsertValue names={PATH_INPUTS} label={t('cnInsertInPath')} t={t} onInsert={(text) => change({ path: `${form.path}${text}` })} />
        {form.method === 'POST' ? (
          <Field label={t('cnKind')} hint={t('cnKindHint')}>
            <Segmented label={t('cnKind')} value={form.kind} onChange={(kind) => change({ kind })} options={['read', 'write'].map((value) => ({ value, label: t(`cnKind_${value}`) }))} />
          </Field>
        ) : <p className={hintText}>{t(`cnKindFixed_${kindOf(form)}`)}</p>}
      </Section>

      <Section title={t('cnSecSend')} hint={t('cnSecSendHint')}>
        <h4 className="text-sm font-medium text-[#16132B] dark:text-gray-100">{t('cnQuery')}</h4>
        <Rows label={t('cnQuery')} rows={form.query} onChange={(query) => change({ query })} namePlaceholder={t('cnRowName')} valuePlaceholder={t('cnRowValue')} addLabel={t('cnAddField')} inputs={TEXT_INPUTS} t={t} />
        {form.method !== 'GET' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <h4 className="text-sm font-medium text-[#16132B] dark:text-gray-100">{t('cnBody')}</h4>
              <Segmented label={t('cnBody')} value={form.bodyMode} onChange={(bodyMode) => change({ bodyMode })} options={['fields', 'json'].map((value) => ({ value, label: t(`cnBodyMode_${value}`) }))} />
            </div>
            {form.bodyMode === 'fields' ? (
              <Rows label={t('cnBody')} rows={form.bodyFields} onChange={(bodyFields) => change({ bodyFields })} namePlaceholder={t('cnRowName')} valuePlaceholder={t('cnRowValue')} addLabel={t('cnAddField')} inputs={INPUT_NAMES} t={t} />
            ) : (
              <>
                <textarea aria-label={t('cnBody')} rows={8} spellCheck={false} value={form.bodyJson} onChange={(event) => change({ bodyJson: event.target.value })} placeholder={'{ "phone": "{{contact.phone}}" }'} className="input-field resize-y font-mono text-xs leading-5" />
                <InsertValue label={t('cnInsertInBody')} t={t} onInsert={(text) => change({ bodyJson: `${form.bodyJson}"${text}"` })} />
              </>
            )}
          </>
        )}
        <p role="status" className="rounded-xl bg-[#F3F0FF] px-3 py-2 text-sm text-[#16132B] dark:bg-[#7C63F7]/15 dark:text-gray-100">
          {inputs.length ? t('cnSends', { fields: describeInputs(inputs, t) }) : t('cnSendsNothing')}
        </p>
      </Section>

      <Section title={t('cnTestAction')} hint={kindOf(form) === 'write' ? t('cnTestWrites') : t('cnTestActionHint')}>
        {inputs.map((name) => (
          <Field key={name} label={inputLabel(name, t)} htmlFor={`cn-sample-${name}`}>
            {name === 'contact.isGroup' || name === 'message.fromMe' ? (
              <select id={`cn-sample-${name}`} value={samples[name] || 'false'} onChange={(event) => setSamples({ ...samples, [name]: event.target.value })} className="input-field">
                <option value="false">{t('cnNo')}</option>
                <option value="true">{t('cnYes')}</option>
              </select>
            ) : name === 'message.at' ? (
              <p id={`cn-sample-${name}`} className={hintText}>{t('cnSampleNow')}</p>
            ) : (
              <input id={`cn-sample-${name}`} value={samples[name] || ''} onChange={(event) => setSamples({ ...samples, [name]: event.target.value })} placeholder={t('cnSample')} className="input-field" />
            )}
          </Field>
        ))}
        <button type="button" onClick={runTest} disabled={test?.running} className={secondaryButton}>{test?.running ? t('cnTesting') : t('cnTest')}</button>
        {test?.problem && <p role="alert" className={problemText}>{test.problem}</p>}
        {test && 'output' in test && (
          <div role="status" className="space-y-2">
            <p className="text-sm text-emerald-700 dark:text-emerald-300">{t('cnTestOk', { ms: test.durationMs })}</p>
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-gray-50 p-3 text-xs text-gray-700 dark:bg-gray-900 dark:text-gray-200">
              {typeof test.output === 'string' ? test.output : JSON.stringify(test.output, null, 2)}
            </pre>
          </div>
        )}
      </Section>

      <Section title={t('cnSecOutput')} hint={t('cnSecOutputHint')}>
        <Rows label={t('cnSecOutput')} rows={form.output} onChange={(output) => change({ output })} namePlaceholder={t('cnRowName')} valuePlaceholder="$.items[0].status" addLabel={t('cnAddOutput')} t={t} />
        {open.length > 0 && (
          <div>
            <p className={hintText}>{t('cnPickOutput')}</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {open.map((field) => (
                <li key={field.path}>
                  <button type="button" onClick={() => pick(field)} title={field.path} className="rounded-full border border-gray-200 px-3 py-1 text-xs text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
                    {field.name}: {shorten(String(field.value))}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className={hintText}>{t('cnOutputUse')}</p>
      </Section>

      <section className="rounded-xl border border-gray-200 dark:border-gray-700">
        <button type="button" onClick={() => setAdvanced((value) => !value)} aria-expanded={advanced} className="flex w-full items-center gap-3 px-4 py-3 text-left">
          <span className="min-w-0 flex-1 text-sm font-medium text-[#16132B] dark:text-gray-100">{t('fpAdvanced')}</span>
          <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${advanced ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {advanced && (
          <div className="space-y-4 border-t border-gray-100 px-4 py-4 dark:border-gray-700">
            <Field label={t('cnHeaders')} hint={t('cnHeadersHint')}>
              <Rows label={t('cnHeaders')} rows={form.headers} onChange={(headers) => change({ headers })} namePlaceholder={t('cnRowName')} valuePlaceholder={t('cnRowValue')} addLabel={t('cnAddField')} t={t} />
            </Field>
            <Field label={t('cnTimeout')} htmlFor="cn-timeout">
              <input id="cn-timeout" type="number" min={5} max={270} value={form.timeoutSeconds} onChange={(event) => change({ timeoutSeconds: event.target.value })} className="input-field w-28" />
            </Field>
          </div>
        )}
      </section>
    </Drawer>
  );
};

export default ActionDrawer;
