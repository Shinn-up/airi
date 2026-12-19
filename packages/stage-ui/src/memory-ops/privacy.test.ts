import { expect, it } from 'vitest'

import { createMemoryOpsDriver } from './auto'
import { consolidate } from './consolidation'
import { appendTurn } from './daylog'
import { MemoryOpsStore } from './store'
import { Clock, EMPTY_DAY, newStorage, POLICY, stubExtractor } from './test-helpers'

const marker = 'private-fixture'
const policy = { ...POLICY, neverRemember: [marker] }

it('t55 excludes blocked turns from new logs and model input, including earlier logs', async () => {
  const storage = newStorage()
  const clock = new Clock('2027-01-21')
  const store = await MemoryOpsStore.open({ storage, clock })
  const inputs: string[] = []
  const driver = createMemoryOpsDriver({
    storage,
    openStore: async () => store,
    getPolicy: () => policy,
    getExtractor: () => (log) => {
      inputs.push(JSON.stringify(log))
      return []
    },
    now: clock.now,
  })
  const turn = { id: 'a', role: 'user', text: `记一下，${marker}` }
  await driver.onTurn('x', EMPTY_DAY.date, turn)
  await driver.onTurn('x', EMPTY_DAY.date, { ...turn, id: 'b', role: 'assistant' })
  expect(JSON.stringify(await storage.getItems(await storage.getKeys()))).not.toContain(marker)
  expect(store.eventsOf('fact_skipped')[0]?.reason).toBe('never_remember')
  await appendTurn(storage, 'x', EMPTY_DAY.date, turn)
  await appendTurn(storage, 'x', EMPTY_DAY.date, { ...turn, id: 'c', text: 'safe-turn' })
  await driver.tick('x')
  expect(inputs.join()).toContain('safe-turn')
  expect(inputs.join()).not.toContain(marker)
})

it('t55 keeps rejection reasons without persisting blocked candidate fields', async () => {
  const storage = newStorage()
  const store = await MemoryOpsStore.open({ storage, clock: new Clock(EMPTY_DAY.date) })
  const candidate = { content: marker, category: '重要日期', keywords: [], sourceTurnIds: ['a'] }
  await consolidate(store, { ...EMPTY_DAY, candidates: [
    candidate,
    { ...candidate, category: 'other' },
    { ...candidate, content: 'safe', keywords: [marker] },
  ] }, stubExtractor, policy)
  await store.writeSnapshot()
  expect(JSON.stringify(await storage.getItems(await storage.getKeys()))).not.toContain(marker)
  expect(store.eventsOf('fact_skipped')).toHaveLength(3)
  expect(store.facts.size).toBe(0)
})
