import type { IntimacyLevel } from './gating'
import type { LedgerEvent } from './types'

/**
 * T13 双重确认纯逻辑（口径与 airi-ops-demo memory/intimacy.py 逐字对齐）。
 * 账本是唯一事实源（I3）：pending 未决判定用计数对冲（同 to 的 pending 数 >
 * 已决议数），不依赖跨类型事件的全局序——同秒事件在 eventsOf 过滤后失序。
 */

export const LEVEL_TARGET_DAYS = 7
export const PRIVATE_SHARE_TARGET = 3

export interface IntimacyOpsLedger {
  event: (type: string, fields?: Record<string, unknown>) => Promise<unknown>
  eventsOf: (type: string) => LedgerEvent[]
}

export interface IntimacyFullProjection {
  level: IntimacyLevel
  days: number
  shares: number
  pending: { to: IntimacyLevel, ts: string } | null
}

const VALID_LEVELS: IntimacyLevel[] = ['L1', 'L2', 'L3']

function currentLevel(events: LedgerEvent[]): { level: IntimacyLevel, levelAt: string } {
  const changes = events.filter(event => event.type === 'intimacy_level_changed')
  const last = changes.at(-1)
  const to = last?.to as IntimacyLevel | undefined
  return { level: to != null && VALID_LEVELS.includes(to) ? to : 'L1', levelAt: last?.ts ?? '' }
}

function openPendingTos(events: LedgerEvent[]): Set<IntimacyLevel> {
  const counts = new Map<IntimacyLevel, number>()
  for (const event of events) {
    const to = event.to as IntimacyLevel | undefined
    if (to == null)
      continue
    if (event.type === 'level_pending_confirmation')
      counts.set(to, (counts.get(to) ?? 0) + 1)
    else if (event.type === 'intimacy_level_changed' || event.type === 'pending_dismissed')
      counts.set(to, (counts.get(to) ?? 0) - 1)
  }
  return new Set([...counts].filter(([, count]) => count > 0).map(([to]) => to))
}

/**
 * 全量投影：等级/计天/私事数/未决 pending。
 * days、shares 只计最近一次等级变更之后（fork projectIntimacy 同口径）。
 */
export function projectIntimacyFull(events: LedgerEvent[]): IntimacyFullProjection {
  const { level, levelAt } = currentLevel(events)
  const counting = (event: LedgerEvent) => levelAt === '' || event.ts > levelAt
  const days = new Set(events
    .filter(event => event.type === 'day_counted' && event.date != null && counting(event))
    .map(event => event.date as string)).size
  const shares = new Set(events
    .filter(event => event.type === 'private_share_counted' && event.turn_id != null && counting(event))
    .map(event => event.turn_id as string)).size
  const open = openPendingTos(events)
  let pending: IntimacyFullProjection['pending'] = null
  for (const event of events) {
    if (event.type === 'level_pending_confirmation' && open.has(event.to as IntimacyLevel))
      pending = { to: event.to as IntimacyLevel, ts: event.ts }
  }
  return { level, days, shares, pending }
}

/** 私事分享打点。同 turnId 重复投递幂等（AC-08）。 */
export async function countShare(ledger: IntimacyOpsLedger, turnId: string): Promise<boolean> {
  const counted = ledger.eventsOf('private_share_counted').some(event => event.turn_id === turnId)
  if (counted)
    return false
  await ledger.event('private_share_counted', { turn_id: turnId })
  return true
}

/** 阈值命中只产 pending（AC-06）；L2→L3 属语义解锁，程序侧不自动产。 */
export async function evaluateLevel(ledger: IntimacyOpsLedger, _now: Date): Promise<void> {
  const proj = projectIntimacyFull(allLedgerEvents(ledger))
  if (proj.level !== 'L1' || proj.pending?.to === 'L2')
    return
  if (proj.days < LEVEL_TARGET_DAYS && proj.shares < PRIVATE_SHARE_TARGET)
    return
  const reason = proj.days >= LEVEL_TARGET_DAYS ? 'days' : 'shares'
  await ledger.event('level_pending_confirmation', { from: 'L1', to: 'L2', reason })
}

/** 投影门面（只读）：账本事件合并后重建全量投影；now 仅调用方语义占位。 */
export function intimacyProjection(ledger: { eventsOf: (type: string) => LedgerEvent[] }, _now?: Date): IntimacyFullProjection {
  return projectIntimacyFull(allLedgerEvents(ledger))
}

/** 投影/评估需要跨类型时间线；memory-ops 账本按类型过滤，这里按四类事件合并。 */
function allLedgerEvents(ledger: { eventsOf: (type: string) => LedgerEvent[] }): LedgerEvent[] {
  return [
    ...ledger.eventsOf('day_counted'),
    ...ledger.eventsOf('intimacy_level_changed'),
    ...ledger.eventsOf('private_share_counted'),
    ...ledger.eventsOf('level_pending_confirmation'),
    ...ledger.eventsOf('pending_dismissed'),
  ].sort((a, b) => a.ts.localeCompare(b.ts))
}

function findOpenPending(ledger: IntimacyOpsLedger, pendingTs: string) {
  const target = ledger.eventsOf('level_pending_confirmation').findLast(event => event.ts === pendingTs)
  if (target == null)
    return undefined
  if (!openPendingTos(allLedgerEvents(ledger)).has(target.to as IntimacyLevel))
    return undefined
  return target
}

/** 确认落 intimacy_level_changed(source:'confirmed')；重复确认 no-op（幂等）。 */
export async function confirmPending(ledger: IntimacyOpsLedger, pendingTs: string, _now: Date): Promise<void> {
  const pending = findOpenPending(ledger, pendingTs)
  if (pending == null)
    return
  await ledger.event('intimacy_level_changed', { from: pending.from, to: pending.to, source: 'confirmed' })
}

export async function rejectPending(ledger: IntimacyOpsLedger, pendingTs: string, _now: Date): Promise<void> {
  const pending = findOpenPending(ledger, pendingTs)
  if (pending == null)
    return
  await ledger.event('pending_dismissed', { from: pending.from, to: pending.to })
}

/** 模型自报升温一律无效（AC-07）：不落等级事件，也不产 pending。 */
export async function requestLevelUp(ledger: IntimacyOpsLedger, to: IntimacyLevel, source: string, _now: Date): Promise<void> {
  if (source === 'model' || !VALID_LEVELS.includes(to))
    return
  const { level } = currentLevel(ledger.eventsOf('intimacy_level_changed'))
  await ledger.event('intimacy_level_changed', { from: level, to, source })
}
