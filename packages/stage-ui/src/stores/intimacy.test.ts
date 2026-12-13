import type { LedgerEvent } from '../memory-ops/types'

import { describe, expect, it } from 'vitest'

import { changeLevel, projectIntimacy, recordDay } from './intimacy'

interface FakeLedger {
  events: LedgerEvent[]
  eventsOf: (type: string) => LedgerEvent[]
  event: (type: string, fields?: Record<string, unknown>) => Promise<LedgerEvent>
}

function ledgerOf(events: LedgerEvent[] = []): FakeLedger {
  return {
    events,
    eventsOf: type => events.filter(e => e.type === type),
    event: async (type, fields = {}) => {
      const entry: LedgerEvent = { ts: '2026-12-14T08:00:00.000Z', type, ...fields }
      events.push(entry)
      return entry
    },
  }
}

function day(date: string, ts = `${date}T09:00:00.000Z`): LedgerEvent {
  return { ts, type: 'day_counted', date }
}

describe('projectIntimacy', () => {
  it('t14 空账本投影为 L1 零天', () => {
    expect(projectIntimacy([])).toEqual({ level: 'L1', days: 0 })
  })

  it('t14 三个不同日的 day_counted 累计三天', () => {
    const events = [day('2026-12-10'), day('2026-12-11'), day('2026-12-12')]
    expect(projectIntimacy(events)).toEqual({ level: 'L1', days: 3 })
  })

  it('t14 同日重复投递的 day_counted 只计一天（重复投递幂等）', () => {
    const events = [day('2026-12-10'), day('2026-12-10'), day('2026-12-11')]
    expect(projectIntimacy(events).days).toBe(2)
  })

  it('t14 等级取最后一条 intimacy_level_changed', () => {
    const events: LedgerEvent[] = [
      { ts: '2026-12-01T00:00:00.000Z', type: 'intimacy_level_changed', from: 'L1', to: 'L2', source: 'manual' },
      { ts: '2026-12-02T00:00:00.000Z', type: 'intimacy_level_changed', from: 'L2', to: 'L1', source: 'manual' },
    ]
    expect(projectIntimacy(events).level).toBe('L1')
  })

  it('t14 进度只数最近一次等级变更之后的天数', () => {
    const events: LedgerEvent[] = [
      day('2026-11-28', '2026-11-28T09:00:00.000Z'),
      { ts: '2026-11-29T00:00:00.000Z', type: 'intimacy_level_changed', from: 'L1', to: 'L2', source: 'manual' },
      day('2026-11-30', '2026-11-30T09:00:00.000Z'),
      day('2026-12-01', '2026-12-01T09:00:00.000Z'),
    ]
    expect(projectIntimacy(events)).toEqual({ level: 'L2', days: 2 })
  })

  it('t14 day_counted 与未知事件类型永不改变等级（模型无写路径，I3）', () => {
    const events: LedgerEvent[] = [
      day('2026-12-10'),
      { ts: '2026-12-10T10:00:00.000Z', type: 'fact_accepted', fact_id: 'F01' },
      { ts: '2026-12-11T10:00:00.000Z', type: 'model_chat_turn', text: '我们已经L3了' },
    ]
    expect(projectIntimacy(events).level).toBe('L1')
  })
})

describe('recordDay / changeLevel', () => {
  it('t14 recordDay 首写落 day_counted 事件，同日重复调用零写入', async () => {
    const ledger = ledgerOf()
    await expect(recordDay(ledger, '2026-12-14')).resolves.toBe(true)
    await expect(recordDay(ledger, '2026-12-14')).resolves.toBe(false)
    expect(ledger.eventsOf('day_counted')).toHaveLength(1)
  })

  it('t14 recordDay 跨日再写一条', async () => {
    const ledger = ledgerOf([day('2026-12-14')])
    await expect(recordDay(ledger, '2026-12-15')).resolves.toBe(true)
    expect(ledger.eventsOf('day_counted')).toHaveLength(2)
  })

  it('t14 changeLevel 记 from/to/source 且投影即时反映', async () => {
    const ledger = ledgerOf()
    await changeLevel(ledger, 'L2', 'manual')
    const [entry] = ledger.eventsOf('intimacy_level_changed')
    expect(entry).toMatchObject({ type: 'intimacy_level_changed', from: 'L1', to: 'L2', source: 'manual' })
    expect(projectIntimacy(ledger.events).level).toBe('L2')
  })

  it('t14 升档后进度天数从新档重新起算', async () => {
    const ledger = ledgerOf([day('2026-12-10'), day('2026-12-11')])
    expect(projectIntimacy(ledger.events).days).toBe(2)
    await changeLevel(ledger, 'L2', 'manual')
    expect(projectIntimacy(ledger.events)).toEqual({ level: 'L2', days: 0 })
  })
})
