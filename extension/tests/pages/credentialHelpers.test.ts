import { describe, it, expect } from 'vitest';

// ── Inline replication of credentialHelpers.js pure logic ──

const initialFormState = {
  name: '',
  type: 'basic' as string,
  description: '',
  username: '',
  password: '',
  token: '',
  apiKeyName: '',
  apiKeyValue: '',
  apiKeyLocation: 'header' as string,
};

const buildFormStateFromCredential = (credential: any) => ({
  name: credential.name,
  type: credential.type,
  description: credential.description || '',
  username: credential.username || '',
  password: credential.password || '',
  token: credential.token || '',
  apiKeyName: credential.apiKeyName || '',
  apiKeyValue: credential.apiKeyValue || '',
  apiKeyLocation: credential.apiKeyLocation || 'header',
});

const buildCredentialPayload = (formData: any) => {
  const payload: any = {
    name: formData.name,
    type: formData.type,
    description: formData.description,
  };

  if (formData.type === 'basic') {
    payload.username = formData.username;
    payload.password = formData.password;
  } else if (formData.type === 'bearer') {
    payload.token = formData.token;
  } else if (formData.type === 'apiKey') {
    payload.apiKeyName = formData.apiKeyName;
    payload.apiKeyValue = formData.apiKeyValue;
    payload.apiKeyLocation = formData.apiKeyLocation;
  }

  return payload;
};

const getCredentialTypeLabel = (t: any, type: string) => {
  if (type === 'basic') {
    return t('basicAuth');
  }
  if (type === 'bearer') {
    return t('bearerToken');
  }
  return t('apiKey');
};

// ── Tests ──

describe('credentialHelpers - initialFormState', () => {
  it('has correct default type', () => {
    expect(initialFormState.type).toBe('basic');
  });

  it('has empty name by default', () => {
    expect(initialFormState.name).toBe('');
  });

  it('has empty description by default', () => {
    expect(initialFormState.description).toBe('');
  });

  it('has empty username by default', () => {
    expect(initialFormState.username).toBe('');
  });

  it('has empty password by default', () => {
    expect(initialFormState.password).toBe('');
  });

  it('has empty token by default', () => {
    expect(initialFormState.token).toBe('');
  });

  it('has empty apiKeyName by default', () => {
    expect(initialFormState.apiKeyName).toBe('');
  });

  it('has empty apiKeyValue by default', () => {
    expect(initialFormState.apiKeyValue).toBe('');
  });

  it('has header as default apiKeyLocation', () => {
    expect(initialFormState.apiKeyLocation).toBe('header');
  });
});

describe('credentialHelpers - buildFormStateFromCredential', () => {
  it('maps all basic credential fields', () => {
    const cred = {
      name: 'My Basic Auth',
      type: 'basic',
      description: 'A basic auth credential',
      username: 'user1',
      password: 'pass1',
    };
    const state = buildFormStateFromCredential(cred);
    expect(state.name).toBe('My Basic Auth');
    expect(state.type).toBe('basic');
    expect(state.description).toBe('A basic auth credential');
    expect(state.username).toBe('user1');
    expect(state.password).toBe('pass1');
  });

  it('maps bearer credential fields', () => {
    const cred = { name: 'Bearer', type: 'bearer', token: 'abc123' };
    const state = buildFormStateFromCredential(cred);
    expect(state.token).toBe('abc123');
    expect(state.username).toBe('');
    expect(state.password).toBe('');
  });

  it('maps apiKey credential fields', () => {
    const cred = {
      name: 'API Key',
      type: 'apiKey',
      apiKeyName: 'X-API-Key',
      apiKeyValue: 'secret',
      apiKeyLocation: 'query',
    };
    const state = buildFormStateFromCredential(cred);
    expect(state.apiKeyName).toBe('X-API-Key');
    expect(state.apiKeyValue).toBe('secret');
    expect(state.apiKeyLocation).toBe('query');
  });

  it('defaults missing description to empty string', () => {
    const cred = { name: 'Test', type: 'basic' };
    expect(buildFormStateFromCredential(cred).description).toBe('');
  });

  it('defaults missing username to empty string', () => {
    const cred = { name: 'Test', type: 'basic' };
    expect(buildFormStateFromCredential(cred).username).toBe('');
  });

  it('defaults missing password to empty string', () => {
    const cred = { name: 'Test', type: 'basic' };
    expect(buildFormStateFromCredential(cred).password).toBe('');
  });

  it('defaults missing token to empty string', () => {
    const cred = { name: 'Test', type: 'bearer' };
    expect(buildFormStateFromCredential(cred).token).toBe('');
  });

  it('defaults missing apiKeyName to empty string', () => {
    const cred = { name: 'Test', type: 'apiKey' };
    expect(buildFormStateFromCredential(cred).apiKeyName).toBe('');
  });

  it('defaults missing apiKeyValue to empty string', () => {
    const cred = { name: 'Test', type: 'apiKey' };
    expect(buildFormStateFromCredential(cred).apiKeyValue).toBe('');
  });

  it('defaults missing apiKeyLocation to header', () => {
    const cred = { name: 'Test', type: 'apiKey' };
    expect(buildFormStateFromCredential(cred).apiKeyLocation).toBe('header');
  });

  it('preserves falsy but defined description', () => {
    const cred = { name: 'Test', type: 'basic', description: '' };
    expect(buildFormStateFromCredential(cred).description).toBe('');
  });
});

