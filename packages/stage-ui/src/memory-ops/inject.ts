import type { RecallHit } from './types'

import { errorMessageFrom } from '@moeru/std'

/**
 * 注入块的数据源。生产侧用 memory-ops 的 recall/proactiveFacts 绑定 store 与 policy 后适配，
 * 测试侧直接给假命中数组，保证 inject 本身不触存储。
 */
export interface MemoryOpsSource {
  recallHits: (now: Date) => RecallHit[]
  proactiveHits: (now: Date) => RecallHit[]
  /** t12（slice-06）：本轮可提议的 offer 行；缺省不渲染该段。 */
  offerLines?: (now: Date) => string[]
  /** t38（slice-11）：对话护栏指令行；缺省不渲染该段。 */
  guardLines?: (now: Date) => string[]
  /** t40（slice-12）：用户画像归纳行；缺省不渲染该段。 */
  profileLines?: (now: Date) => string[]
}

/** turn 走注入；replay 只读历史消息，不得再触管线（P1-AC-11） */
export type TurnKind = 'turn' | 'replay'

function hitLine(hit: RecallHit): string {
  return `- [fact_id=${hit.factId}|类别=${hit.category}|强度=${hit.effectiveStrength}] ${hit.content}`
}

/**
 * 每轮个人记忆注入块（纯函数）：引用段给全部召回命中，主动段只给未回避的话题。
 * 空库给占位行；源异常给错误标记行。任何分支都不编造事实（P1-AC-08/11/12）。
 */
export function buildMemoryOpsBlock(
  source: MemoryOpsSource,
  now: Date,
  opts: { enabled: boolean, kind: TurnKind },
): string {
  if (!opts.enabled || opts.kind === 'replay')
    return ''

  let hits: RecallHit[]
  let proactive: RecallHit[]
  try {
    hits = source.recallHits(now)
    proactive = source.proactiveHits(now)
  }
  catch (error) {
    const reason = errorMessageFrom(error) ?? '未知错误'
    return `\n\n## 个人记忆\n记忆检索失败：${reason}。检索失败时不要假装记得任何事实。`
  }

  const offerLines = source.offerLines?.(now) ?? []
  const guardLines = source.guardLines?.(now) ?? []
  const profileLines = source.profileLines?.(now) ?? []
  const tail: string[] = []
  if (profileLines.length > 0)
    tail.push('## 用户画像（按类别归纳，源自账本事实）', ...profileLines)
  if (offerLines.length > 0)
    tail.push('## 可提议帮忙（仅当对话自然到达；用户接了才执行，被拒不追问）', ...offerLines)
  if (guardLines.length > 0)
    tail.push('## 对话护栏（本轮回复须遵守）', ...guardLines)

  if (hits.length === 0) {
    const placeholder = '\n\n## 个人记忆\n暂无命中。没有依据时不要声称记得对方的事。'
    if (tail.length === 0)
      return placeholder
    return `${placeholder}\n${tail.join('\n')}`
  }

  const lines = [
    '\n\n## 个人记忆（可引用，引用时保留 fact_id 便于追溯）',
    ...hits.map(hitLine),
  ]
  const proactiveLines = proactive.filter(hit => !hit.avoided).map(hitLine)
  if (proactiveLines.length > 0)
    lines.push('## 可主动提起', ...proactiveLines)

  lines.push(...tail)

  return lines.join('\n')
}
