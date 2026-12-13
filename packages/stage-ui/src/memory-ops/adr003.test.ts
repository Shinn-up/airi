import type { Fact } from './types'

import { describe, expect, it } from 'vitest'

import { consolidate } from './consolidation'
import { recall, search } from './recall'
import { MemoryOpsStore } from './store'
import { Clock, EMPTY_DAY, fixtures, HALF, kPressureDay, newStorage, POLICY, stubExtractor } from './test-helpers'

// 移植自 airi-ops-demo tests/unit/test_p1_adr003.py（Case10/11/16），断言逐条对应

function rows(table: Map<string, Fact>) {
  const out: Record<string, [string, number, number, string[]]> = {}
  for (const [k, f] of [...table.entries()].sort()) {
    out[k] = [f.content, f.strength, f.mentionCount, f.sourceTurnIds]
  }
  return out
}

function state(store: MemoryOpsStore) {
  return {
    facts: rows(store.facts),
    cold: rows(store.cold),
    avoidance: store.avoidance.map(a => [a.topic, a.sourceTurnId]),
    removed: [...store.removed.keys()].sort(),
  }
}

/** 只复制账本分段、不带快照 → 逼出全量重放路径 */
async function copyLedgerOnly(source: ReturnType<typeof newStorage>, target: ReturnType<typeof newStorage>) {
  for (const key of await source.getKeys()) {
    if (key.startsWith('ledger:'))
      await target.setItem(key, await source.getItem(key))
  }
}

