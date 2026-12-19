import type { RecallHit } from './types'

import { errorMessageFrom } from '@moeru/std'

import { runnerFetch } from './runner-access'

/**
 * T36 前端服务端优先检索（slice-10 B2 收尾）：airi-runner search API 的只读适配。
 * 服务端响应 snake_case（与 Python 参考实现同 schema），此处映射为 RecallHit。
 * 任何远程失败都静默回退本地兜底——离线可用、失败不炸发送链（对齐 countDay 口径）。
 */

export type RemoteFetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>

export interface RemoteSearchOptions {
  baseUrl: string
  persona: string
  query: string
  signal?: AbortSignal
  fetch?: RemoteFetch
}

export interface RemoteFirstOptions extends RemoteSearchOptions {
  local: () => RecallHit[] | Promise<RecallHit[]>
}

function toHit(raw: unknown): RecallHit {
  if (raw == null || typeof raw !== 'object')
    throw new Error('记忆服务 hit 形状不对')
  const hit = raw as Record<string, unknown>
  if (typeof hit.fact_id !== 'string' || typeof hit.content !== 'string')
    throw new Error('记忆服务 hit 缺 fact_id/content')
  return {
    factId: hit.fact_id,
    content: hit.content,
    category: typeof hit.category === 'string' ? hit.category : '',
    sourceTurnIds: Array.isArray(hit.source_turn_ids) ? hit.source_turn_ids.filter((id): id is string => typeof id === 'string') : [],
    effectiveStrength: typeof hit.effective_strength === 'number' ? hit.effective_strength : 0,
    avoided: hit.avoided === true,
    tier: hit.tier === 'cold' ? 'cold' : 'hot',
  }
}

export async function remoteSearch(options: RemoteSearchOptions): Promise<RecallHit[]> {
  const base = options.baseUrl.trim().replace(/\/+$/, '')
  const fetcher = options.fetch ?? runnerFetch
  const url = `${base}/personas/${encodeURIComponent(options.persona)}/memory/search?q=${encodeURIComponent(options.query)}`
  const response = await fetcher(url, options.signal ? { signal: options.signal } : undefined)
  if (!response.ok)
    throw new Error(`记忆服务返回 HTTP ${response.status}`)
  const body = await response.json() as { hits?: unknown }
  if (body == null || !Array.isArray(body.hits))
    throw new Error('记忆服务响应缺 hits 数组')
  return body.hits.map(toHit)
}

export async function remoteFirstSearch(options: RemoteFirstOptions): Promise<RecallHit[]> {
  if (options.baseUrl.trim() === '')
    return options.local()
  try {
    return await remoteSearch({ ...options, baseUrl: options.baseUrl.trim() })
  }
  catch (error) {
    console.warn('[memory-ops] 记忆服务检索失败，回退本地：', errorMessageFrom(error))
    return options.local()
  }
}
