import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APIError, EMAIL_VERIFICATION_REQUIRED_EVENT, UNKNOWN_OUTCOME, apiClient } from '../../src/services/apiClient'
import { remoteDataProvider } from '../../src/services/dataProviders/remoteProvider'
import { websocketService } from '../../src/services/websocketService'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const events: Record<string, any[]> = {}
const names = ['api:error', 'billing:paywall-required', EMAIL_VERIFICATION_REQUIRED_EVENT]
const note = (event: Event) => { events[event.type].push((event as CustomEvent).detail) }
let http: ReturnType<typeof vi.spyOn>
let socket: ReturnType<typeof vi.spyOn>
const failure = async (request: Promise<unknown>) => request.then(() => { throw new Error('resolved') }, error => error)

beforeEach(() => {
  for (const name of names) { events[name] = []; window.addEventListener(name, note) }
  vi.spyOn(websocketService, 'isConnected').mockReturnValue(true)
  socket = vi.spyOn(websocketService, 'request')
  http = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(200, { code: 0, data: 'http' }))
})
afterEach(() => {
  for (const name of names) window.removeEventListener(name, note)
  apiClient.setUnauthorizedHandler(null)
  vi.restoreAllMocks()
})

describe('an error answer is the same over WebSocket and HTTP', () => {
  const answers: Array<[number, any]> = [
    [500, { code: 500, data: null, message: 'Internal error' }],
    [402, { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync', message: 'Upgrade' }],
    [402, { code: 'SEAT_LIMIT_REACHED', message: 'Seats' }],
    [429, { code: 'AI_QUOTA_EXCEEDED', remaining: 0, limit: 50, message: 'Quota' }],
    [429, { code: 429, retryAfterSeconds: 7, message: 'Wait' }],
    [403, { code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify' }],
    [403, { code: 403, data: null, message: 'Forbidden' }],
    [404, { code: 404, data: null, message: 'Not found' }],
    [200, { code: 409, data: { id: 1 }, message: 'Refused inside an accepted answer' }],
  ]
  for (const method of ['GET', 'POST', 'DELETE'] as const) {
    it.each(answers)(`${method} %s %o`, async (status, body) => {
      const results = []
      for (const transport of ['http', 'websocket']) {
        vi.mocked(websocketService.isConnected).mockReturnValue(transport === 'websocket')
        http.mockImplementation(async () => json(status, body))
        if (status === 200) socket.mockResolvedValue({ success: true, data: body })
        else socket.mockRejectedValue(new Error(JSON.stringify(body)))
        for (const name of names) events[name] = []
        const error = await failure(apiClient.request('/user/things', { method }))
        expect(error).toBeInstanceOf(APIError)
        results.push({ status: error.status, code: error.code, message: error.message, data: error.data, events: structuredClone(events) })
      }
      expect(results[1]).toEqual(results[0])
      expect(http).toHaveBeenCalledTimes(1)
    })
  }

  it('keeps the name of a code it does not know, and never looks like a success', async () => {
    socket.mockRejectedValue(new Error(JSON.stringify({ code: 'INTEGRATION_RUN_FAILED', message: 'No answer', data: { type: 'timeout' } })))
    const error = await failure(apiClient.request('/integrations/actions/a/run', { method: 'POST' }))
    expect(error).toMatchObject({ code: 'INTEGRATION_RUN_FAILED', data: { type: 'timeout' } })
    expect(error.toApiResponse().code).not.toBe(0)
    expect(http).not.toHaveBeenCalled()
  })

  it.each([
    ['a text', Object.assign(new Error('Internal server error in request routing'), { answered: true })],
    ['a body without a code', new Error(JSON.stringify({ error: 'Failed' }))],
  ])('does not send the request again after %s', async (_name, answer) => {
    socket.mockRejectedValue(answer)
    expect(await failure(apiClient.request('/user/things'))).toMatchObject({ status: 500 })
    expect(http).not.toHaveBeenCalled()
  })

  it('takes an answer without a body as done', async () => {
    socket.mockResolvedValue({ success: true, data: null })
    expect(await apiClient.request('/user/things/1', { method: 'DELETE' })).toEqual({ code: 0, data: undefined })
  })

  it('signs in again once after 401', async () => {
    const recover = vi.fn(async () => true)
    apiClient.setUnauthorizedHandler(recover)
    socket.mockRejectedValueOnce(new Error(JSON.stringify({ code: 401, message: 'Expired' })))
      .mockResolvedValueOnce({ success: true, data: { code: 0, data: 'again' } })
    expect(await apiClient.request('/user/things')).toMatchObject({ data: 'again' })
    expect(recover).toHaveBeenCalledTimes(1)
  })
})

describe('a request without an answer', () => {
  const lost = () => new Error('WebSocket disconnected')
  it.each([
    ['GET', '/user/things'], ['PUT', '/user/settings/a'], ['PATCH', '/user/todos/a'], ['DELETE', '/user/todos/a'],
    ['POST', '/user/sync/contacts'], ['POST', '/events/msg-revoke'], ['POST', '/auth/refresh-token'],
  ] as const)('is sent again with HTTP when that is harmless: %s %s', async (method, path) => {
    socket.mockRejectedValue(lost())
    expect(await apiClient.request(path, { method, skipTokenRefresh: true })).toMatchObject({ data: 'http' })
  })

  it.each(['/proxy', '/integrations/actions/a/run', '/integrations/actions/test', '/user/knowledge', '/user/sync-other'])(
    'is not sent again when it could run twice: POST %s', async path => {
      socket.mockRejectedValue(lost())
      expect(await failure(apiClient.request(path, { method: 'POST' }))).toMatchObject({ status: 0, code: UNKNOWN_OUTCOME })
      expect(http).not.toHaveBeenCalled()
      expect(events['api:error']).toHaveLength(1)
    })

  it('has the same rules for a method in lower case', async () => {
    socket.mockRejectedValue(lost())
    expect(await failure(apiClient.request('/proxy', { method: 'post' as any }))).toMatchObject({ code: UNKNOWN_OUTCOME })
    expect(await apiClient.request('/user/todos/a', { method: 'delete' as any })).toMatchObject({ data: 'http' })
    expect(http).toHaveBeenCalledTimes(1)
  })

  it('takes 404 as deleted when a deletion is sent again, but not when it is sent once', async () => {
    http.mockImplementation(async () => json(404, { code: 404, message: 'Not found' }))
    socket.mockRejectedValue(lost())
    expect(await apiClient.request('/user/todos/a', { method: 'DELETE' })).toEqual({ code: 0, data: undefined })
    expect(events['api:error']).toEqual([])
    expect(await failure(apiClient.request('/user/todos/a', { method: 'PATCH' }))).toMatchObject({ status: 404 })
    socket.mockRejectedValue(Object.assign(new Error('not connected'), { notSent: true }))
    expect(await failure(apiClient.request('/user/todos/a', { method: 'DELETE' }))).toMatchObject({ status: 404 })
  })

  it('is sent with HTTP when the connection was lost just before', async () => {
    socket.mockRestore()
    vi.mocked(websocketService.isConnected).mockReturnValueOnce(true).mockReturnValue(false)
    expect(await apiClient.request('/proxy', { method: 'POST' })).toMatchObject({ data: 'http' })
  })

  it('is sent with HTTP when the WebSocket could not send it', async () => {
    socket.mockRestore()
    vi.useFakeTimers()
    try {
      const body = { text: 'x'.repeat(8 * 1024 * 1024) }
      expect(await apiClient.request('/proxy', { method: 'POST', body })).toMatchObject({ data: 'http' })
      expect(http).toHaveBeenCalledTimes(1)
      expect((websocketService as any).pendingRequests.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('background uploads', () => {
  it('leave a failure to the sync queue without an error message', async () => {
    socket.mockRejectedValue(new Error(JSON.stringify({ code: 500, message: 'Internal error' })))
    for (const change of [
      () => remoteDataProvider.knowledge.delete('a'), () => remoteDataProvider.contacts.delete('a'),
      () => remoteDataProvider.aiPrompts.delete('a'), () => remoteDataProvider.aiAnalysisReports.delete('a'),
      () => remoteDataProvider.settings.set('a', 1),
    ]) await expect(change()).rejects.toMatchObject({ status: 500 })
    expect(events['api:error']).toEqual([])
  })

  it('still ask for an upgrade when the plan refuses', async () => {
    socket.mockRejectedValue(new Error(JSON.stringify({ code: 'UPGRADE_REQUIRED', feature: 'cloud_sync' })))
    await expect(remoteDataProvider.knowledge.delete('a')).rejects.toMatchObject({ status: 402 })
    expect(events['billing:paywall-required']).toHaveLength(1)
  })

  it('take a record that the cloud does not have as deleted', async () => {
    socket.mockRejectedValue(new Error(JSON.stringify({ code: 404, message: 'Not found' })))
    expect(await remoteDataProvider.aiPrompts.delete('a')).toBe(false)
    expect(await remoteDataProvider.aiAnalysisReports.delete('a')).toBe(false)
  })
})
