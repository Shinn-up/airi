/**
 * T52 fork 确认卡片客户端（slice-17）：airi-runner 确认闸 REST 适配。
 * 只做发起查询与决议，执行仍在程序侧闸（deny-by-default 不变）。
 */

import { runnerFetch } from './runner-access'

export type ConfirmFetch = (url: string, init?: { method?: string, headers?: Record<string, string>, body?: string, signal?: AbortSignal }) => Promise<Response>

export interface ConfirmationItem {
  id: string
  runId: string
  toolName: string
  args: Record<string, unknown>
  status: string
  createdAt: string
  decidedAt: string | null
  decidedBy: string | null
}

interface ServerRow {
  id: string
  run_id: string
  tool_name: string
  args?: Record<string, unknown>
  status: string
  created_at: string
  decided_at?: string | null
  decided_by?: string | null
}

function toItem(raw: ServerRow): ConfirmationItem {
  return {
    id: raw.id,
    runId: raw.run_id,
    toolName: raw.tool_name,
    args: raw.args ?? {},
    status: raw.status,
    createdAt: raw.created_at,
    decidedAt: raw.decided_at ?? null,
    decidedBy: raw.decided_by ?? null,
  }
}

export async function fetchPendingConfirmations(options: { baseUrl: string, fetch?: ConfirmFetch, signal?: AbortSignal }): Promise<ConfirmationItem[]> {
  const base = options.baseUrl.trim().replace(/\/+$/, '')
  const fetcher = options.fetch ?? runnerFetch
  const response = await fetcher(`${base}/confirmations?status=pending`, options.signal ? { signal: options.signal } : undefined)
  if (!response.ok)
    throw new Error(`确认服务返回 HTTP ${response.status}`)
  const body = await response.json() as { confirmations?: ServerRow[] }
  if (!Array.isArray(body?.confirmations))
    throw new Error('确认服务响应缺 confirmations 数组')
  return body.confirmations.map(toItem)
}

export async function decideConfirmation(options: { baseUrl: string, id: string, approved: boolean, decidedBy?: string, fetch?: ConfirmFetch, signal?: AbortSignal }): Promise<ConfirmationItem> {
  const base = options.baseUrl.trim().replace(/\/+$/, '')
  const fetcher = options.fetch ?? runnerFetch
  const response = await fetcher(`${base}/confirmations/${encodeURIComponent(options.id)}/decide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approved: options.approved, decided_by: options.decidedBy ?? 'owner' }),
    ...(options.signal ? { signal: options.signal } : {}),
  })
  if (!response.ok)
    throw new Error(`确认服务返回 HTTP ${response.status}`)
  return toItem(await response.json() as ServerRow)
}
