/** Turns connections and actions into forms and back. Requests follow docs/COMMERCIAL_CONTRACT.md §4.4. */
import { INPUT_NAMES } from '../../../components/integrations/actionInputs';

export const AUTH_TYPES = ['none', 'api_key', 'bearer', 'basic', 'oauth2'];
export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

let rowId = 0;
/** One line of a list: a name and its value. */
export const row = (name = '', value = '') => ({ id: ++rowId, name, value });
const toRows = (values) => Object.entries(values || {}).map(([name, value]) => row(name, value));
const fromRows = (rows) => Object.fromEntries(
  rows.filter(({ name }) => name.trim()).map(({ name, value }) => [name.trim(), value.trim()]),
);

/** The name or value of a list that cannot be sent as it is: a value without a name, or a name used twice. */
const rowsProblem = (rows) => {
  const names = rows.map(({ name }) => name.trim());
  if (rows.some(({ value }, index) => value.trim() && !names[index])) return 'cnNeedFieldName';
  const used = names.filter(Boolean);
  return new Set(used).size === used.length ? '' : 'cnFieldTwice';
};

// Connections

export const connectionForm = (connection) => ({
  name: connection?.name || '',
  scope: connection?.scope || 'personal',
  baseUrl: connection?.baseUrl || '',
  authType: connection?.auth?.type || 'api_key',
  keyIn: connection?.auth?.in || 'header',
  keyName: connection?.auth?.name || '',
  username: connection?.auth?.username || '',
  tokenUrl: connection?.auth?.tokenUrl || '',
  clientId: connection?.auth?.clientId || '',
  tokenScope: connection?.auth?.scope || '',
  scheme: connection?.auth?.scheme || 'Bearer',
  params: toRows(connection?.auth?.params),
  secret: '',
});

const authOf = (form) => {
  switch (form.authType) {
    case 'api_key': return { type: 'api_key', in: form.keyIn, name: form.keyName.trim() };
    case 'basic': return { type: 'basic', username: form.username.trim() };
    case 'oauth2': {
      const params = fromRows(form.params);
      return {
        type: 'oauth2',
        tokenUrl: form.tokenUrl.trim(),
        clientId: form.clientId.trim(),
        scheme: form.scheme.trim() || 'Bearer',
        ...(form.tokenScope.trim() ? { scope: form.tokenScope.trim() } : {}),
        ...(Object.keys(params).length ? { params } : {}),
      };
    }
    default: return { type: form.authType };
  }
};

const hostOf = (address) => {
  try {
    return new URL(address.trim()).host;
  } catch {
    return '';
  }
};

/** The same text for the same way to sign in, whatever the order of its fields. */
const authKey = (auth) => JSON.stringify(['type', 'in', 'name', 'username', 'tokenUrl', 'clientId', 'scope', 'scheme']
  .map((field) => auth?.[field] || '').concat(Object.entries(auth?.params || {}).map(([name, value]) => `${name}=${value}`).sort()));

/** Whether the key has to be typed: there is none yet, or the host or the way to sign in changed. */
export const needsSecret = (form, connection) => {
  if (form.authType === 'none') return false;
  if (!connection?.hasSecret) return true;
  return hostOf(form.baseUrl) !== hostOf(connection.baseUrl || '') || authKey(authOf(form)) !== authKey(connection.auth);
};

