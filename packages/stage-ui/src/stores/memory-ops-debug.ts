import type { AvoidanceEntry, Fact, LedgerEvent } from '../memory-ops/types'

import { effectiveStrength } from '../memory-ops/decay'
import { DEFAULT_HALF_LIFE_DAYS, memoryOpsBlockFor, memoryOpsStoreFor } from '../memory-ops/wiring'

// memory-ops 子路径不在包导出表里，页面需要的事件类型经此门面转口。
export type { AvoidanceEntry, LedgerEvent } from '../memory-ops/types'

/** 调试面板的单条事实快照：raw 强度与按半衰期衰减后的有效强度并列展示。 */
export interface DebugFact {
  factId: string
  content: string
  category: string
  tier: 'hot' | 'cold'
  strength: number
  effective: number
  mentionCount: number
  lastMentionedAt: string
}

export interface MemoryOpsDebugSnapshot {
  /** 账本尾部，新在前。 */
  events: LedgerEvent[]
  facts: DebugFact[]
  avoidance: AvoidanceEntry[]
  injectionBlock: string
}

const EVENT_TAIL = 40

function debugFact(fact: Fact, tier: 'hot' | 'cold', now: Date): DebugFact {
  return {
    factId: fact.factId,
    content: fact.content,
    category: fact.category,
    tier,
    strength: fact.strength,
    effective: effectiveStrength(fact, now, DEFAULT_HALF_LIFE_DAYS),
    mentionCount: fact.mentionCount,
    lastMentionedAt: fact.lastMentionedAt,
  }
}

/**
 * 记忆调试面板的只读快照门面：账本与事实全部走 MemoryOpsStore 的公开字段，
 * 不写账本、不开第二实例。存储未就绪（首次进入或装载失败）时返回 undefined，由页面呈现空态。
 */
export async function memoryOpsDebugSnapshot(persona: string): Promise<MemoryOpsDebugSnapshot | undefined> {
  const store = await memoryOpsStoreFor(persona)
  if (store == null)
    return undefined

  const now = new Date()
  return {
    events: store.ledger.slice(-EVENT_TAIL).reverse(),
    facts: [
      ...[...store.facts.values()].map(fact => debugFact(fact, 'hot', now)),
      ...[...store.cold.values()].map(fact => debugFact(fact, 'cold', now)),
    ],
    avoidance: [...store.avoidance],
    injectionBlock: memoryOpsBlockFor(persona),
  }
}
