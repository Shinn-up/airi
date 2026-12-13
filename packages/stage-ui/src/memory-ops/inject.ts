import type { RecallHit } from './types'

import { errorMessageFrom } from '@moeru/std'

/**
 * 注入块的数据源。生产侧用 memory-ops 的 recall/proactiveFacts 绑定 store 与 policy 后适配，
 * 测试侧直接给假命中数组，保证 inject 本身不触存储。
 */
export interface MemoryOpsSource {
  recallHits: (now: Date) => RecallHit[]
  proactiveHits: (now: Date) => RecallHit[]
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

  if (hits.length === 0)
    return '\n\n## 个人记忆\n暂无命中。没有依据时不要声称记得对方的事。'

  const lines = [
    '\n\n## 个人记忆（可引用，引用时保留 fact_id 便于追溯）',
    ...hits.map(hitLine),
  ]
  const proactiveLines = proactive.filter(hit => !hit.avoided).map(hitLine)
  if (proactiveLines.length > 0)
    lines.push('## 可主动提起', ...proactiveLines)

  return lines.join('\n')
}
