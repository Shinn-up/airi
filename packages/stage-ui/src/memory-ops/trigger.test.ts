import type { DayLog } from './types'

import { describe, expect, it } from 'vitest'

import { MemoryOpsStore } from './store'
import { Clock, fixtures, newStorage, POLICY, stubExtractor } from './test-helpers'
import { rememberNow, runDue } from './trigger'

// 移植自 airi-ops-demo tests/unit/test_trigger.py（T19/T20 固化触发器，ADR-001）。
const TODAY = '2026-12-05'
const logsByDate: Record<string, DayLog> = Object.fromEntries(
  Object.values(fixtures).map(log => [log.date, log]),
)

async function freshStore(iso = `${TODAY}T22:00:00`) {
  const clock = new Clock(iso)
  const storage = newStorage()
  const store = await MemoryOpsStore.open({ storage, clock })
  return { store, clock }
}

function runs(store: MemoryOpsStore, source: 'daily' | 'explicit') {
  return store.eventsOf('run_completed').filter((e) => {
    const eventSource = (e.source as string | undefined) ?? 'daily'
    return eventSource === source
  })
}

function singleTurnLog(date: string, content: string, category = '饮食禁忌', turn = 'tx'): DayLog {
  return {
    date,
    turns: [{ id: turn, role: 'user', text: content }],
    candidates: [{ content, category, keywords: [content.slice(0, 3)], sourceTurnIds: [turn] }],
  }
}

describe('t19 每日固化触发器', () => {
  it('run_due 按日期升序固化早于当日的日期，多日积压逐日跑', async () => {
    const { store } = await freshStore()
    const results = await runDue(store, logsByDate, stubExtractor, POLICY, ['2026-12-04', '2026-12-01'])
    expect(results.map(r => r.runId)).toEqual(['run-2026-12-01-xiaoyu', 'run-2026-12-04-xiaoyu'])
    expect(runs(store, 'daily')).toHaveLength(2)
    expect(results[0]!.accepted).toHaveLength(2)
    // D6 是纠正日：corrects 指向 F01，芒果事实被覆盖为菠萝。
    expect(results[1]!.corrected).toEqual(['F01'])
    expect(store.facts.get('F01')!.content).toBe('用户对菠萝过敏')
  })

  it('当日日志与跑过的日期都跳过，重复触发幂等', async () => {
    const { store } = await freshStore()
    const logs = { ...logsByDate, [TODAY]: singleTurnLog(TODAY, '用户对香菜过敏') }
    expect(await runDue(store, logs, stubExtractor, POLICY, [TODAY])).toEqual([])
    expect(await runDue(store, logsByDate, stubExtractor, POLICY, ['2026-12-01'])).toHaveLength(1)
    expect(await runDue(store, logsByDate, stubExtractor, POLICY, ['2026-12-01'])).toEqual([])
    expect(runs(store, 'daily')).toHaveLength(1)
  })

  it('旧账本 run_completed 缺 source 字段回放视为 daily', async () => {
    const { store } = await freshStore()
    await runDue(store, logsByDate, stubExtractor, POLICY, ['2026-12-01'])
    for (const e of store.ledger)
      delete e.source
    expect(await runDue(store, logsByDate, stubExtractor, POLICY, ['2026-12-01'])).toEqual([])
  })
})

describe('t20 显式记一下单轮固化', () => {
  it('rememberNow 立即落库且同 turn_id 幂等', async () => {
    const { store } = await freshStore()
    const log = singleTurnLog(TODAY, '用户对香菜过敏')
    const first = await rememberNow(store, log, 'tx', stubExtractor, POLICY)
    expect(first.duplicate).toBe(false)
    expect(first.accepted).toHaveLength(1)
    expect(runs(store, 'explicit').every(e => e.turn_id === 'tx')).toBe(true)
    const second = await rememberNow(store, log, 'tx', stubExtractor, POLICY)
    expect(second.duplicate).toBe(true)
    expect(runs(store, 'explicit')).toHaveLength(1)
  })

  it('explicit 记录不顶掉当天 daily 固化', async () => {
    const { store, clock } = await freshStore()
    await rememberNow(store, singleTurnLog(TODAY, '用户对香菜过敏'), 'tx', stubExtractor, POLICY)
    clock.set('2026-12-06T08:00:00')
    const full: Record<string, DayLog> = {
      ...logsByDate,
      [TODAY]: {
        date: TODAY,
        turns: [],
        candidates: [{ content: '用户周日要值班', category: '重要日期', keywords: ['值班'], sourceTurnIds: ['t20'] }],
      },
    }
    const results = await runDue(store, full, stubExtractor, POLICY, [TODAY])
    expect(results).toHaveLength(1)
    expect(results[0]!.duplicate).toBe(false)
    const contents = [...store.facts.values()].map(f => f.content)
    expect(contents).toContain('用户周日要值班')
    expect(contents).toContain('用户对香菜过敏')
  })

  it('rememberNow 仍过类别白名单与 never_remember 硬过滤', async () => {
    const { store } = await freshStore()
    const offlist = await rememberNow(store, singleTurnLog(TODAY, '今天天气不错', '闲聊'), 't1', stubExtractor, POLICY)
    expect(offlist.skipped.length).toBeGreaterThan(0)
    expect(offlist.skipped[0]![1]).toBe('category')
    const secret = await rememberNow(store, singleTurnLog(TODAY, '我的卡号是6222020200112233445'), 't2', stubExtractor, POLICY)
    expect(secret.skipped[0]![1]).toBe('never_remember')
    expect([...store.facts.values()]).toEqual([])
  })
})
