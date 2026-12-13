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
