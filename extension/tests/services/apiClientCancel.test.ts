import { afterEach, expect, it, vi } from 'vitest'
import { APIError, apiClient } from '../../src/services/apiClient'
import { websocketService } from '../../src/services/websocketService'

afterEach(() => vi.restoreAllMocks())

it.each([false, true])('sends a failed WebSocket request again with HTTP unless the caller cancelled it (%s)', async cancelled => {
  const caller = new AbortController()
  vi.spyOn(websocketService, 'isConnected').mockReturnValue(true)
  vi.spyOn(websocketService, 'request').mockImplementation(async () => {
    if (cancelled) caller.abort()
    throw new Error('Request timeout')
  })
  const http = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    new Response(JSON.stringify({ code: 0, data: 'ok' }), { headers: { 'content-type': 'application/json' } }))
  const answer = apiClient.request('/user/sync/todos', { method: 'POST', body: {}, signal: caller.signal, suppressErrorToast: true })
  if (cancelled) await expect(answer).rejects.toThrow('Request timeout')
  else expect(await answer).toMatchObject({ data: 'ok' })
  expect(http).toHaveBeenCalledTimes(cancelled ? 0 : 1)
})

it.each([false, true])('signs in again after a 401 unless the caller cancelled the request (%s)', async cancelled => {
  const caller = new AbortController()
  const signIn = vi.fn(async () => false)
  apiClient.setUnauthorizedHandler(signIn)
  vi.spyOn(websocketService, 'isConnected').mockReturnValue(true)
  vi.spyOn(websocketService, 'request').mockImplementation(async () => {
    if (cancelled) caller.abort()
    throw new APIError('Unauthorized', 401, 401, null, false)
  })
  try {
    await expect(apiClient.request('/user/sync/todos', { signal: caller.signal, suppressErrorToast: true })).rejects.toThrow('Unauthorized')
    expect(signIn).toHaveBeenCalledTimes(cancelled ? 0 : 1)
  } finally {
    apiClient.setUnauthorizedHandler(null)
  }
})
