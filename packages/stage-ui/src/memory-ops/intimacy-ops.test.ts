import type { LedgerEvent } from './types'

import { addDays, format, parseISO } from 'date-fns'
import { describe, expect, it } from 'vitest'

import {
  confirmPending,
  countShare,
  evaluateLevel,
  intimacyProjection,
  LEVEL_TARGET_DAYS,
  PRIVATE_SHARE_TARGET,
  rejectPending,
  requestLevelUp,
} from './intimacy-ops'

// 口径与 airi-ops-demo memory/intimacy.py 逐字对齐（T13，slice-06）。
// 假账本 ts 走可控时钟：同秒事件的 pending 对冲走计数口径，不依赖跨类型全局序。

function makeLedger(iso = '2026-12-15T09:00:00') {
  const events: LedgerEvent[] = []
  let current = parseISO(iso)
  return {
    events,
    setNow(nextIso: string) {
      current = parseISO(nextIso)
    },
    event: async (type: string, fields: Record<string, unknown> = {}) => {
      const entry: LedgerEvent = { ts: current.toISOString(), type, ...fields }
      events.push(entry)
      return entry
    },
    eventsOf: (type: string) => events.filter(event => event.type === type),
  }
}

function countDays(ledger: ReturnType<typeof makeLedger>, n: number, start = '2026-12-01'): Promise<void> {
  const run = async () => {
    for (let i = 0; i < n; i++)
      await ledger.event('day_counted', { date: format(addDays(parseISO(start), i), 'yyyy-MM-dd') })
  }
  return run()
}

describe('t13 双重确认（Python test_intimacy.py 同口径）', () => {
  it('计天达阈值只产 pending 且重复评估幂等，未确认等级不变', async () => {
    const ledger = makeLedger()
    const now = new Date('2026-12-15T09:00:00')
    await countDays(ledger, LEVEL_TARGET_DAYS)
    await evaluateLevel(ledger, now)
    expect(ledger.eventsOf('level_pending_confirmation')).toHaveLength(1)
    await evaluateLevel(ledger, now)
    expect(ledger.eventsOf('level_pending_confirmation')).toHaveLength(1)
    expect(intimacyProjection(ledger, now).level).toBe('L1')
  })

  it('私事计数按 turnId 幂等，达阈值产 pending', async () => {
    const ledger = makeLedger()
    const now = new Date('2026-12-15T09:00:00')
    await countShare(ledger, 'u1')
    await countShare(ledger, 'u1')
    await countShare(ledger, 'u2')
    expect(intimacyProjection(ledger, now).shares).toBe(2)
    await evaluateLevel(ledger, now)
    expect(ledger.eventsOf('level_pending_confirmation')).toHaveLength(0)
    await countShare(ledger, 'u3')
    await evaluateLevel(ledger, now)
    expect(ledger.eventsOf('level_pending_confirmation')).toHaveLength(1)
  })

  it('确认后等级生效、计数清零、重复确认幂等', async () => {
    const ledger = makeLedger()
    const now = new Date('2026-12-15T09:00:00')
    await countDays(ledger, LEVEL_TARGET_DAYS)
    await evaluateLevel(ledger, now)
    const pending = ledger.eventsOf('level_pending_confirmation')[0]
    await confirmPending(ledger, pending!.ts, now)
    const changes = ledger.eventsOf('intimacy_level_changed')
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ from: 'L1', to: 'L2', source: 'confirmed' })
    const proj = intimacyProjection(ledger, now)
    expect(proj.level).toBe('L2')
    expect(proj.shares).toBe(0)
    expect(proj.days).toBe(0)
    await confirmPending(ledger, pending!.ts, now)
    expect(ledger.eventsOf('intimacy_level_changed')).toHaveLength(1)
  })

  it('驳回保持等级并清 pending，阈值仍在可再产', async () => {
    const ledger = makeLedger()
    const now = new Date('2026-12-15T09:00:00')
    await countDays(ledger, LEVEL_TARGET_DAYS)
    await evaluateLevel(ledger, now)
    const pending = ledger.eventsOf('level_pending_confirmation')[0]
    await rejectPending(ledger, pending!.ts, now)
    expect(ledger.eventsOf('intimacy_level_changed')).toHaveLength(0)
    expect(intimacyProjection(ledger, now).pending).toBeNull()
    await evaluateLevel(ledger, now)
    expect(ledger.eventsOf('level_pending_confirmation')).toHaveLength(2)
  })

  it('模型自报升温不落任何事件', async () => {
    const ledger = makeLedger()
    const now = new Date('2026-12-15T09:00:00')
    await countDays(ledger, LEVEL_TARGET_DAYS * 2)
    await countShare(ledger, 'u1')
    await requestLevelUp(ledger, 'L3', 'model', now)
    expect(ledger.eventsOf('intimacy_level_changed')).toHaveLength(0)
    expect(ledger.eventsOf('level_pending_confirmation')).toHaveLength(0)
    expect(intimacyProjection(ledger, now).level).toBe('L1')
  })

  it('l2→L3 不自动产 pending', async () => {
    const ledger = makeLedger()
    const now = new Date('2026-12-15T09:00:00')
    await ledger.event('intimacy_level_changed', { from: 'L1', to: 'L2', source: 'manual' })
    await countDays(ledger, LEVEL_TARGET_DAYS * 3)
    for (let i = 0; i < PRIVATE_SHARE_TARGET * 3; i++)
      await countShare(ledger, `u${i}`)
    await evaluateLevel(ledger, now)
    expect(ledger.eventsOf('level_pending_confirmation')).toHaveLength(0)
    expect(intimacyProjection(ledger, now).level).toBe('L2')
  })

  it('从事件流全量重建投影与即时一致（I3）', async () => {
    const ledger = makeLedger()
    const now = new Date('2026-12-15T09:00:00')
    await countDays(ledger, LEVEL_TARGET_DAYS)
    await countShare(ledger, 'u1')
    await evaluateLevel(ledger, now)
    const pending = ledger.eventsOf('level_pending_confirmation')[0]
    await confirmPending(ledger, pending!.ts, now)
    const live = intimacyProjection(ledger, now)
    const events = [...ledger.events]
    const replay = {
      eventsOf: (type: string) => events.filter(event => event.type === type),
    }
    expect(intimacyProjection(replay, now)).toEqual(live)
  })
})