describe('p1-CASE-10 冷热 sweep 归档与复活', () => {
  it('t06 归档先写账本再落冷层，召回为空且重跑幂等', async () => {
    const clock = new Clock('2026-12-01T22:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    await consolidate(store, d1Day(), stubExtractor, POLICY)

    clock.set('2027-01-20T22:00:00')
    const result = await consolidate(store, EMPTY_DAY, stubExtractor, POLICY)
    expect(result.archived).toEqual(['F01', 'F02'])
    expect([...store.cold.keys()].sort()).toEqual(['F01', 'F02'])
    expect(store.facts.size).toBe(0)
    expect(store.cold.get('F01')!.sourceTurnIds).toEqual(['t1'])

    const archivedEvents = store.eventsOf('fact_archived')
    const completed = store.eventsOf('run_completed').at(-1)!
    expect(archivedEvents).toHaveLength(2)
    expect(store.ledger.indexOf(archivedEvents[0])).toBeLessThan(store.ledger.indexOf(completed))
    expect(recall(store, clock.now(), HALF)).toEqual([])

    const again = await consolidate(store, EMPTY_DAY, stubExtractor, POLICY)
    expect(again.duplicate).toBe(true)
    expect(store.eventsOf('fact_archived')).toHaveLength(2)
  })

  it('t07 冷层事实被再提及后复活回热层', async () => {
    const clock = new Clock('2026-12-01T22:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    await consolidate(store, d1Day(), stubExtractor, POLICY)

    clock.set('2027-01-20T22:00:00')
    await consolidate(store, EMPTY_DAY, stubExtractor, POLICY)
    await store.noteMention('F01', 't7', 1.0)

    expect(store.facts.has('F01')).toBe(true)
    expect(store.cold.has('F01')).toBe(false)
    expect(store.cold.has('F02')).toBe(true)
    const event = store.eventsOf('mention_restrengthen').at(-1)!
    expect(event.revived).toBe(true)
    expect(store.facts.get('F01')!.mentionCount).toBe(2)
    expect(store.facts.get('F01')!.strength).toBeCloseTo(1.2, 6)
    expect(store.facts.get('F01')!.sourceTurnIds).toContain('t7')
    expect(recall(store, clock.now(), HALF).map(h => h.factId)).toEqual(['F01'])
  })
})

describe('p1-CASE-11 top-K 召回与全库 search', () => {
  it('t10 召回截断到 20 条，search 补位命中未入 top-K 的热层事实', async () => {
    const clock = new Clock('2026-12-01T22:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    const result = await consolidate(store, kPressureDay(), stubExtractor, POLICY)
    expect(result.accepted).toHaveLength(25)

    const hits = recall(store, clock.now(), HALF)
    expect(hits).toHaveLength(20)
    const ids = new Set(hits.map(h => h.factId))
    expect(ids.has('F01')).toBe(true)
    expect(ids.has('F21')).toBe(false)

    const found = search(store, 'kw21 是什么', clock.now(), HALF)
    expect(found.map(h => h.factId)).toEqual(['F21'])
    expect(found[0].tier).toBe('hot')
  })

  it('t10 归档后 search 仍可命中冷层，tier 标记为 cold', async () => {
    const clock = new Clock('2026-12-01T22:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    await consolidate(store, kPressureDay(), stubExtractor, POLICY)

    clock.set('2027-01-20T22:00:00')
    await consolidate(store, EMPTY_DAY, stubExtractor, POLICY)
    expect(recall(store, clock.now(), HALF)).toEqual([])
    const found = search(store, 'kw21', clock.now(), HALF)
    expect(found.map(h => h.factId)).toEqual(['F21'])
    expect(found[0].tier).toBe('cold')
  })
})

describe('p1-CASE-16 快照重放与隐私墓碑', () => {
  it('t14 快照+尾账重放与全量重放状态一致', async () => {
    const clock = new Clock('2026-12-01T22:00:00')
    const storage = newStorage()
    const store = await MemoryOpsStore.open({ storage, clock })
    await consolidate(store, d1Day(), stubExtractor, POLICY)
    clock.set('2027-01-20T22:00:00')
    await consolidate(store, EMPTY_DAY, stubExtractor, POLICY)
    await store.noteMention('F01', 't7', 1.0)
    await store.addAvoidance('前任', 't4')
    await store.writeSnapshot()
    clock.set('2027-01-21T22:00:00')
    await consolidate(store, mangoMergeDay(), stubExtractor, POLICY)

    const expected = state(store)
    const reloaded = await MemoryOpsStore.open({ storage, clock })
    expect(state(reloaded)).toEqual(expected)

    const replayStorage = newStorage()
    await copyLedgerOnly(storage, replayStorage)
    const fullReplay = await MemoryOpsStore.open({ storage: replayStorage, clock })
    expect(state(fullReplay)).toEqual(expected)
  })

  it('t14 删除跨分段生效为墓碑，且编号不复用', async () => {
    const clock = new Clock('2026-12-01T22:00:00')
    const storage = newStorage()
    const store = await MemoryOpsStore.open({ storage, clock })
    await consolidate(store, d1Day(), stubExtractor, POLICY)
    clock.set('2027-01-20T22:00:00')
    await consolidate(store, EMPTY_DAY, stubExtractor, POLICY)
    await store.noteMention('F01', 't7', 1.0)
    await store.addAvoidance('前任', 't4')
    await store.writeSnapshot()
    clock.set('2027-01-21T22:00:00')
    await consolidate(store, mangoMergeDay(), stubExtractor, POLICY)

    await store.remove(['F02'])
    expect(store.cold.has('F02')).toBe(false)
    expect(store.removed.has('F02')).toBe(true)

    const reloaded = await MemoryOpsStore.open({ storage, clock })
    expect(reloaded.facts.has('F02')).toBe(false)
    expect(reloaded.cold.has('F02')).toBe(false)
    expect(reloaded.removed.has('F02')).toBe(true)

    const result = await consolidate(store, pineappleDay(), stubExtractor, POLICY)
    expect(result.accepted).toEqual(['F03'])
    const again = await MemoryOpsStore.open({ storage, clock })
    expect(again.facts.has('F02')).toBe(false)
    expect(again.cold.has('F02')).toBe(false)
  })
})

// —— 局部夹具 ——
function d1Day() {
  return structuredClone(fixtures.D1)
}

function mangoMergeDay() {
  return {
    date: '2027-01-21',
    turns: [{ id: 't8', role: 'user', text: '又想起芒果了' }],
    candidates: [{ content: '用户对芒果过敏', category: '饮食禁忌', keywords: ['芒果', '过敏'], sourceTurnIds: ['t8'] }],
  }
}

function pineappleDay() {
  return {
    date: '2027-01-22',
    turns: [{ id: 't9', role: 'user', text: '我对菠萝过敏' }],
    candidates: [{ content: '用户对菠萝过敏', category: '饮食禁忌', keywords: ['菠萝'], sourceTurnIds: ['t9'] }],
  }
}
