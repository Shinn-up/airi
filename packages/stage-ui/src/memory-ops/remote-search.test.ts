import type { RemoteFetch } from './remote-search'
import type { RecallHit } from './types'

import { describe, expect, it, vi } from 'vitest'

import { remoteFirstSearch, remoteSearch } from './remote-search'

// T36 前端服务端优先检索（slice-10 B2 收尾）。全离线：fetch 注入 fake，纯函数断言。
// 服务端响应 snake_case（airi-runner memory_api），映射成 RecallHit camelCase。

const HIT = {
  fact_id: 'F01',
  content: '用户对芒果过敏',
  category: '饮食禁忌',
  source_turn_ids: ['t1'],
  effective_strength: 0.9,
  avoided: false,
  tier: 'hot',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function fakeFetch(impl: RemoteFetch) {
  return vi.fn(impl)
}

describe('remoteSearch', () => {
  it('t36 打 /personas/{p}/memory/search 并映射 snake→camel', async () => {
    const fetchMock = fakeFetch(async () => jsonResponse({ hits: [HIT] }))
    const hits = await remoteSearch({ baseUrl: 'http://127.0.0.1:8000/', persona: 'p1', query: '芒果 过敏', fetch: fetchMock })
    const [url] = fetchMock.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8000/personas/p1/memory/search?q=%E8%8A%92%E6%9E%9C%20%E8%BF%87%E6%95%8F')
    expect(hits[0]).toEqual({
      factId: 'F01',
      content: '用户对芒果过敏',
      category: '饮食禁忌',
      sourceTurnIds: ['t1'],
      effectiveStrength: 0.9,
      avoided: false,
      tier: 'hot',
    })
  })

  it('t36 缺 tier 缺省 hot；非 200 抛错', async () => {
    const okFetch = fakeFetch(async () => jsonResponse({ hits: [{ ...HIT, tier: undefined }] }))
    const hits = await remoteSearch({ baseUrl: 'http://x', persona: 'p', query: 'q', fetch: okFetch })
    expect(hits[0].tier).toBe('hot')

    const badFetch = fakeFetch(async () => jsonResponse({ detail: 'boom' }, 500))
    await expect(remoteSearch({ baseUrl: 'http://x', persona: 'p', query: 'q', fetch: badFetch })).rejects.toThrow()
  })

  it('t36 响应缺 hits 数组或 JSON 坏抛错', async () => {
    const noHits = fakeFetch(async () => jsonResponse({ foo: 1 }))
    await expect(remoteSearch({ baseUrl: 'http://x', persona: 'p', query: 'q', fetch: noHits })).rejects.toThrow()
    const badJson = fakeFetch(async () => new Response('not-json', { status: 200 }))
    await expect(remoteSearch({ baseUrl: 'http://x', persona: 'p', query: 'q', fetch: badJson })).rejects.toThrow()
  })
})

describe('remoteFirstSearch', () => {
  const local: RecallHit[] = [{ factId: 'L01', content: '本地命中', category: '饮食禁忌', sourceTurnIds: ['t9'], effectiveStrength: 0.8, avoided: false, tier: 'hot' }]

  it('t36 远程成功用远程结果，不调本地', async () => {
    const fetchMock = fakeFetch(async () => jsonResponse({ hits: [HIT] }))
    const localFn = vi.fn(() => local)
    const hits = await remoteFirstSearch({ baseUrl: 'http://127.0.0.1:8000', persona: 'p1', query: '芒果', local: localFn, fetch: fetchMock })
    expect(hits[0].factId).toBe('F01')
    expect(localFn).not.toHaveBeenCalled()
  })

  it('t36 远程失败静默回退本地', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = fakeFetch(async () => {
      throw new Error('connection refused')
    })
    const localFn = vi.fn(() => local)
    const hits = await remoteFirstSearch({ baseUrl: 'http://127.0.0.1:8000', persona: 'p1', query: '芒果', local: localFn, fetch: fetchMock })
    expect(hits).toEqual(local)
    expect(localFn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('t36 URL 未配置或空白时只走本地，不触 fetch', async () => {
    const fetchMock = fakeFetch(async () => jsonResponse({ hits: [] }))
    const localFn = vi.fn(() => local)
    const a = await remoteFirstSearch({ baseUrl: '', persona: 'p1', query: '芒果', local: localFn, fetch: fetchMock })
    const b = await remoteFirstSearch({ baseUrl: '   ', persona: 'p1', query: '芒果', local: localFn, fetch: fetchMock })
    expect(a).toEqual(local)
    expect(b).toEqual(local)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
