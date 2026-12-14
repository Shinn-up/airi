import type { MemoryOpsPolicy } from './types'

/** 兜底拦截正则，与 airi-ops-demo memory/policy.py 一致（AC-18：编码环节确定性拦截） */
export const DEFAULT_NEVER_REMEMBER = [
  String.raw`\d{17}[\dXx]`,
  String.raw`\d{16,19}`,
  String.raw`密码\s*[:：]?\s*\S+`,
]

export function neverRememberHit(content: string, policy: MemoryOpsPolicy): boolean {
  return policy.neverRemember.some(pattern => new RegExp(pattern).test(content))
}

/** 角色卡 extensions.airi.ops.memory_policy 覆盖基线（slice-02 已知差异5）；坏值整体回退。 */
export function mergeCardMemoryPolicy(base: MemoryOpsPolicy, ops: unknown): MemoryOpsPolicy {
  const mp = (ops as { memory_policy?: Record<string, unknown> } | null | undefined)?.memory_policy
  if (typeof mp !== 'object' || mp === null)
    return { ...base }
  const next = { ...base }
  const strList = (v: unknown): v is string[] =>
    Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'string')
  if (strList(mp.remember))
    next.remember = [...mp.remember]
  if (strList(mp.never_remember))
    next.neverRemember = [...mp.never_remember]
  const days = mp.review_cycle_days
  if (typeof days === 'number' && Number.isFinite(days) && days > 0)
    next.halfLifeDays = days
  return next
}
