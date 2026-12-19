import { afterEach, expect, it, vi } from 'vitest'

import { fetchPendingConfirmations } from './confirm-client'
import { createEventStream } from './events-stream'
import { remoteSearch } from './remote-search'

const baseUrl = 'http://127.0.0.1:8000'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('t58 blocks unpaired requests before sending personal queries', async () => {
  const send = vi.fn(async () => Response.json({ hits: [] }))
  vi.stubGlobal('fetch', send)
  await expect(remoteSearch({ baseUrl, query: 'tea', persona: 'p' })).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
})

it('t58 binds REST and streaming credentials to one loopback origin', async () => {
  const { pairRunner } = await import('./runner-access')
  const token = crypto.randomUUID()
  const checks: boolean[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    checks.push(!url.includes(token) && new Headers(init.headers).get('Authorization') === `Bearer ${token}` && init.redirect === 'error')
    if (url.includes('/events/'))
      return new Response('data: {"seq":1,"topic":"ready"}\n\n')
    return Response.json({ confirmations: [], hits: [] })
  })
  expect(() => pairRunner('https://example.com', token)).toThrow()
  pairRunner(baseUrl, token)
  await expect(fetchPendingConfirmations({ baseUrl: 'http://localhost:9000' })).rejects.toThrow()
  await fetchPendingConfirmations({ baseUrl })
  await remoteSearch({ baseUrl, query: 'tea', persona: 'p' })
  const onEvent = vi.fn()
  const stream = createEventStream({ baseUrl, handlers: { onEvent } })
  try {
    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledOnce())
    expect(checks).toEqual([true, true, true])
  }
  finally {
    stream.close()
    pairRunner('', '')
  }
})

it('t58 cancels pending reads when the operator disconnects', async () => {
  const { pairRunner } = await import('./runner-access')
  let signal: AbortSignal | undefined
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    signal = init.signal ?? undefined
    return Response.json({ confirmations: [] })
  })
  pairRunner(baseUrl, crypto.randomUUID())
  const result = fetchPendingConfirmations({ baseUrl })
  pairRunner('', '')
  await expect(result).rejects.toThrow()
  expect(signal?.aborted).toBe(true)
})
