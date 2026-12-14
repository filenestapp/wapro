import { describe, it, expect } from 'vitest'

const getMediaType = (mimeType: string): string => {
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType.startsWith('audio/')) return 'audio'
  if (mimeType.includes('pdf') || mimeType.includes('document')) return 'document'
  return 'other'
}

describe('getMediaType', () => {
  it('returns image for image/png', () => {
    expect(getMediaType('image/png')).toBe('image')
  })

  it('returns image for image/jpeg', () => {
    expect(getMediaType('image/jpeg')).toBe('image')
  })

  it('returns image for image/gif', () => {
    expect(getMediaType('image/gif')).toBe('image')
  })

  it('returns image for image/webp', () => {
    expect(getMediaType('image/webp')).toBe('image')
  })

  it('returns video for video/mp4', () => {
    expect(getMediaType('video/mp4')).toBe('video')
  })

  it('returns video for video/webm', () => {
    expect(getMediaType('video/webm')).toBe('video')
  })

  it('returns audio for audio/mpeg', () => {
    expect(getMediaType('audio/mpeg')).toBe('audio')
  })

  it('returns audio for audio/ogg', () => {
    expect(getMediaType('audio/ogg')).toBe('audio')
  })

  it('returns document for application/pdf', () => {
    expect(getMediaType('application/pdf')).toBe('document')
  })

  it('returns document for application/vnd.document', () => {
    expect(getMediaType('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('document')
  })

  it('returns other for text/plain', () => {
    expect(getMediaType('text/plain')).toBe('other')
  })

  it('returns other for application/json', () => {
    expect(getMediaType('application/json')).toBe('other')
  })

  it('returns other for empty string', () => {
    expect(getMediaType('')).toBe('other')
  })

  it('returns other for unknown mime type', () => {
    expect(getMediaType('application/octet-stream')).toBe('other')
  })

  it('checks image before pdf in mime type', () => {
    expect(getMediaType('image/pdf+something')).toBe('image')
  })
})
