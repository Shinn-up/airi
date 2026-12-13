import type { IntimacyLevel } from '../memory-ops/gating'
import type { LedgerEvent } from '../memory-ops/types'

/** MemoryOpsStore 的结构子集：账本事件是唯一写路径（I3），store 状态只是投影 */
export interface IntimacyLedger {
  event: (type: string, fields?: Record<string, unknown>) => Promise<unknown>
  eventsOf: (type: string) => LedgerEvent[]
}

export interface IntimacyProjection {
  days: number
  level: IntimacyLevel
}

const VALID_LEVELS: IntimacyLevel[] = ['L1', 'L2', 'L3']

export function projectIntimacy(events: LedgerEvent[]): IntimacyProjection {
  let level: IntimacyLevel = 'L1'
  let levelAt = ''
  for (const event of events) {
    if (event.type !== 'intimacy_level_changed')
      continue
    const to = event.to as IntimacyLevel
    if (!VALID_LEVELS.includes(to))
      continue
    level = to
    levelAt = event.ts
  }
  const dates = new Set<string>()
  for (const event of events) {
    if (event.type !== 'day_counted')
      continue
    if (levelAt !== '' && event.ts <= levelAt)
      continue
    dates.add(event.date as string)
  }
  return { days: dates.size, level }
}

export async function recordDay(ledger: IntimacyLedger, date: string): Promise<boolean> {
  if (ledger.eventsOf('day_counted').some(event => event.date === date))
    return false
  await ledger.event('day_counted', { date })
  return true
}

export async function changeLevel(ledger: IntimacyLedger, to: IntimacyLevel, source: string): Promise<void> {
  const changes = ledger.eventsOf('intimacy_level_changed')
  const from = (changes.at(-1)?.to as IntimacyLevel | undefined) ?? 'L1'
  await ledger.event('intimacy_level_changed', { from, source, to })
}
