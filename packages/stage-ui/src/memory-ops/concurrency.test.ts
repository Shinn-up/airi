import { expect, it } from 'vitest'

import { consolidate } from './consolidation'
import { appendTurn, buildDayLog } from './daylog'
import { MemoryOpsStore } from './store'
import { Clock, EMPTY_DAY, newStorage, POLICY, stubExtractor } from './test-helpers'

async function windows() {
  const storage = newStorage()
  const clock = new Clock(EMPTY_DAY.date)
  let queue = Promise.resolve()
  function withLock<T>(fn: () => Promise<T>) {
    const result = queue.then(fn)
    queue = result.then(() => {}, () => {})
    return result
  }
  const open = () => MemoryOpsStore.open({ storage, clock, withLock })
  return { a: await open(), b: await open(), open }
}

it('t56 replays both windows after a stale snapshot write', async () => {
  const { a, b, open } = await windows()
  await a.addAvoidance('alpha', 'a')
  await b.addAvoidance('beta', 'b')
  await a.writeSnapshot()
  const restored = await open()
  expect(restored.ledger).toHaveLength(2)
  expect(restored.avoidance.map(entry => entry.topic)).toEqual(['alpha', 'beta'])
})

it('t56 assigns distinct fact IDs and commits each run once', async () => {
  const { a, b, open } = await windows()
  function run(store: MemoryOpsStore, id: string) {
    const candidates = [{ content: id, category: '重要日期', keywords: [], sourceTurnIds: [id] }]
    return consolidate(store, { ...EMPTY_DAY, candidates }, stubExtractor, POLICY, { source: 'explicit', turnId: id })
  }
  await Promise.all([run(a, 'alpha'), run(b, 'beta')])
  expect((await open()).facts.size).toBe(2)
  await run(a, 'beta')
  const restored = await open()
  expect(restored.eventsOf('run_completed')).toHaveLength(2)
  expect([...restored.facts.values()].map(f => f.content).sort()).toEqual(['alpha', 'beta'])
})

it('t56 retains concurrent turns and ignores retries', async () => {
  const storage = newStorage()
  await Promise.all(['a', 'b', 'a'].map(id => appendTurn(storage, 'x', EMPTY_DAY.date, { id, role: 'user', text: id })))
  const log = await buildDayLog(storage, 'x', EMPTY_DAY.date)
  expect(log?.turns.map(turn => turn.id).sort()).toEqual(['a', 'b'])
})
