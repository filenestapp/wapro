import { describe, it, expect, vi } from 'vitest'

// ============================================================
// ApiProxyService - Pure Logic Tests
// Tests replicate inline the pure logic extracted from
// content/services/ApiProxyService.ts
// ============================================================

describe('ApiProxyService - Config Defaults', () => {
  // Replicates: this.config = { timeout: 300000, ...config }
  const buildConfig = (overrides?: { timeout?: number }) => ({
    timeout: 300000,
    ...overrides,
  })

  it('should use default timeout of 300000ms (300 seconds)', () => {
    const config = buildConfig()
    expect(config.timeout).toBe(300000)
  })

  it('should override timeout when provided', () => {
    const config = buildConfig({ timeout: 60000 })
    expect(config.timeout).toBe(60000)
  })

  it('should not mutate default when override is applied', () => {
    const config1 = buildConfig({ timeout: 5000 })
    const config2 = buildConfig()
    expect(config2.timeout).toBe(300000)
  })
})

describe('ApiProxyService - Request ID Generation', () => {
  // Replicates: `api_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`
  const generateRequestId = (nowMs: number, randomStr: string): string => {
    return `api_${nowMs}_${randomStr.substring(2, 11)}`
  }

  it('should start with "api_" prefix', () => {
    const id = generateRequestId(1000, '0.abc123xyz')
    expect(id.startsWith('api_')).toBe(true)
  })

  it('should include the timestamp', () => {
    const id = generateRequestId(1234567890, '0.abc123xyz')
    expect(id).toContain('1234567890')
  })

  it('should extract substring from random part starting at index 2', () => {
    const randomStr = '0.abcdefghijklm'
    const id = generateRequestId(1000, randomStr)
    // substring(2, 11) of '0.abcdefghijklm' = 'abcdefghi'
    expect(id).toBe('api_1000_abcdefghi')
  })

  it('should generate unique IDs for different timestamps', () => {
    const id1 = generateRequestId(1000, '0.abc')
    const id2 = generateRequestId(2000, '0.abc')
    expect(id1).not.toBe(id2)
  })

  it('should generate unique IDs for same timestamp but different random', () => {
    const id1 = generateRequestId(1000, '0.abcdefghij')
    const id2 = generateRequestId(1000, '0.xxxxxxxxxx')
    expect(id1).not.toBe(id2)
  })
})

describe('ApiProxyService - URL Construction for GET', () => {
  // Replicates: url += `?${searchParams.toString()}`
  const buildGetUrl = (endpoint: string, params?: Record<string, any>): string => {
    let url = endpoint
    if (params) {
      const searchParams = new URLSearchParams()
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          searchParams.append(key, String(value))
        }
      })
      url += `?${searchParams.toString()}`
    }
    return url
  }

  it('should return endpoint as-is when no params', () => {
    expect(buildGetUrl('/api/users')).toBe('/api/users')
  })

  it('should append single param', () => {
    const url = buildGetUrl('/api/users', { page: 1 })
    expect(url).toContain('page=1')
    expect(url.startsWith('/api/users?')).toBe(true)
  })

  it('should append multiple params', () => {
    const url = buildGetUrl('/api/users', { page: 1, limit: 10 })
    expect(url).toContain('page=1')
    expect(url).toContain('limit=10')
  })

  it('should filter out undefined values', () => {
    const url = buildGetUrl('/api/users', { page: 1, filter: undefined })
    expect(url).not.toContain('filter')
    expect(url).toContain('page=1')
  })

  it('should filter out null values', () => {
    const url = buildGetUrl('/api/users', { page: 1, sort: null })
    expect(url).not.toContain('sort')
    expect(url).toContain('page=1')
  })

  it('should convert numbers to strings', () => {
    const url = buildGetUrl('/api', { count: 42 })
    expect(url).toContain('count=42')
  })

  it('should convert boolean to string', () => {
    const url = buildGetUrl('/api', { active: true })
    expect(url).toContain('active=true')
  })

  it('should handle empty params object', () => {
    const url = buildGetUrl('/api/users', {})
    expect(url).toBe('/api/users?')
  })
})

describe('ApiProxyService - getMimeType', () => {
  // Replicates the switch statement in getMimeType()
  const getMimeType = (type: string): string => {
    switch (type) {
      case 'image':
        return 'image/jpeg'
      case 'video':
        return 'video/mp4'
      case 'audio':
        return 'audio/mpeg'
      case 'document':
        return 'application/pdf'
      case 'ptt':
        return 'audio/ogg'
      case 'sticker':
        return 'image/webp'
      default:
        return 'application/octet-stream'
    }
  }

  it('should return image/jpeg for "image"', () => {
    expect(getMimeType('image')).toBe('image/jpeg')
  })

  it('should return video/mp4 for "video"', () => {
    expect(getMimeType('video')).toBe('video/mp4')
  })

  it('should return audio/mpeg for "audio"', () => {
    expect(getMimeType('audio')).toBe('audio/mpeg')
  })

  it('should return application/pdf for "document"', () => {
    expect(getMimeType('document')).toBe('application/pdf')
  })

  it('should return audio/ogg for "ptt"', () => {
    expect(getMimeType('ptt')).toBe('audio/ogg')
  })

  it('should return image/webp for "sticker"', () => {
    expect(getMimeType('sticker')).toBe('image/webp')
  })

  it('should return application/octet-stream for unknown type', () => {
    expect(getMimeType('unknown')).toBe('application/octet-stream')
  })

  it('should return application/octet-stream for empty string', () => {
    expect(getMimeType('')).toBe('application/octet-stream')
  })
})

