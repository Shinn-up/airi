import type { MemoryOpsStore } from './store'

import { ARCHIVE_FLOOR, effectiveStrength } from './decay'

/** 固化 run 尾段：eff 低于冷档下限的事实先落 fact_archived 再移入冷集（ADR-003） */
export async function sweep(store: MemoryOpsStore, halfLifeDays: number, runId?: string): Promise<string[]> {
  const now = store.now()
  const moved: string[] = []
  for (const fact of [...store.facts.values()]) {
    if (effectiveStrength(fact, now, halfLifeDays) < ARCHIVE_FLOOR) {
      await store.event('fact_archived', { run_id: runId, fact_id: fact.factId })
      store.facts.delete(fact.factId)
      store.cold.set(fact.factId, fact)
      moved.push(fact.factId)
    }
  }
  return moved
}