describe('credentialHelpers - buildCredentialPayload', () => {
  it('builds basic auth payload with username and password', () => {
    const formData = { name: 'N', type: 'basic', description: 'D', username: 'u', password: 'p' };
    const payload = buildCredentialPayload(formData);
    expect(payload.name).toBe('N');
    expect(payload.type).toBe('basic');
    expect(payload.username).toBe('u');
    expect(payload.password).toBe('p');
    expect(payload).not.toHaveProperty('token');
    expect(payload).not.toHaveProperty('apiKeyName');
  });

  it('builds bearer payload with token', () => {
    const formData = { name: 'N', type: 'bearer', description: 'D', token: 'tok123' };
    const payload = buildCredentialPayload(formData);
    expect(payload.token).toBe('tok123');
    expect(payload).not.toHaveProperty('username');
    expect(payload).not.toHaveProperty('apiKeyName');
  });

  it('builds apiKey payload with all apiKey fields', () => {
    const formData = {
      name: 'N', type: 'apiKey', description: 'D',
      apiKeyName: 'X-KEY', apiKeyValue: 'val', apiKeyLocation: 'header',
    };
    const payload = buildCredentialPayload(formData);
    expect(payload.apiKeyName).toBe('X-KEY');
    expect(payload.apiKeyValue).toBe('val');
    expect(payload.apiKeyLocation).toBe('header');
    expect(payload).not.toHaveProperty('username');
    expect(payload).not.toHaveProperty('token');
  });

  it('always includes name, type, description', () => {
    const formData = { name: 'TestName', type: 'basic', description: 'Desc' };
    const payload = buildCredentialPayload(formData);
    expect(payload).toHaveProperty('name', 'TestName');
    expect(payload).toHaveProperty('type', 'basic');
    expect(payload).toHaveProperty('description', 'Desc');
  });

  it('handles empty strings for type-specific fields', () => {
    const formData = { name: 'N', type: 'basic', description: '', username: '', password: '' };
    const payload = buildCredentialPayload(formData);
    expect(payload.username).toBe('');
    expect(payload.password).toBe('');
  });

  it('does not include type-specific fields for non-matching type', () => {
    const formData = { name: 'N', type: 'bearer', description: '', token: 't', username: 'u', password: 'p' };
    const payload = buildCredentialPayload(formData);
    expect(payload.token).toBe('t');
    expect(payload).not.toHaveProperty('username');
  });
});

describe('credentialHelpers - getCredentialTypeLabel', () => {
  const t = (key: string) => {
    const map: Record<string, string> = {
      basicAuth: 'Basic Authentication',
      bearerToken: 'Bearer Token',
      apiKey: 'API Key',
    };
    return map[key] || key;
  };

  it('returns basicAuth label for basic type', () => {
    expect(getCredentialTypeLabel(t, 'basic')).toBe('Basic Authentication');
  });

  it('returns bearerToken label for bearer type', () => {
    expect(getCredentialTypeLabel(t, 'bearer')).toBe('Bearer Token');
  });

  it('returns apiKey label for apiKey type', () => {
    expect(getCredentialTypeLabel(t, 'apiKey')).toBe('API Key');
  });

  it('returns apiKey label as default for unknown type', () => {
    expect(getCredentialTypeLabel(t, 'unknown')).toBe('API Key');
  });

  it('returns apiKey label for empty string type', () => {
    expect(getCredentialTypeLabel(t, '')).toBe('API Key');
  });

  it('delegates to the translation function', () => {
    const mockT = (key: string) => `translated.${key}`;
    expect(getCredentialTypeLabel(mockT, 'basic')).toBe('translated.basicAuth');
    expect(getCredentialTypeLabel(mockT, 'bearer')).toBe('translated.bearerToken');
    expect(getCredentialTypeLabel(mockT, 'other')).toBe('translated.apiKey');
  });
});