export const connectionProblem = (form, connection) => {
  if (!form.name.trim()) return 'cnNeedName';
  if (!/^https:\/\//i.test(form.baseUrl.trim()) || !hostOf(form.baseUrl)) return 'cnNeedAddress';
  if (form.authType === 'api_key' && !form.keyName.trim()) return 'cnNeedKeyName';
  if (form.authType === 'basic' && !form.username.trim()) return 'cnNeedUsername';
  if (form.authType === 'oauth2') {
    if (!/^https:\/\//i.test(form.tokenUrl.trim()) || !hostOf(form.tokenUrl)) return 'cnNeedTokenUrl';
    if (!form.clientId.trim()) return 'cnNeedClientId';
    if (form.params.some(({ name, value }) => name.trim() && !value.trim())) return 'cnNeedParamValue';
    const problem = rowsProblem(form.params);
    if (problem) return problem;
  }
  if (needsSecret(form, connection) && !form.secret) return 'cnNeedSecret';
  return '';
};

export const connectionInput = (form, connection) => ({
  name: form.name.trim(),
  ...(connection ? { version: connection.version } : { scope: form.scope }),
  baseUrl: form.baseUrl.trim(),
  auth: authOf(form),
  ...(form.authType !== 'none' && form.secret ? { secret: { value: form.secret } } : {}),
});

// Actions

/** A body that is a plain list of names and texts is edited as a list, any other as JSON. */
const isSimpleBody = (body) => typeof body === 'object' && body !== null && !Array.isArray(body)
  && Object.values(body).every((value) => typeof value === 'string');

export const actionForm = (action, connectionId = '') => {
  const request = action?.request || {};
  const hasBody = request.body !== undefined && request.body !== null;
  return {
    name: action?.name || '',
    connectionId: action?.connectionId || connectionId,
    method: request.method || 'GET',
    kind: action?.kind || 'read',
    path: request.path || '/',
    query: toRows(request.query),
    headers: toRows(request.headers),
    bodyMode: hasBody && !isSimpleBody(request.body) ? 'json' : 'fields',
    bodyFields: isSimpleBody(request.body) ? toRows(request.body) : [],
    bodyJson: hasBody ? JSON.stringify(request.body, null, 2) : '',
    output: toRows(action?.output),
    timeoutSeconds: action?.timeoutSeconds || 30,
  };
};

export const kindOf = ({ method, kind }) => (method === 'GET' ? 'read' : method === 'POST' ? kind : 'write');

const bodyOf = (form) => {
  if (form.method === 'GET') return null;
  if (form.bodyMode === 'json') return form.bodyJson.trim() ? JSON.parse(form.bodyJson) : null;
  const fields = fromRows(form.bodyFields);
  return Object.keys(fields).length ? fields : null;
};

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

const requestOf = (form) => ({
  method: form.method,
  path: form.path.trim(),
  query: fromRows(form.query),
  headers: fromRows(form.headers),
  body: bodyOf(form),
});

/** The placeholders the form uses, known or not, in the order they are listed. */
export const usedInputs = (form) => {
  const texts = [form.path, ...form.query.map(({ value }) => value)];
  if (form.method !== 'GET') {
    texts.push(...(form.bodyMode === 'json' ? [form.bodyJson] : form.bodyFields.map(({ value }) => value)));
  }
  const found = new Set(texts.flatMap((text) => [...text.matchAll(PLACEHOLDER)].map((match) => match[1])));
  return [...INPUT_NAMES.filter((name) => found.has(name)), ...[...found].filter((name) => !INPUT_NAMES.includes(name))];
};

/** What keeps the request from being sent, as a text key. */
export const requestProblem = (form) => {
  if (!form.connectionId) return 'cnNeedConnection';
  if (!form.path.trim().startsWith('/')) return 'cnNeedPath';
  const lists = [form.query, form.headers, form.output, ...(form.method !== 'GET' && form.bodyMode === 'fields' ? [form.bodyFields] : [])];
  const problem = lists.map(rowsProblem).find(Boolean);
  if (problem) return problem;
  if (form.output.some(({ name }) => name.trim() && !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name.trim()))) return 'cnBadOutputName';
  if (form.output.some(({ name, value }) => name.trim() && !value.trim().startsWith('$'))) return 'cnBadOutputPath';
  if (usedInputs(form).some((name) => !INPUT_NAMES.includes(name))) return 'cnUnknownInput';
  try {
    bodyOf(form);
  } catch {
    return 'cnBadJson';
  }
  return '';
};

export const actionProblem = (form) => (form.name.trim() ? requestProblem(form) : 'cnNeedName');

export const actionInput = (form, action) => ({
  connectionId: form.connectionId,
  ...(form.name.trim() ? { name: form.name.trim() } : {}),
  kind: kindOf(form),
  request: requestOf(form),
  output: fromRows(form.output),
  timeoutSeconds: Math.min(270, Math.max(5, Number(form.timeoutSeconds) || 30)),
  ...(action ? { version: action.version } : {}),
});

/** Sample values, typed as texts, in the shape a run takes. */
export const sampleInput = (names, samples) => {
  const input = {};
  names.forEach((name) => {
    const text = samples[name] ?? '';
    const [group, field] = name.split('.');
    let value = text;
    if (name === 'contact.tags') value = text.split(/[,，、]/).map((tag) => tag.trim()).filter(Boolean);
    else if (name === 'contact.isGroup' || name === 'message.fromMe') value = text === 'true';
    else if (name === 'message.at') value = Date.now();
    else if (name === 'chat.messages') value = text ? [{ fromMe: false, at: Date.now(), text }] : [];
    input[group] = { ...input[group], [field]: value };
  });
  return input;
};

/** The single values in an answer with their paths, so that a field can be picked instead of typed. */
export const answerFields = (answer, limit = 40) => {
  const fields = [];
  const visit = (value, path, name) => {
    if (fields.length >= limit) return;
    if (Array.isArray(value)) {
      if (value.length) visit(value[0], `${path}[0]`, name);
    } else if (typeof value === 'object' && value !== null) {
      Object.entries(value).forEach(([key, item]) => {
        // The server cannot address a key that holds a quote or a closing bracket.
        if (!/^[^'\]]+$/.test(key)) return;
        visit(item, /^[^.[\]'"\s]+$/.test(key) ? `${path}.${key}` : `${path}['${key}']`, key);
      });
    } else {
      fields.push({ path, name, value });
    }
  };
  visit(answer, '$', 'value');
  return fields;
};

/** A field name the server takes, not used in the list yet. */
export const outputName = (name, rows) => {
  const base = name.replace(/[^A-Za-z0-9_]/g, '_').replace(/^[^A-Za-z]+/, '').slice(0, 60) || 'value';
  const used = new Set(rows.map((item) => item.name.trim()));
  let result = base;
  for (let count = 2; used.has(result); count += 1) result = `${base}${count}`;
  return result;
};
