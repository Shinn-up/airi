import type { Storage } from 'unstorage'

import type { Extractor } from './consolidation'
import type { MemoryOpsStore } from './store'
import type { DayLog, MemoryOpsPolicy, Turn } from './types'

import { format } from 'date-fns'

import { appendTurn, buildDayLog, daylogDates, pruneExpiredDaylogs } from './daylog'
import { neverRememberHit } from './policy'
import { detectRememberRequest } from './remember-intent'
import { rememberNow, runDue } from './trigger'

export interface MemoryOpsDriverDeps {
  /** daylog 键所在存储；与账本 persona 存储同一实例或同前缀空间由 wiring 决定。 */
  storage: Storage
  openStore: (persona: string) => Promise<MemoryOpsStore | undefined>
  getPolicy: (persona: string) => MemoryOpsPolicy
  /** 未配置模型时返回 undefined：daily 固化整段静默跳过，daylog 保留。 */
  getExtractor: (policy: MemoryOpsPolicy) => Extractor | undefined
  now: () => Date
  /** 故障只 log 不抛，对齐 countDay「不牵连发送」口径。 */
  log?: (message: string, error?: unknown) => void
}

export interface MemoryOpsDriver {
  onTurn: (persona: string, date: string, turn: Turn) => Promise<void>
  tick: (persona: string, now?: Date) => Promise<void>
}

/**
 * 浏览器自动固化驱动（slice-05 过渡方案，B4 Worker 就绪后整体替换）。
 * 纯逻辑注入依赖，不碰 Vue/定时器；调度接线在 wiring 的 useMemoryOpsAuto。
 */
export function createMemoryOpsDriver(deps: MemoryOpsDriverDeps): MemoryOpsDriver {
  const log = (message: string, error?: unknown): void => deps.log?.(message, error)

  async function onTurn(persona: string, date: string, turn: Turn): Promise<void> {
    try {
      const policy = deps.getPolicy(persona)
      if (neverRememberHit(turn.text, policy)) {
        const store = await deps.openStore(persona)
        await store?.event('fact_skipped', { reason: 'never_remember', source_turn_id: turn.id })
        return
      }
      await appendTurn(deps.storage, persona, date, turn)
      if (turn.role !== 'user')
        return
      const content = detectRememberRequest(turn.text)
      if (content == null)
        return
      const store = await deps.openStore(persona)
      if (store == null) {
        log('memory-ops: store unavailable, explicit remember skipped')
        return
      }
      // 「记一下」命中句以单轮 daylog 走 explicit；候选兜底白名单首类，模型可用时由它复判类别。
      const dayLog: DayLog = {
        date,
        turns: [turn],
        candidates: [{
          content,
          category: policy.remember[0] ?? '',
          keywords: [content.slice(0, 4)],
          sourceTurnIds: [turn.id],
        }],
      }
      const base = deps.getExtractor(policy)
      const extractor: Extractor = async (singleTurnLog) => {
        const out = base ? await base(singleTurnLog) : []
        return out.length > 0 ? out : singleTurnLog.candidates
      }
      await rememberNow(store, dayLog, turn.id, extractor, policy)
    }
    catch (error) {
      log('memory-ops: onTurn failed', error)
    }
  }

  async function tick(persona: string, nowDate?: Date): Promise<void> {
    try {
      const today = format(nowDate ?? deps.now(), 'yyyy-MM-dd')
      const dates = (await daylogDates(deps.storage, persona)).filter(d => d < today)
      if (dates.length === 0)
        return
      const store = await deps.openStore(persona)
      if (store == null) {
        log('memory-ops: store unavailable, tick skipped')
        return
      }
      const policy = deps.getPolicy(persona)
      const extractor = deps.getExtractor(policy)
      if (extractor == null) {
        log('memory-ops: extractor unavailable, daylog kept')
        return
      }
      const logsByDate: Record<string, DayLog> = {}
      for (const date of dates) {
        const entry = await buildDayLog(deps.storage, persona, date)
        if (entry != null)
          logsByDate[date] = entry
      }
      await runDue(store, logsByDate, extractor, policy, dates)
      const completed = store.eventsOf('run_completed')
        .filter((e) => {
          const source = (e.source as string | undefined) ?? 'daily'
          return source === 'daily'
        })
        .map(e => String(e.date))
      await pruneExpiredDaylogs(deps.storage, persona, completed, today)
    }
    catch (error) {
      log('memory-ops: tick failed', error)
    }
  }

  return { onTurn, tick }
}
