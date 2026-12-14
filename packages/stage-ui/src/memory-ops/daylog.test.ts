import { describe, expect, it } from 'vitest'

import { appendTurn, buildDayLog, daylogDates, pruneExpiredDaylogs } from './daylog'
import { newStorage } from './test-helpers'

// T23（fork 独有，Python 演示侧用 fixtures）：daylog 落盘、幂等、上限、装配、枚举。
describe('t23 daylog 记录与装配', () => {
  it('appendTurn 落 daylog 键，buildDayLog 组装当日日志', async () => {
    const storage = newStorage()
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 't1', role: 'user', text: '用户对芒果过敏' })
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 't2', role: 'assistant', text: '好，我记住了' })
    const log = await buildDayLog(storage, 'xiaoyu', '2026-12-01')
    expect(log).not.toBeNull()
    expect(log?.date).toBe('2026-12-01')
    expect(log?.turns.map(t => t.id)).toEqual(['t1', 't2'])
    // 固化候选由 extractor 产出，装配层恒为空数组。
    expect(log?.candidates).toEqual([])
  })

  it('同 turn.id 重放幂等（发送重试不重复计条）', async () => {
    const storage = newStorage()
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 't1', role: 'user', text: '甲' })
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 't1', role: 'user', text: '甲' })
    const log = await buildDayLog(storage, 'xiaoyu', '2026-12-01')
    expect(log?.turns).toHaveLength(1)
  })

  it('单日超 400 条留尾（丢最旧）', async () => {
    const storage = newStorage()
    for (let i = 1; i <= 405; i++)
      await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: `t${i}`, role: 'user', text: `第${i}条` })
    const log = await buildDayLog(storage, 'xiaoyu', '2026-12-01')
    expect(log?.turns).toHaveLength(400)
    expect(log?.turns[0]?.id).toBe('t6')
    expect(log?.turns[399]?.id).toBe('t405')
  })

  it('不同 persona 与不同日期互不串键', async () => {
    const storage = newStorage()
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 't1', role: 'user', text: '甲' })
    await appendTurn(storage, 'aya', '2026-12-01', { id: 't1', role: 'user', text: '乙' })
    expect(await buildDayLog(storage, 'aya', '2026-12-02')).toBeNull()
    const dates = await daylogDates(storage, 'xiaoyu')
    expect(dates).toEqual(['2026-12-01'])
    const ayaLog = await buildDayLog(storage, 'aya', '2026-12-01')
    expect(ayaLog?.turns[0]?.text).toBe('乙')
  })

  it('daylogDates 升序去重，appendTurn 日期升序写入', async () => {
    const storage = newStorage()
    await appendTurn(storage, 'xiaoyu', '2026-12-03', { id: 'a', role: 'user', text: '甲' })
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 'b', role: 'user', text: '乙' })
    await appendTurn(storage, 'xiaoyu', '2026-12-03', { id: 'c', role: 'user', text: '丙' })
    expect(await daylogDates(storage, 'xiaoyu')).toEqual(['2026-12-01', '2026-12-03'])
    const log = await buildDayLog(storage, 'xiaoyu', '2026-12-03')
    expect(log?.turns.map(t => t.id)).toEqual(['a', 'c'])
  })

  it('pruneExpiredDaylogs 只清已固化且超保留期的日期，未固化与近 7 日保留', async () => {
    const storage = newStorage()
    await appendTurn(storage, 'xiaoyu', '2026-11-20', { id: 'a', role: 'user', text: '甲' })
    await appendTurn(storage, 'xiaoyu', '2026-12-01', { id: 'b', role: 'user', text: '乙' })
    await appendTurn(storage, 'xiaoyu', '2026-12-04', { id: 'c', role: 'user', text: '丙' })
    await pruneExpiredDaylogs(storage, 'xiaoyu', ['2026-11-20', '2026-12-04'], '2026-12-08')
    // 11-20 已固化且超 7 天 → 清；12-04 已固化但未满 7 天 → 留；12-01 未固化 → 留。
    expect(await daylogDates(storage, 'xiaoyu')).toEqual(['2026-12-01', '2026-12-04'])
  })
})
