import type { ConsolidateResult, Extractor } from './consolidation'
import type { MemoryOpsStore } from './store'
import type { DayLog, MemoryOpsPolicy } from './types'

import { format } from 'date-fns'

import { consolidate } from './consolidation'

/** 每日固化触发：只固化早于当日、未跑过 daily 的日期，升序逐日；幂等不重跑（ADR-001）。 */
export async function runDue(
  store: MemoryOpsStore,
  logsByDate: Record<string, DayLog>,
  extractor: Extractor,
  policy: MemoryOpsPolicy,
  dates: string[],
): Promise<ConsolidateResult[]> {
  const today = format(store.now(), 'yyyy-MM-dd')
  const results: ConsolidateResult[] = []
  for (const date of [...new Set(dates)].sort()) {
    if (date >= today || !(date in logsByDate))
      continue
    const result = await consolidate(store, logsByDate[date]!, extractor, policy, { source: 'daily' })
    if (!result.duplicate)
      results.push(result)
  }
  return results
}

/** 显式「记一下」单轮立即固化：免「已过当日」门，幂等键 turnId，仍过全部硬过滤。 */
export function rememberNow(
  store: MemoryOpsStore,
  dayLog: DayLog,
  turnId: string,
  extractor: Extractor,
  policy: MemoryOpsPolicy,
): Promise<ConsolidateResult> {
  return consolidate(store, dayLog, extractor, policy, { source: 'explicit', turnId })
}
