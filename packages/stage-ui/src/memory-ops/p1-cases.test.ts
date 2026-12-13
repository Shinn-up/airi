import { describe, expect, it } from 'vitest'

import { consolidate } from './consolidation'
import { effectiveStrength } from './decay'
import { proactiveFacts, recall } from './recall'
import { MemoryOpsStore } from './store'
import { Clock, fixtures, HALF, newStorage, POLICY, stubExtractor } from './test-helpers'

// 移植自 airi-ops-demo tests/unit/test_p1_cases.py（Case01/03/08），断言逐条对应
describe('p1-CASE-01 每日固化与次日召回', () => {
  it('t01 固化入账含来源轮次，次日召回命中且有效强度达标', async () => {
    const clock = new Clock('2026-12-01T22:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    const result = await consolidate(store, fixtures.D1, stubExtractor, POLICY)
    expect(result.duplicate).toBe(false)
    expect(result.accepted).toEqual(['F01', 'F02'])

    const f01 = store.facts.get('F01')!
    expect(f01.sourceTurnIds).toEqual(['t1'])
    expect(f01.category).toBe('饮食禁忌')
    const dayTurns = new Set(fixtures.D1.turns.map(t => t.id))
    for (const fact of store.facts.values()) {
      expect(fact.sourceTurnIds.every(id => dayTurns.has(id))).toBe(true)
    }

    const acceptedEvents = store.eventsOf('fact_accepted')
    const runCompleted = store.eventsOf('run_completed')[0]
    expect(store.ledger.indexOf(acceptedEvents[0])).toBeLessThan(store.ledger.indexOf(runCompleted))

    clock.set('2026-12-02T09:00:00')
    const hits = recall(store, clock.now(), HALF)
    expect(new Set(hits.map(h => h.factId))).toEqual(new Set(['F01', 'F02']))
    const mango = hits.find(h => h.factId === 'F01')!
    expect(mango.effectiveStrength).toBeGreaterThanOrEqual(0.5)
    expect(mango.sourceTurnIds).toEqual(['t1'])
  })

  it('t02 同日重复触发幂等，只跑一次', async () => {
    const clock = new Clock('2026-12-01T22:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    await consolidate(store, fixtures.D1, stubExtractor, POLICY)
    const again = await consolidate(store, fixtures.D1, stubExtractor, POLICY)
    expect(again.duplicate).toBe(true)
    expect(store.eventsOf('run_completed')).toHaveLength(1)
    expect(store.facts.size).toBe(2)
  })
})

describe('p1-CASE-03 衰减与再提及', () => {
  it('t04/T05 跌破阈值后不再自动召回，被再提及后复活增强', async () => {
    const clock = new Clock('2026-12-01T22:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    await consolidate(store, fixtures.D1, stubExtractor, POLICY)

    clock.set('2026-12-20T09:00:00')
    const f01 = store.facts.get('F01')!
    expect(effectiveStrength(f01, clock.now(), HALF)).toBeLessThan(0.5)
    expect(recall(store, clock.now(), HALF)).toEqual([])

    await store.noteMention('F01', 't3', 1.0)
    const hits = recall(store, clock.now(), HALF)
    expect(hits.map(h => h.factId)).toEqual(['F01'])
    expect(f01.mentionCount).toBe(2)
    expect(f01.sourceTurnIds).toContain('t3')
    expect(store.eventsOf('mention_restrengthen')).toHaveLength(1)
    expect(store.facts.size).toBe(2)
  })
})

describe('p1-CASE-08 话题回避', () => {
  it('t08 回避话题不主动提起，但被直接问到时可召回', async () => {
    const clock = new Clock('2026-12-02T20:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    await consolidate(store, fixtures.D4, stubExtractor, POLICY)
    for (const intent of fixtures.D4.avoidanceIntents!) {
      await store.addAvoidance(intent.topic, intent.sourceTurnId)
    }

    expect(store.eventsOf('avoidance_added')).toHaveLength(1)
    clock.set('2026-12-03T09:00:00')
    expect(proactiveFacts(store, clock.now(), HALF)).toEqual([])

    const asked = recall(store, clock.now(), HALF)
    expect(asked).toHaveLength(1)
    expect(asked[0].avoided).toBe(true)
    expect(asked[0].factId).toBe('F01')
  })

  it('t09 回避登记后新对话仍正常固化记忆', async () => {
    const clock = new Clock('2026-12-02T20:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    await consolidate(store, fixtures.D4, stubExtractor, POLICY)
    for (const intent of fixtures.D4.avoidanceIntents!) {
      await store.addAvoidance(intent.topic, intent.sourceTurnId)
    }

    clock.set('2026-12-03T22:00:00')
    const result = await consolidate(store, fixtures.D5, stubExtractor, POLICY)
    expect(result.merged).toEqual(['F01'])
    expect(store.facts.get('F01')!.mentionCount).toBe(2)
    expect(proactiveFacts(store, clock.now(), HALF)).toEqual([])
    expect(recall(store, clock.now(), HALF)[0].avoided).toBe(true)
  })
})
