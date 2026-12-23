import type { DbTodo, TodoExecutionConfig } from '../types/whatsapp';

// A to-do with automatic execution reaches every device of the account, but only the device that planned it runs it.
const KEY = 'waProDeviceId';
/** The to-do was planned elsewhere, by a client that did not name its device. */
const OTHER = 'other';

export function deviceId(): string {
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY, id);
  }
  return id;
}

/** To-dos without a device were planned here, before devices were named. */
export function runsHere(todo: Pick<DbTodo, 'executionConfig'>): boolean {
  const owner = todo.executionConfig?.deviceId;
  return !owner || owner === deviceId();
}

const settings = (config?: TodoExecutionConfig | null) =>
  JSON.stringify([config?.type, config?.templateId || '', config?.customMessage || '', config?.workflowId || '']);

/** Saving a plan here makes this device run it. An edit that leaves another device's plan as it is does not. */
export function plannedHere(config: TodoExecutionConfig, existing?: DbTodo): TodoExecutionConfig {
  const keep = existing?.autoExecute && !runsHere(existing) && settings(config) === settings(existing.executionConfig);
  return { ...config, deviceId: keep ? existing.executionConfig!.deviceId : deviceId() };
}

/** The plan of a to-do from the cloud, with the device that runs it. */
export function plannedInCloud(config: TodoExecutionConfig | null | undefined, existing?: DbTodo): TodoExecutionConfig | undefined {
  if (!config) return undefined;
  if (config.deviceId && config.deviceId !== OTHER) return config;
  const here = existing?.autoExecute && runsHere(existing);
  return { ...config, deviceId: here ? deviceId() : existing?.executionConfig?.deviceId ?? OTHER };
}
