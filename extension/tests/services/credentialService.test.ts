import { describe, it, expect } from 'vitest'

function validateCredentialRequiredFields(
  data: Partial<{ name: string; type: string }>
): string | null {
  if (!data.name || !data.type) {
    return 'Name and type are required'
  }
  return null
}

function validateCredentialTypeFields(
  data: Partial<{
    type: string
    username: string
    password: string
    token: string
    apiKeyName: string
    apiKeyValue: string
    apiKeyLocation: string
  }>
): string | null {
  if (data.type === 'basic') {
    if (!data.username || !data.password) {
      return 'Username and password are required for Basic Auth'
    }
  } else if (data.type === 'bearer') {
    if (!data.token) {
      return 'Token is required for Bearer Token'
    }
  } else if (data.type === 'apiKey') {
    if (
      !data.apiKeyName ||
      !data.apiKeyValue ||
      !data.apiKeyLocation
    ) {
      return 'API key name, value, and location are required for API Key'
    }
  }
  return null
}

function buildBasicAuth(username: string, password: string) {
  const auth = btoa(`${username}:${password}`)
  return {
    type: 'basic' as const,
    value: `Basic ${auth}`,
    headers: { Authorization: `Basic ${auth}` },
  }
}

function buildBearerAuth(token: string) {
  return {
    type: 'bearer' as const,
    value: `Bearer ${token}`,
    headers: { Authorization: `Bearer ${token}` },
  }
}

function buildApiKeyAuth(
  location: 'header' | 'query',
  name: string,
  value: string
) {
  if (location === 'header') {
    return {
      type: 'apiKey' as const,
      value,
      headers: { [name]: value },
    }
  }
  return {
    type: 'apiKey' as const,
    value,
    query: { [name]: value },
  }
}

function resolveUpdatedFields(
  updates: Record<string, any>,
  existing: Record<string, any>
) {
  return {
    type: updates.type || existing.type,
    username:
      updates.username !== undefined ? updates.username : existing.username,
    password:
      updates.password !== undefined ? updates.password : existing.password,
    token: updates.token !== undefined ? updates.token : existing.token,
    apiKeyName:
      updates.apiKeyName !== undefined
        ? updates.apiKeyName
        : existing.apiKeyName,
    apiKeyValue:
      updates.apiKeyValue !== undefined
        ? updates.apiKeyValue
        : existing.apiKeyValue,
    apiKeyLocation:
      updates.apiKeyLocation !== undefined
        ? updates.apiKeyLocation
        : existing.apiKeyLocation,
  }
}

describe('validateCredentialRequiredFields', () => {
  it('returns error when name is empty', () => {
    expect(validateCredentialRequiredFields({ name: '', type: 'basic' })).toBe(
      'Name and type are required'
    )
  })

  it('returns error when type is empty', () => {
    expect(validateCredentialRequiredFields({ name: 'test', type: '' })).toBe(
      'Name and type are required'
    )
  })

  it('returns error when both name and type are empty', () => {
    expect(
      validateCredentialRequiredFields({ name: '', type: '' })
    ).toBe('Name and type are required')
  })

  it('returns null when both name and type are provided', () => {
    expect(
      validateCredentialRequiredFields({ name: 'test', type: 'basic' })
    ).toBeNull()
  })

  it('returns error when name is undefined', () => {
    expect(
      validateCredentialRequiredFields({ type: 'basic' } as any)
    ).toBe('Name and type are required')
  })

  it('returns error when type is undefined', () => {
    expect(
      validateCredentialRequiredFields({ name: 'test' } as any)
    ).toBe('Name and type are required')
  })
})

describe('validateCredentialTypeFields', () => {
  describe('basic auth', () => {
    it('returns error when username is missing', () => {
      expect(
        validateCredentialTypeFields({
          type: 'basic',
          password: 'pass',
        })
      ).toBe('Username and password are required for Basic Auth')
    })

    it('returns error when password is missing', () => {
      expect(
        validateCredentialTypeFields({
          type: 'basic',
          username: 'user',
        })
      ).toBe('Username and password are required for Basic Auth')
    })

    it('returns error when both are empty strings', () => {
      expect(
        validateCredentialTypeFields({
          type: 'basic',
          username: '',
          password: '',
        })
      ).toBe('Username and password are required for Basic Auth')
    })

    it('returns null when both are provided', () => {
      expect(
        validateCredentialTypeFields({
          type: 'basic',
          username: 'user',
          password: 'pass',
        })
      ).toBeNull()
    })
  })

  describe('bearer token', () => {
    it('returns error when token is missing', () => {
      expect(
        validateCredentialTypeFields({ type: 'bearer' })
      ).toBe('Token is required for Bearer Token')
    })

    it('returns error when token is empty string', () => {
      expect(
        validateCredentialTypeFields({ type: 'bearer', token: '' })
      ).toBe('Token is required for Bearer Token')
    })

    it('returns null when token is provided', () => {
      expect(
        validateCredentialTypeFields({ type: 'bearer', token: 'mytoken' })
      ).toBeNull()
    })
  })

  describe('api key', () => {
    it('returns error when apiKeyName is missing', () => {
      expect(
        validateCredentialTypeFields({
          type: 'apiKey',
          apiKeyValue: 'val',
          apiKeyLocation: 'header',
        })
      ).toBe(
        'API key name, value, and location are required for API Key'
      )
    })

    it('returns error when apiKeyValue is missing', () => {
      expect(
        validateCredentialTypeFields({
          type: 'apiKey',
          apiKeyName: 'name',
          apiKeyLocation: 'header',
        })
      ).toBe(
        'API key name, value, and location are required for API Key'
      )
    })

    it('returns error when apiKeyLocation is missing', () => {
      expect(
        validateCredentialTypeFields({
          type: 'apiKey',
          apiKeyName: 'name',
          apiKeyValue: 'val',
        })
      ).toBe(
        'API key name, value, and location are required for API Key'
      )
    })

    it('returns null when all fields are provided', () => {
      expect(
        validateCredentialTypeFields({
          type: 'apiKey',
          apiKeyName: 'name',
          apiKeyValue: 'val',
          apiKeyLocation: 'header',
        })
      ).toBeNull()
    })
  })

  it('returns null for unknown type', () => {
    expect(
      validateCredentialTypeFields({ type: 'oauth2' })
    ).toBeNull()
  })
})

