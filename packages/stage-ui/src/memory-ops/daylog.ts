import type { Storage } from 'unstorage'

import type { DayLog, Turn } from './types'

import { format, parseISO, subDays } from 'date-fns'

import { withMemoryLock } from './lock'

export const DAYLOG_TURN_LIMIT = 400
export const DAYLOG_RETENTION_DAYS = 7

function daylogKey(persona: string, date: string) {
  return `daylog:${persona}:${date}`
}

/** 发送重试幂等靠 turn.id；单日上限留尾，超限丢最旧。 */
export async function appendTurn(store: Storage, persona: string, date: string, turn: Turn): Promise<void> {
  const key = daylogKey(persona, date)
  await withMemoryLock(`airi:${key}`, async () => {
    const turns = (await store.getItem<Turn[]>(key)) ?? []
    if (turns.some(t => t.id === turn.id))
      return
    await store.setItem(key, [...turns, turn].slice(-DAYLOG_TURN_LIMIT))
  })
}

/** candidates 恒为空：候选由 extractor 产出，装配层不预判。 */
export async function buildDayLog(store: Storage, persona: string, date: string): Promise<DayLog | null> {
  const turns = await store.getItem<Turn[]>(daylogKey(persona, date))
  if (turns == null)
    return null
  return { date, turns, candidates: [] }
}

export async function daylogDates(store: Storage, persona: string): Promise<string[]> {
  const prefix = `daylog:${persona}:`
  const dates = (await store.getKeys())
    .filter(k => k.startsWith(prefix))
    .map(k => k.slice(prefix.length))
    .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))
  return [...new Set(dates)].sort()
}

/** 只清「已 daily 固化且日期早于 now-保留期」的源键；未固化或近 7 日保留，账本与日志互证期不丢数据。 */
export async function pruneExpiredDaylogs(store: Storage, persona: string, completedDates: string[], nowIsoDate: string): Promise<void> {
  const cutoff = format(subDays(parseISO(nowIsoDate), DAYLOG_RETENTION_DAYS), 'yyyy-MM-dd')
  for (const date of completedDates) {
    if (date < cutoff)
      await withMemoryLock(`airi:${daylogKey(persona, date)}`, () => store.removeItem(daylogKey(persona, date)))
  }
}
