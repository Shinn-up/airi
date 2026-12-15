import type { LedgerEvent } from '../memory-ops/types'

import { format } from 'date-fns'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { filterByTier } from '../memory-ops/gating'
import { changeLevel, projectIntimacy, recordDay, useIntimacyStore } from './intimacy'

// 账本缝替身：intimacy store 经 memoryOpsStoreFor 取共享 MemoryOpsStore 实例，node 项目里换内存假账本。
const hoisted = vi.hoisted(() => {
  const events: LedgerEvent[] = []
  return {
    events,
    ledger: {
      event: async (type: string, fields: Record<string, unknown> = {}) => {
        const entry: LedgerEvent = { ts: '2026-12-14T08:00:00.000Z', type, ...fields }
        events.push(entry)
        return entry
      },
      eventsOf: (type: string) => events.filter(event => event.type === type),
    },
    state: { available: true },
  }
})

vi.mock('../memory-ops/wiring', () => ({
  memoryOpsStoreFor: async () => hoisted.state.available ? hoisted.ledger : undefined,
}))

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

// synced 插件在 node 项目缺席，synced 选项惰性：直测状态机；跨窗口同步归浏览器冒烟与 P2 回归。
describe('useIntimacyStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    hoisted.events.length = 0
    hoisted.state.available = true
  })

  it('t14 countDay 落账本并即时投影，同日重复调用零写入', async () => {
    const store = useIntimacyStore()
    await expect(store.countDay('default')).resolves.toBe(true)
    await expect(store.countDay('default')).resolves.toBe(false)
    expect(hoisted.events.filter(event => event.type === 'day_counted')).toHaveLength(1)
    expect(hoisted.events[0].date).toBe(format(new Date(), 'yyyy-MM-dd'))
    expect(store.projections.default).toEqual({ days: 1, level: 'L1', pending: null, shares: 0 })
  })

  it('t14 setLevel 落 from/to/manual 事件且投影即时生效（AC-16 的 store 半句）', async () => {
    const store = useIntimacyStore()
    await store.setLevel('default', 'L3')
    const [entry] = hoisted.events.filter(event => event.type === 'intimacy_level_changed')
    expect(entry).toMatchObject({ from: 'L1', source: 'manual', to: 'L3' })
    expect(store.projections.default.level).toBe('L3')
    await store.setLevel('default', 'L1')
    expect(store.projections.default.level).toBe('L1')
  })

  it('t14 refresh 从既有事件重建投影且不追加事件', async () => {
    hoisted.events.push(
      { ts: '2026-11-29T00:00:00.000Z', type: 'intimacy_level_changed', from: 'L1', to: 'L2', source: 'manual' },
      { ts: '2026-11-30T09:00:00.000Z', type: 'day_counted', date: '2026-11-30' },
    )
    const store = useIntimacyStore()
    await store.refresh('default')
    await store.refresh('default')
    expect(store.projections.default).toEqual({ days: 1, level: 'L2', pending: null, shares: 0 })
    expect(hoisted.events).toHaveLength(2)
  })

  it('t14 档位过滤缝：setLevel 后下一步 refresh×filterByTier 拿到收缩/扩张清单', async () => {
    const tools = [
      { function: { name: 'personalMemory_search' } },
      { function: { name: 'memory.write' } },
      { function: { name: 'web_search' } },
    ]
    const store = useIntimacyStore()
    await store.refresh('default')
    const atL1 = filterByTier(tools, store.projections.default?.level ?? 'L1')
    expect(atL1.map(tool => tool.function?.name)).toEqual(['personalMemory_search', 'web_search'])
    await store.setLevel('default', 'L3')
    await store.refresh('default')
    expect(store.projections.default?.level).toBe('L3')
    const atL3 = filterByTier(tools, store.projections.default?.level ?? 'L1')
    expect(atL3.map(tool => tool.function?.name)).toContain('memory.write')
  })

  it('t14 账本不可用时 countDay 返回 false 且不抛（发送路径不受牵连）', async () => {
    hoisted.state.available = false
    const store = useIntimacyStore()
    await expect(store.countDay('default')).resolves.toBe(false)
  })
})

// t13（slice-06）：私事计数、pending 产消与双重确认的 store 门面。
describe('useIntimacyStore 双重确认（t13）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    hoisted.events.length = 0
    hoisted.state.available = true
  })

  it('countShare 落账本且同 turnId 幂等，投影即时反映', async () => {
    const store = useIntimacyStore()
    await expect(store.countShare('default', 'u1')).resolves.toBe(true)
    await expect(store.countShare('default', 'u1')).resolves.toBe(false)
    expect(hoisted.events.filter(event => event.type === 'private_share_counted')).toHaveLength(1)
    expect(store.projections.default.shares).toBe(1)
  })

  it('私事达阈值自动产 pending，确认前等级不变（AC-06）', async () => {
    const store = useIntimacyStore()
    await store.countShare('default', 'u1')
    await store.countShare('default', 'u2')
    expect(store.projections.default.pending).toBeNull()
    await store.countShare('default', 'u3')
    expect(store.projections.default.pending).toMatchObject({ to: 'L2' })
    expect(store.projections.default.level).toBe('L1')
  })

  it('confirmLevel 落 confirmed 等级事件并清 pending', async () => {
    const store = useIntimacyStore()
    for (const turnId of ['u1', 'u2', 'u3'])
      await store.countShare('default', turnId)
    await store.confirmLevel('default')
    const [entry] = hoisted.events.filter(event => event.type === 'intimacy_level_changed')
    expect(entry).toMatchObject({ from: 'L1', source: 'confirmed', to: 'L2' })
    expect(store.projections.default.level).toBe('L2')
    expect(store.projections.default.pending).toBeNull()
    // 重复确认幂等（AC-06 确认后无第二事件）
    await store.confirmLevel('default')
    expect(hoisted.events.filter(event => event.type === 'intimacy_level_changed')).toHaveLength(1)
  })

  it('dismissPending 驳回后等级不动、pending 清除', async () => {
    const store = useIntimacyStore()
    for (const turnId of ['u1', 'u2', 'u3'])
      await store.countShare('default', turnId)
    await store.dismissPending('default')
    expect(store.projections.default.level).toBe('L1')
    expect(store.projections.default.pending).toBeNull()
    expect(hoisted.events.some(event => event.type === 'intimacy_level_changed')).toBe(false)
  })

  it('账本不可用时 countShare 返回 false 且不抛（background send 不受牵连）', async () => {
    hoisted.state.available = false
    const store = useIntimacyStore()
    await expect(store.countShare('default', 'u1')).resolves.toBe(false)
  })
})
