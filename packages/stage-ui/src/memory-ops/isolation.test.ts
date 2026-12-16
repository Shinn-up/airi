import type { LedgerEvent } from './types'

import { prefixStorage } from 'unstorage'
import { describe, expect, it, vi } from 'vitest'

import { MemoryOpsStore } from './store'
import { Clock, newStorage } from './test-helpers'

// T26 两窗口两角色隔离（US-11 / AC-13，slice-07 node 级退化口径，卡片已声明）：
// ① persona 账本键空间互不读写；② open 只读不落键（激活卡不写 memory-ops 键）；
// ③ intimacy store 按 persona 键投影，跨 persona 动作不互覆盖（synced 缺席时 leader 路由不在 node 测，锁投影口径）。

const hoisted = vi.hoisted(() => {
  interface FakeLedger {
    events: LedgerEvent[]
    eventsOf: (type: string) => LedgerEvent[]
    event: (type: string, fields?: Record<string, unknown>) => Promise<LedgerEvent>
  }
  function makeLedger(): FakeLedger {
    const events: LedgerEvent[] = []
    return {
      events,
      eventsOf: (type: string) => events.filter(event => event.type === type),
      event: async (type: string, fields: Record<string, unknown> = {}) => {
        const entry: LedgerEvent = { ts: '2026-12-15T08:00:00.000Z', type, ...fields }
        events.push(entry)
        return entry
      },
    }
  }
  const ledgers: Record<string, FakeLedger> = { A: makeLedger(), B: makeLedger() }
  ledgers.B.events.push({ ts: '2026-12-10T00:00:00.000Z', type: 'intimacy_level_changed', from: 'L1', to: 'L3', source: 'manual' })
  return { ledgers }
})

vi.mock('./wiring', () => ({
  memoryOpsStoreFor: async (persona: string) => hoisted.ledgers[persona],
}))

describe('t26 persona 账本键空间隔离', () => {
  it('同库双 prefix：各自事件与回避清单互不可见，replay 仍隔离', async () => {
    const storage = newStorage()
    const clock = new Clock('2026-12-15T00:00:00.000Z')
    const storeA = await MemoryOpsStore.open({ storage: prefixStorage(storage, 'persona:A'), clock })
    const storeB = await MemoryOpsStore.open({ storage: prefixStorage(storage, 'persona:B'), clock })
    await storeA.event('day_counted', { date: '2026-12-15' })
    // A 写入即时可见于已打开的 B 与否：B 内存账本不得混入 A 的事件
    expect(storeB.ledger).toHaveLength(0)
    await storeB.event('avoidance_added', { topic: '猫', source_turn_id: 't1' })
    const reopenedA = await MemoryOpsStore.open({ storage: prefixStorage(storage, 'persona:A'), clock })
    expect(reopenedA.avoidance).toHaveLength(0)
    expect(reopenedA.ledger.map(event => event.type)).toEqual(['day_counted'])
    const reopenedB = await MemoryOpsStore.open({ storage: prefixStorage(storage, 'persona:B'), clock })
    expect(reopenedB.ledger).toHaveLength(1)
    expect(reopenedB.avoidance).toHaveLength(1)
  })

  it('open 只读：空 persona 装载后基库不新增任何键（AC-13 激活不写）', async () => {
    const storage = newStorage()
    const clock = new Clock('2026-12-15T00:00:00.000Z')
    await MemoryOpsStore.open({ storage: prefixStorage(storage, 'persona:A'), clock })
    expect(await storage.getKeys()).toHaveLength(0)
  })

  it('synced 投影按 persona 键互不覆盖：setLevel(A) 不动 B 的投影与账本', async () => {
    const { createPinia, setActivePinia } = await import('pinia')
    const { useIntimacyStore } = await import('../stores/intimacy')
    setActivePinia(createPinia())
    const store = useIntimacyStore()

    await store.refresh('A')
    await store.refresh('B')
    expect(store.projections.A?.level).toBe('L1')
    expect(store.projections.B?.level).toBe('L3')

    await store.setLevel('A', 'L3')
    expect(store.projections.A?.level).toBe('L3')
    expect(store.projections.B?.level).toBe('L3')
    expect(hoisted.ledgers.B.events.filter(event => event.type === 'intimacy_level_changed')).toHaveLength(1)
    expect(hoisted.ledgers.A.events.some(event => event.type === 'intimacy_level_changed')).toBe(true)
  })
})
