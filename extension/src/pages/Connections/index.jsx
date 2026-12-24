import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { History, Loader, Pencil, Plus, PlugZap } from 'lucide-react';
import Confirm from '../../components/ui/Confirm';
import ToastContainer from '../../components/ui/ToastContainer';
import { describeInputs } from '../../components/integrations/actionInputs';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import { useToast } from '../../hooks/useToast';
import { useTranslation } from '../../hooks/useTranslation';
import { authService } from '../../services/authService';
import { integrationErrorText, integrationService } from '../../services/integrationService';
import ActionDrawer from './components/ActionDrawer';
import ConnectionDrawer from './components/ConnectionDrawer';
import RunsDrawer from './components/RunsDrawer';
import { hintText, problemText, secondaryButton } from './components/fields';

const iconButton = 'rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-[#5B3BEA] dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-[#B9A8FF]';

/** Connections to other systems and the actions that use them. Everything is kept on the server. */
const Connections = () => {
  const { t } = useTranslation();
  const { toasts, hideToast, success, error } = useToast();
  const { hasOperation } = useExtensionPermissions();
  const canEdit = hasOperation('credentials:update');
  const user = authService.getState()?.userAuth?.user;

  const [connections, setConnections] = useState([]);
  const [actions, setActions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  const [drawer, setDrawer] = useState(null); // { type: 'connection' | 'action' | 'runs', id?, connectionId?, opened }
  const [confirm, setConfirm] = useState({ isOpen: false });
  const unsaved = useRef(false);
  const current = useRef(drawer);
  current.current = drawer;

  const load = useCallback(async () => {
    try {
      const [connectionList, actionList] = await Promise.all([
        integrationService.listConnections(),
        integrationService.listActions({ fresh: true }),
      ]);
      setConnections(connectionList);
      setActions(actionList);
      setProblem('');
    } catch (err) {
      setProblem(integrationErrorText(err, t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const mayEdit = useCallback((item) => canEdit && item.editable, [canEdit]);
  const editable = useMemo(() => connections.filter(mayEdit), [connections, mayEdit]);
  const actionName = useCallback((id) => actions.find((action) => action.id === id)?.name || '', [actions]);
  const closeConfirm = () => setConfirm({ isOpen: false });

  /** Shows another drawer, or none. Asks first when something typed would be lost. */
  const show = (next) => {
    if (!unsaved.current) {
      setDrawer(next);
      return;
    }
    setConfirm({
      isOpen: true,
      title: t('cnDiscardTitle'),
      message: t('cnDiscardBody'),
      confirmText: t('cnDiscard'),
      cancelText: t('cnKeepEditing'),
      onConfirm: () => {
        closeConfirm();
        setDrawer(next);
      },
    });
  };
  const open = (type, rest = {}) => show({ type, ...rest, opened: Date.now() });
  // Esc reaches the drawer below a question, but answers only the question.
  const close = () => (confirm.isOpen ? closeConfirm() : show(null));

  /** After saving. A drawer that was closed or replaced in the meantime stays that way. */
  const finish = (next) => {
    const { opened } = drawer;
    if (current.current?.opened !== opened) return;
    closeConfirm();
    setDrawer(next);
  };
  const connectionSaved = async (saved) => {
    success(t('success'), t('cnSaved'));
    await load();
    // Stays open after it is created, so that it can be tested.
    finish(drawer.id ? null : { type: 'connection', id: saved.id, opened: Date.now() });
  };
  const actionSaved = async () => {
    success(t('success'), t('cnSaved'));
    finish(null);
    await load();
  };
  const reload = async () => {
    await load();
    setDrawer((current) => (current ? { ...current, opened: Date.now() } : current));
  };

  const askDelete = (item, isConnection) => setConfirm({
    isOpen: true,
    title: t('cnDeleteTitle', { name: item.name }),
    message: t(isConnection ? 'cnDeleteConnectionBody' : 'cnDeleteActionBody'),
    onConfirm: async () => {
      closeConfirm();
      try {
        await (isConnection ? integrationService.deleteConnection(item.id) : integrationService.deleteAction(item.id));
        setDrawer(null);
      } catch (err) {
        error(t('error'), integrationErrorText(err, t));
      }
      await load();
    },
  });

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#FAF9FF] dark:bg-gray-900">
        <Loader className="h-6 w-6 animate-spin text-wa-green" aria-label={t('loading')} />
      </div>
    );
  }

  const connection = drawer?.type === 'connection' ? connections.find(({ id }) => id === drawer.id) : null;
  const action = drawer && drawer.type !== 'connection' ? actions.find(({ id }) => id === drawer.id) : null;
  // An item that was deleted elsewhere has nothing left to edit.
  const gone = Boolean(drawer?.id) && !connection && !action;

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#FAF9FF] dark:bg-gray-900">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-6">
          <header className="flex flex-wrap items-center gap-3">
            <div className="mr-auto min-w-0">
              <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('spConnections')}</h1>
              <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{t('cnSubtitle')}</p>
            </div>
            <button type="button" onClick={() => open('runs')} className={`${secondaryButton} h-10 bg-white dark:bg-gray-800`}>
              <History className="h-4 w-4" aria-hidden="true" />
              {t('cnRuns')}
            </button>
            {canEdit && !problem && (
              <button type="button" onClick={() => open('connection')} className="btn-primary inline-flex h-10 items-center gap-2 rounded-xl px-4 py-0 text-sm">
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('cnNewConnection')}
              </button>
            )}
          </header>

          {problem && (
            <section className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
              <p role="alert" className={problemText}>{problem}</p>
              <button type="button" onClick={load} className={`${secondaryButton} mt-3`}>{t('cnRetry')}</button>
            </section>
          )}

          {!problem && connections.length === 0 && (
            <section className="flex flex-col items-center rounded-2xl border border-gray-200 bg-white px-6 py-12 text-center dark:border-gray-700 dark:bg-gray-800">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F3F0FF] dark:bg-[#7C63F7]/20">
                <PlugZap className="h-6 w-6 text-[#5B3BEA] dark:text-[#B9A8FF]" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-base font-semibold text-[#16132B] dark:text-gray-50">{t('cnEmptyTitle')}</h2>
              <p className="mt-1 max-w-md text-sm text-gray-500 dark:text-gray-400">{t(canEdit ? 'cnEmptyBody' : 'cnEmptyMember')}</p>
            </section>
          )}

          {connections.map((item) => (
            <section key={item.id} aria-label={item.name} className="rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
              <div className="flex items-center gap-2 px-5 pb-2 pt-4">
                <div className="min-w-0 flex-1">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-[#16132B] dark:text-gray-50">
                    <span className="truncate">{item.name}</span>
                    <span className="flex-none rounded-full bg-[#F3F0FF] px-2 py-0.5 text-xs font-normal text-[#4A2BC9] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]">{t(`cnScope_${item.scope}`)}</span>
                  </h2>
                  {item.baseUrl && <p className={`mt-0.5 truncate ${hintText}`}>{item.baseUrl}</p>}
                  {item.auth && item.auth.type !== 'none' && !item.hasSecret && <p className="mt-0.5 text-xs text-[#B42318] dark:text-red-400">{t('cnSecretMissing')}</p>}
                </div>
                {mayEdit(item) && (
                  <button type="button" aria-label={t('cnEditNamed', { name: item.name })} onClick={() => open('connection', { id: item.id })} className={iconButton}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              <ul className="divide-y divide-gray-100 px-5 dark:divide-gray-700/70">
                {actions.filter(({ connectionId }) => connectionId === item.id).map((entry) => (
                  <li key={entry.id} className="flex items-center gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-[#16132B] dark:text-gray-100">
                        {entry.name} <span className={hintText}>{t(`cnKind_${entry.kind}`)}</span>
                      </p>
                      <p className={`mt-0.5 ${hintText}`}>{entry.inputs?.length ? t('cnSends', { fields: describeInputs(entry.inputs, t) }) : t('cnSendsNothing')}</p>
                    </div>
                    <button type="button" aria-label={t('cnRunsOf', { name: entry.name })} onClick={() => open('runs', { id: entry.id })} className={iconButton}>
                      <History className="h-4 w-4" aria-hidden="true" />
                    </button>
                    {mayEdit(entry) && (
                      <button type="button" aria-label={t('cnEditNamed', { name: entry.name })} onClick={() => open('action', { id: entry.id })} className={iconButton}>
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <div className="px-5 pb-4 pt-2">
                {mayEdit(item) && (
                  <button type="button" onClick={() => open('action', { connectionId: item.id })} className={secondaryButton}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {t('cnNewAction')}
                  </button>
                )}
              </div>
            </section>
          ))}
        </div>
      </div>

      {drawer?.type === 'connection' && !gone && (
        <ConnectionDrawer
          key={drawer.opened}
          connection={connection}
          isOwner={user?.role === 'owner'}
          onSaved={connectionSaved}
          onChangedElsewhere={reload}
          unsaved={unsaved}
          onDelete={connection ? () => askDelete(connection, true) : null}
          onClose={close}
          t={t}
        />
      )}
      {drawer?.type === 'action' && !gone && (
        <ActionDrawer
          key={drawer.opened}
          action={action}
          connectionId={drawer.connectionId}
          connections={editable}
          onSaved={actionSaved}
          onChangedElsewhere={reload}
          unsaved={unsaved}
          onDelete={action ? () => askDelete(action, false) : null}
          onClose={close}
          t={t}
        />
      )}
      {drawer?.type === 'runs' && !gone && <RunsDrawer key={drawer.opened} action={action} actionName={actionName} userId={user?.id} onClose={close} t={t} />}

      <ToastContainer toasts={toasts} onHideToast={hideToast} />
      <Confirm
        isOpen={confirm.isOpen}
        onClose={closeConfirm}
        onConfirm={confirm.onConfirm}
        title={confirm.title}
        message={confirm.message}
        confirmText={confirm.confirmText || t('lbDelete')}
        cancelText={confirm.cancelText || t('cancel')}
        type="danger"
      />
    </div>
  );
};

export default Connections;