describe('ApiProxyService - Iframe Readiness Check', () => {
  // Replicates: !!(this.iframe && this.iframe.contentWindow)
  const isIframeReady = (
    iframe: { contentWindow: any } | null
  ): boolean => {
    return !!(iframe && iframe.contentWindow)
  }

  it('should return false when iframe is null', () => {
    expect(isIframeReady(null)).toBe(false)
  })

  it('should return false when iframe exists but contentWindow is null', () => {
    expect(isIframeReady({ contentWindow: null })).toBe(false)
  })

  it('should return true when iframe and contentWindow both exist', () => {
    expect(isIframeReady({ contentWindow: {} as any })).toBe(true)
  })
})

describe('ApiProxyService - Response Code Check', () => {
  // Replicates: if (apiResponse.code === 0) return apiResponse; else throw error
  const isSuccessResponse = (code: number): boolean => {
    return code === 0
  }

  it('should return true for code 0', () => {
    expect(isSuccessResponse(0)).toBe(true)
  })

  it('should return false for code 1', () => {
    expect(isSuccessResponse(1)).toBe(false)
  })

  it('should return false for code 404', () => {
    expect(isSuccessResponse(404)).toBe(false)
  })

  it('should return false for code 500', () => {
    expect(isSuccessResponse(500)).toBe(false)
  })

  it('should return false for negative code', () => {
    expect(isSuccessResponse(-1)).toBe(false)
  })
})

describe('ApiProxyService - Error Message Format', () => {
  // Replicates: throw new Error(apiResponse.code + ' : ' + apiResponse.message)
  const formatErrorMessage = (code: number, message?: string): string => {
    return code + ' : ' + message
  }

  it('should format error with code and message', () => {
    expect(formatErrorMessage(404, 'Not Found')).toBe('404 : Not Found')
  })

  it('should format error with code and undefined message', () => {
    expect(formatErrorMessage(500, undefined)).toBe('500 : undefined')
  })

  it('should format error with code 0 and message', () => {
    expect(formatErrorMessage(0, 'OK')).toBe('0 : OK')
  })
})

describe('ApiProxyService - Default Response Type', () => {
  // Replicates: if (!message.response) { message.response = 'API_RESPONSE' }
  const ensureResponseType = (message: { response?: string }): string => {
    if (!message.response) {
      return 'API_RESPONSE'
    }
    return message.response
  }

  it('should default to API_RESPONSE when response is undefined', () => {
    expect(ensureResponseType({})).toBe('API_RESPONSE')
  })

  it('should keep existing response type when set', () => {
    expect(ensureResponseType({ response: 'CUSTOM_RESPONSE' })).toBe('CUSTOM_RESPONSE')
  })

  it('should default to API_RESPONSE when response is empty string', () => {
    expect(ensureResponseType({ response: '' })).toBe('API_RESPONSE')
  })
})

describe('ApiProxyService - S3 URL Construction', () => {
  // Replicates: const folder = 'whatsapp-media'; const fileUrl = `${S3_URL}/${folder}/${filename}`
  const buildS3Url = (s3Url: string, folder: string, filename: string): string => {
    return `${s3Url}/${folder}/${filename}`
  }

  it('should construct correct S3 URL with default values', () => {
    const url = buildS3Url('https://media.example.com', 'whatsapp-media', 'abc123')
    expect(url).toBe('https://media.example.com/whatsapp-media/abc123')
  })

  it('should handle custom S3 URL', () => {
    const url = buildS3Url('https://custom-s3.example.com', 'whatsapp-media', 'file.hash')
    expect(url).toBe('https://custom-s3.example.com/whatsapp-media/file.hash')
  })
})

describe('ApiProxyService - Filename from Metadata', () => {
  // Replicates: const originalName = metadata.filehash || `${type}_${messageId}`
  const buildOriginalName = (filehash: string | undefined, type: string, messageId: string): string => {
    return filehash || `${type}_${messageId}`
  }

  it('should use filehash when available', () => {
    expect(buildOriginalName('hash123', 'image', 'msg1')).toBe('hash123')
  })

  it('should fallback to type_messageId when filehash is empty', () => {
    expect(buildOriginalName('', 'image', 'msg1')).toBe('image_msg1')
  })

  it('should fallback to type_messageId when filehash is undefined', () => {
    expect(buildOriginalName(undefined, 'video', 'msg2')).toBe('video_msg2')
  })
})

describe('ApiProxyService - Base64 Decoding for Blob', () => {
  // Replicates: const base64Data = mediaData.split(',')[1] || mediaData
  const extractBase64Data = (mediaData: string): string => {
    return mediaData.split(',')[1] || mediaData
  }

  it('should extract data after comma from data URI', () => {
    expect(extractBase64Data('data:image/png;base64,abc123')).toBe('abc123')
  })

  it('should return full string when no comma present', () => {
    expect(extractBase64Data('abc123')).toBe('abc123')
  })

  it('should handle data URI with single comma', () => {
    expect(extractBase64Data(',onlydata')).toBe('onlydata')
  })
})

describe('ApiProxyService - Config Update Merge', () => {
  // Replicates: this.config = { ...this.config, ...newConfig }
  const mergeConfig = (
    current: { timeout: number },
    updates: Partial<{ timeout: number }>
  ) => ({ ...current, ...updates })

  it('should merge partial config updates', () => {
    const result = mergeConfig({ timeout: 300000 }, { timeout: 60000 })
    expect(result.timeout).toBe(60000)
  })

  it('should keep existing values with empty update', () => {
    const result = mergeConfig({ timeout: 300000 }, {})
    expect(result.timeout).toBe(300000)
  })
})
