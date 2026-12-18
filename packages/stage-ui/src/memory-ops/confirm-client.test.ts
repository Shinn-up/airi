import type { ConfirmFetch } from './confirm-client'

import { describe, expect, it, vi } from 'vitest'

import { decideConfirmation, fetchPendingConfirmations } from './confirm-client'

// T52 fork 确认卡片客户端（slice-17）：fake fetch 全离线；服务端 snake_case → 客户端 camelCase。

const ROW = {
  id: 'c1',
  run_id: 'r1',
  tool_name: 'mail.send',
  args: { to: 'x' },
  status: 'pending',
  created_at: 't0',
  decided_at: null,
  decided_by: null,
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('confirm-client', () => {
  it('t52 fetchPending 打 /confirmations?status=pending 并映射 snake→camel', async () => {
    const fetchMock = vi.fn<ConfirmFetch>(async () => jsonResponse({ confirmations: [ROW] }))
    const list = await fetchPendingConfirmations({ baseUrl: 'http://127.0.0.1:8000/', fetch: fetchMock })
    const [url] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('http://127.0.0.1:8000/confirmations?status=pending')
    expect(list[0]).toEqual({
      id: 'c1',
      runId: 'r1',
      toolName: 'mail.send',
      args: { to: 'x' },
      status: 'pending',
      createdAt: 't0',
      decidedAt: null,
      decidedBy: null,
    })
  })

  it('t52 fetchPending 非 200 抛错', async () => {
    const fetchMock = vi.fn<ConfirmFetch>(async () => jsonResponse({ detail: 'boom' }, 500))
    await expect(fetchPendingConfirmations({ baseUrl: 'http://x', fetch: fetchMock })).rejects.toThrow()
  })

  it('t52 decideConfirmation POST body {approved, decided_by} 并返回映射行', async () => {
    const fetchMock = vi.fn<ConfirmFetch>(async () => jsonResponse({ ...ROW, status: 'approved', decided_by: 'owner' }))
    const row = await decideConfirmation({ baseUrl: 'http://127.0.0.1:8000', id: 'c1', approved: true, fetch: fetchMock })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('http://127.0.0.1:8000/confirmations/c1/decide')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(init?.body ?? '{}')).toEqual({ approved: true, decided_by: 'owner' })
    expect(row.status).toBe('approved')
    expect(row.decidedBy).toBe('owner')
  })

  it('t52 decideConfirmation 非 200 抛错', async () => {
    const fetchMock = vi.fn<ConfirmFetch>(async () => jsonResponse({ detail: 'not found' }, 404))
    await expect(decideConfirmation({ baseUrl: 'http://x', id: 'nope', approved: true, fetch: fetchMock })).rejects.toThrow()
  })
})