describe('buildBasicAuth', () => {
  it('builds correct base64 encoded auth', () => {
    const result = buildBasicAuth('user', 'pass')
    const expected = btoa('user:pass')
    expect(result.type).toBe('basic')
    expect(result.value).toBe(`Basic ${expected}`)
    expect(result.headers).toEqual({
      Authorization: `Basic ${expected}`,
    })
  })

  it('builds auth with empty strings', () => {
    const result = buildBasicAuth('', '')
    const expected = btoa(':')
    expect(result.value).toBe(`Basic ${expected}`)
  })

  it('builds auth with special characters', () => {
    const result = buildBasicAuth('user@domain', 'p@ss:w0rd')
    const expected = btoa('user@domain:p@ss:w0rd')
    expect(result.value).toBe(`Basic ${expected}`)
  })
})

describe('buildBearerAuth', () => {
  it('builds correct bearer token', () => {
    const result = buildBearerAuth('mytoken123')
    expect(result.type).toBe('bearer')
    expect(result.value).toBe('Bearer mytoken123')
    expect(result.headers).toEqual({
      Authorization: 'Bearer mytoken123',
    })
  })

  it('builds auth with empty token', () => {
    const result = buildBearerAuth('')
    expect(result.value).toBe('Bearer ')
  })

  it('builds auth with JWT-like token', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.xxx'
    const result = buildBearerAuth(jwt)
    expect(result.value).toBe(`Bearer ${jwt}`)
  })
})

describe('buildApiKeyAuth', () => {
  it('builds header-based api key', () => {
    const result = buildApiKeyAuth('header', 'X-API-Key', 'secret123')
    expect(result.type).toBe('apiKey')
    expect(result.value).toBe('secret123')
    expect(result.headers).toEqual({ 'X-API-Key': 'secret123' })
    expect(result.query).toBeUndefined()
  })

  it('builds query-based api key', () => {
    const result = buildApiKeyAuth('query', 'api_key', 'secret123')
    expect(result.type).toBe('apiKey')
    expect(result.value).toBe('secret123')
    expect(result.query).toEqual({ api_key: 'secret123' })
    expect(result.headers).toBeUndefined()
  })

  it('builds with empty name and value', () => {
    const headerResult = buildApiKeyAuth('header', '', '')
    expect(headerResult.headers).toEqual({ '': '' })

    const queryResult = buildApiKeyAuth('query', '', '')
    expect(queryResult.query).toEqual({ '': '' })
  })
})

describe('resolveUpdatedFields', () => {
  const existing = {
    type: 'basic',
    username: 'olduser',
    password: 'oldpass',
    token: 'oldtoken',
    apiKeyName: 'oldname',
    apiKeyValue: 'oldvalue',
    apiKeyLocation: 'header',
  }

  it('returns existing values when updates are empty', () => {
    const result = resolveUpdatedFields({}, existing)
    expect(result.type).toBe('basic')
    expect(result.username).toBe('olduser')
    expect(result.password).toBe('oldpass')
  })

  it('overrides with update values', () => {
    const result = resolveUpdatedFields(
      { username: 'newuser' },
      existing
    )
    expect(result.username).toBe('newuser')
    expect(result.password).toBe('oldpass')
  })

  it('uses update type over existing type', () => {
    const result = resolveUpdatedFields(
      { type: 'bearer' },
      existing
    )
    expect(result.type).toBe('bearer')
  })

  it('allows setting a field to empty string', () => {
    const result = resolveUpdatedFields(
      { username: '' },
      existing
    )
    expect(result.username).toBe('')
  })

  it('preserves existing when update value is undefined', () => {
    const result = resolveUpdatedFields(
      { username: undefined },
      existing
    )
    expect(result.username).toBe('olduser')
  })
})
