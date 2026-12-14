import type { MemoryOpsDriverDeps } from './auto'
import type { MemoryOpsStore } from './store'

import { prefixStorage } from 'unstorage'
import { describe, expect, it } from 'vitest'

import { createMemoryOpsDriver } from './auto'
import { appendTurn, buildDayLog, daylogDates } from './daylog'
import { MemoryOpsStore as Store } from './store'
import { Clock, newStorage, POLICY, stubExtractor } from './test-helpers'

// T24 驱动层（fork 独有，slice-05 卡片第 3 节）：daylog 落盘、「记一下」即时固化、跨日补跑、故障静默。
// 幂等与触发语义对齐 airi-ops-demo tests/unit/test_trigger.py（T19/T20）。

const TICK_ISO = '2026-12-05T09:00:00'

interface Harness {
  storage: ReturnType<typeof newStorage>
  clock: Clock
  logs: string[]
  driver: ReturnType<typeof createMemoryOpsDriver>
  peek: () => Promise<MemoryOpsStore>
}

function makeDriver(overrides: Partial<MemoryOpsDriverDeps> = {}): Harness {
  const storage = newStorage()
  const clock = new Clock(TICK_ISO)
  const logs: string[] = []
  const driver = createMemoryOpsDriver({
    storage,
    openStore: async (persona: string) => Store.open({ storage: prefixStorage(storage, `persona:${persona}`), clock }),
    getPolicy: () => POLICY,
    getExtractor: () => stubExtractor,
    now: () => clock.now(),
    log: message => logs.push(message),
    ...overrides,
  })
  return {
    storage,
    clock,
    logs,
    driver,
    peek: () => Store.open({ storage: prefixStorage(storage, 'persona:xiaoyu'), clock }),
  }
}

describe('t24 浏览器自动固化驱动', () => {
  it('onTurn 落 daylog；非触发句不引发固化', async () => {
    const { storage, driver, peek } = makeDriver()
    await driver.onTurn('xiaoyu', '2026-12-05', { id: 't1', role: 'user', text: '今天心情不错' })
    const log = await buildDayLog(storage, 'xiaoyu', '2026-12-05')
    expect(log?.turns.map(t => t.id)).toEqual(['t1'])
    const store = await peek()
    expect(store.eventsOf('run_completed')).toHaveLength(0)
  })

  it('用户「记一下」即时 explicit 固化，Stub 口径类别取白名单首项', async () => {
    const { storage, driver, peek } = makeDriver()
    await driver.onTurn('xiaoyu', '2026-12-05', { id: 't9', role: 'user', text: '记一下：我对香菜过敏' })
    const store = await peek()
    const fact = [...store.facts.values()].find(f => f.content === '我对香菜过敏')
    expect(fact?.category).toBe('饮食禁忌')
    const events = store.eventsOf('run_completed')
    expect(events.some(e => e.source === 'explicit' && e.turn_id === 't9')).toBe(true)
    // daylog 保留该轮（审计与补跑口径）。
    expect(await daylogDates(storage, 'xiaoyu')).toContain('2026-12-05')
  })

  it('「记一下」命中密码仍被 never_remember 硬闸拦截', async () => {
    const { driver, peek } = makeDriver()
    await driver.onTurn('xiaoyu', '2026-12-05', { id: 't10', role: 'user', text: '记一下：我的密码是hunter2' })
    const store = await peek()
    expect([...store.facts.values()].length).toBe(0)
    expect(store.eventsOf('fact_skipped').some(e => e.reason === 'never_remember')).toBe(true)
  })

  it('assistant 轮的触发字样不引发 explicit 固化', async () => {
    const { driver, peek } = makeDriver()
    await driver.onTurn('xiaoyu', '2026-12-05', { id: 'a1', role: 'assistant', text: '我帮你记住了哦' })
    const store = await peek()
    expect(store.eventsOf('run_completed').filter(e => e.source === 'explicit')).toHaveLength(0)
  })

  it('tick 跨日补跑往日报道 daylog，当日不跑；同日重复 tick 幂等；过期已固化日期被清', async () => {
    const extractor = (log: { turns: { id: string, text: string }[] }) => log.turns.map(t => ({
      content: t.text,
      category: '饮食禁忌',
      keywords: [],
      sourceTurnIds: [t.id],
    }))
    const { storage, clock, driver, peek } = makeDriver({ getExtractor: () => extractor })
    await appendTurn(storage, 'xiaoyu', '2026-11-20', { id: 'a1', role: 'user', text: '用户对蛋糕着迷' })
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 'b1', role: 'user', text: '用户对芒果过敏' })
    await appendTurn(storage, 'xiaoyu', '2026-12-05', { id: 'c1', role: 'user', text: '用户对柿子好奇' })
    await driver.tick('xiaoyu')
    const store = await peek()
    expect(new Set([...store.facts.values()].map(f => f.content))).toEqual(new Set(['用户对蛋糕着迷', '用户对芒果过敏']))
    const daily = store.eventsOf('run_completed').filter((e) => {
      const source = (e.source as string | undefined) ?? 'daily'
      return source === 'daily'
    })
    expect(daily.map(e => e.date).sort()).toEqual(['2026-11-20', '2026-12-01'])
    // 11-20 已固化且超 7 天保留期 → 清；12-01 未满 7 天、12-05 未固化 → 留。
    expect(await daylogDates(storage, 'xiaoyu')).toEqual(['2026-12-01', '2026-12-05'])
    clock.set('2026-12-05T09:30:00')
    await driver.tick('xiaoyu')
    const store2 = await peek()
    expect(store2.eventsOf('run_completed')).toHaveLength(daily.length)
  })

  it('未配置模型时 tick 静默跳过，daylog 保留', async () => {
    const { storage, logs, driver } = makeDriver({ getExtractor: () => undefined })
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 'a1', role: 'user', text: '用户对芒果过敏' })
    await driver.tick('xiaoyu')
    expect(logs.length).toBeGreaterThan(0)
    expect(await daylogDates(storage, 'xiaoyu')).toEqual(['2026-12-01'])
  })

  it('固化中途抛错时 tick 静默、不落 run_completed、daylog 保留待重试', async () => {
    const extractor = () => {
      throw new Error('model unavailable')
    }
    const { storage, logs, driver, peek } = makeDriver({ getExtractor: () => extractor })
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 'a1', role: 'user', text: '用户对芒果过敏' })
    await expect(driver.tick('xiaoyu')).resolves.toBeUndefined()
    expect(logs.length).toBeGreaterThan(0)
    const store = await peek()
    expect(store.eventsOf('run_completed')).toHaveLength(0)
    expect(await daylogDates(storage, 'xiaoyu')).toEqual(['2026-12-01'])
  })

  it('store 打不开时 tick 不抛、只 log、daylog 保留', async () => {
    const { storage, logs, driver } = makeDriver({
      openStore: async () => {
        throw new Error('idb unavailable')
      },
    })
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 'a1', role: 'user', text: '用户对芒果过敏' })
    await expect(driver.tick('xiaoyu')).resolves.toBeUndefined()
    expect(logs.length).toBeGreaterThan(0)
    expect(await daylogDates(storage, 'xiaoyu')).toEqual(['2026-12-01'])
  })
})
