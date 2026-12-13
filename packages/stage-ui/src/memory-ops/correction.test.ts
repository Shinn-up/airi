import { describe, expect, it } from 'vitest'

import { consolidate } from './consolidation'
import { recall } from './recall'
import { MemoryOpsStore } from './store'
import { Clock, fixtures, HALF, newStorage, POLICY, stubExtractor } from './test-helpers'

// 移植自 airi-ops-demo tests/unit/test_correction.py（T08 纠正覆盖，P1-AC-13 / P1-CASE-09）
const OLD = '用户对芒果过敏'
const NEW = '用户对菠萝过敏'

/** D1 固化后的库：F01 芒果（饮食禁忌）、F02 蛋糕（重要日期） */
async function builtStore() {
  const clock = new Clock('2026-12-01T22:00:00')
  const storage = newStorage()
  const store = await MemoryOpsStore.open({ storage, clock })
  await consolidate(store, fixtures.D1, stubExtractor, POLICY)
  return { store, clock, storage }
}

describe('p1-CASE-09 纠正覆盖', () => {
  it('t11 纠正后新版本为准，修订日志留旧版内容与源轮次', async () => {
    const { store, clock } = await builtStore()
    clock.set('2026-12-04T09:00:00')
    const fact = await store.correct('F01', NEW, 't7', { keywords: ['菠萝', '过敏'] })
    expect(fact).not.toBeNull()
    const hits = recall(store, clock.now(), HALF)
    const byId = new Map(hits.map(h => [h.factId, h]))
    expect(byId.get('F01')!.content).toBe(NEW)
    expect(hits.some(h => h.content === OLD)).toBe(false)
    expect(byId.get('F01')!.sourceTurnIds).toContain('t7')
    const rev = store.facts.get('F01')!.revisions.at(-1)!
    expect(rev.content).toBe(OLD)
    expect(rev.sourceTurnIds).toContain('t1')
    const events = store.eventsOf('fact_corrected')
    expect(events.length).toBeGreaterThan(0)
    expect(events.at(-1)!.fact_id).toBe('F01')
    expect(events.at(-1)!.old_content).toBe(OLD)
  })

  it('t11 账本重放可复原纠正后的内容与修订', async () => {
    const { store, clock, storage } = await builtStore()
    clock.set('2026-12-04T09:00:00')
    await store.correct('F01', NEW, 't7', { keywords: ['菠萝', '过敏'] })
    const reloaded = await MemoryOpsStore.open({ storage, clock })
    expect(reloaded.facts.get('F01')!.content).toBe(NEW)
    expect(reloaded.facts.get('F01')!.revisions).toEqual(store.facts.get('F01')!.revisions)
    expect(reloaded.facts.get('F01')!.keywords).toEqual(['菠萝', '过敏'])
  })

  it('t11 固化遇到 corrects 候选走纠正、不另立新事实', async () => {
    const { store, clock } = await builtStore()
    clock.set('2026-12-04T22:00:00')
    const result = await consolidate(store, fixtures.D6, stubExtractor, POLICY)
    expect(result.corrected).toEqual(['F01'])
    expect(result.accepted).toEqual([])
    expect(store.facts.get('F01')!.content).toBe(NEW)
    const done = store.eventsOf('run_completed').at(-1)!
    expect(done.corrected).toEqual(['F01'])
  })

  it('t11 纠正目标不存在时记 skipped 原因而非崩溃', async () => {
    const clock = new Clock('2026-12-04T22:00:00')
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock })
    expect(await store.correct('F99', NEW, 't7')).toBeNull()
    const result = await consolidate(store, fixtures.D6, stubExtractor, POLICY)
    const reasons = result.skipped.map(([, reason]) => reason)
    expect(reasons).toContain('correct_target_missing')
  })
})
