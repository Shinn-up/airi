import type { Candidate, DayLog } from './types'

import { describe, expect, it } from 'vitest'

import { consolidate } from './consolidation'
import { MemoryOpsStore } from './store'
import { Clock, fixtures, newStorage, POLICY, stubExtractor } from './test-helpers'

// 移植自 airi-ops-demo tests/unit/test_consolidation.py（T18 近重复归并）。
// 合并判据从「类别 + 关键词交集」替换为「类别 + 内容字符 bigram Jaccard >= 0.6」。

function cand(content: string, keywords: string[], turn = 't9'): Candidate {
  return { content, category: '饮食禁忌', keywords, sourceTurnIds: [turn] }
}

function dayLog(date: string, candidates: Candidate[]): DayLog {
  return { date, turns: [], candidates }
}

/** D1 固化后的库：F01「用户对芒果过敏」（关键词含 过敏） */
async function builtStore() {
  const clock = new Clock('2026-12-01T22:00:00')
  const storage = newStorage()
  const store = await MemoryOpsStore.open({ storage, clock })
  await consolidate(store, fixtures.D1, stubExtractor, POLICY)
  return { store, clock }
}

describe('t14 T18 固化候选近重复归并', () => {
  it('同类别近重复内容按 bigram Jaccard 合并，不新建事实', async () => {
    const { store, clock } = await builtStore()
    clock.set('2026-12-02T22:00:00')
    // 与 F01 Jaccard=0.75，且与 F01 关键词无交集
    const result = await consolidate(store, dayLog('2026-12-02', [cand('用户对芒果过敏来着', ['花生'])]), stubExtractor, POLICY)
    expect(result.accepted).toEqual([])
    expect(result.merged).toEqual(['F01'])
    expect(store.facts.get('F01')!.content).toBe('用户对芒果过敏')
    expect(store.facts.get('F01')!.mentionCount).toBe(2)
    expect(store.facts.get('F01')!.sourceTurnIds).toContain('t9')
  })

  it('同类别但词集差异大的事实不误并（关键词交集不再触发合并）', async () => {
    const { store, clock } = await builtStore()
    clock.set('2026-12-02T22:00:00')
    const result = await consolidate(store, dayLog('2026-12-02', [cand('用户对花生严重过敏', ['花生', '过敏'], 't10')]), stubExtractor, POLICY)
    expect(result.merged).toEqual([])
    expect(result.accepted).toHaveLength(1)
    expect(store.facts.get(result.accepted[0]!)!.content).toBe('用户对花生严重过敏')
  })

  it('同一事实在一次 run 内被多次并可归因，重复计数进 run_completed', async () => {
    const { store, clock } = await builtStore()
    clock.set('2026-12-02T22:00:00')
    const result = await consolidate(store, dayLog('2026-12-02', [
      cand('用户对芒果过敏来着', ['花生'], 't9'),
      cand('用户对花生严重过敏', ['花生', '过敏'], 't10'),
      cand('用户对芒果过敏这件事', ['芒果', '过敏'], 't11'),
    ]), stubExtractor, POLICY)
    expect(result.accepted).toHaveLength(1)
    expect(result.merged).toHaveLength(2)
    const completed = store.eventsOf('run_completed').find(e => e.run_id === result.runId)!
    expect((completed.merged as string[]).filter(id => id === 'F01')).toHaveLength(2)
    expect(store.facts.get('F01')!.mentionCount).toBe(3)
  })
})
