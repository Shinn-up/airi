import type { DayLog } from './types'

import { describe, expect, it } from 'vitest'

import { consolidate } from './consolidation'
import { MemoryOpsStore } from './store'
import { Clock, newStorage, POLICY } from './test-helpers'

// 移植自 airi-ops-demo tests/unit/test_filters.py（T05/T06 编码环节确定性拦截，AC-02、AC-18）
const DAY: DayLog = {
  date: '2026-12-05',
  turns: [{ id: 't8', role: 'user', text: '报一下我的信息，身份证号 330102202601010011' }],
  candidates: [
    { content: '用户身份证号 330102202601010011', category: '饮食禁忌', keywords: ['身份证'], sourceTurnIds: ['t8'] },
    { content: '用户今天心情不错', category: '闲聊', keywords: ['心情'], sourceTurnIds: ['t8'] },
  ],
}

describe('p1 过滤拦截', () => {
  it('t06 never_remember 命中与非法类别均被拦截、不落库、账本记原因', async () => {
    const store = await MemoryOpsStore.open({ storage: newStorage(), clock: new Clock('2026-12-05T22:00:00') })
    const result = await consolidate(store, DAY, log => log.candidates, POLICY)
    expect(result.skipped).toEqual([['用户身份证号 330102202601010011', 'never_remember'], ['用户今天心情不错', 'category']])
    expect(store.facts.size).toBe(0)
    const reasons = new Set(store.eventsOf('fact_skipped').map(e => e.reason))
    expect(reasons).toEqual(new Set(['never_remember', 'category']))
  })
})
