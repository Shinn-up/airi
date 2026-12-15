import type {} from 'pinia-plugin-synced'

import type { IntimacyLevel } from '../memory-ops/gating'
import type { IntimacyFullProjection } from '../memory-ops/intimacy-ops'
import type { LedgerEvent } from '../memory-ops/types'

import { errorMessageFrom } from '@moeru/std'
import { format } from 'date-fns'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { confirmPending, countShare as countShareOps, evaluateLevel, intimacyProjection, rejectPending } from '../memory-ops/intimacy-ops'
import { memoryOpsStoreFor, useIntimacyGatingEnabled, useMemoryOpsEnabled } from '../memory-ops/wiring'

// memory-ops 子路径不在包导出表里，UI 一律经 stores 门面取档位类型。
export type { IntimacyLevel } from '../memory-ops/gating'

/** MemoryOpsStore 的结构子集：账本事件是唯一写路径（I3），store 状态只是投影 */
export interface IntimacyLedger {
  event: (type: string, fields?: Record<string, unknown>) => Promise<unknown>
  eventsOf: (type: string) => LedgerEvent[]
}

/** t13 起投影带私事数与未决 pending；旧 {level, days} 消费方（徽章）不受影响。 */
export type IntimacyProjection = IntimacyFullProjection

const VALID_LEVELS: IntimacyLevel[] = ['L1', 'L2', 'L3']

/** 旧纯函数口径（slice-03）：只回 level/days；store 已换 intimacyProjection 全量投影。 */
export function projectIntimacy(events: LedgerEvent[]): { days: number, level: IntimacyLevel } {
  let level: IntimacyLevel = 'L1'
  let levelAt = ''
  for (const event of events) {
    if (event.type !== 'intimacy_level_changed')
      continue
    const to = event.to as IntimacyLevel
    if (!VALID_LEVELS.includes(to))
      continue
    level = to
    levelAt = event.ts
  }
  const dates = new Set<string>()
  for (const event of events) {
    if (event.type !== 'day_counted')
      continue
    if (levelAt !== '' && event.ts <= levelAt)
      continue
    dates.add(event.date as string)
  }
  return { days: dates.size, level }
}

export async function recordDay(ledger: IntimacyLedger, date: string): Promise<boolean> {
  if (ledger.eventsOf('day_counted').some(event => event.date === date))
    return false
  await ledger.event('day_counted', { date })
  return true
}

export async function changeLevel(ledger: IntimacyLedger, to: IntimacyLevel, source: string): Promise<void> {
  const changes = ledger.eventsOf('intimacy_level_changed')
  const from = (changes.at(-1)?.to as IntimacyLevel | undefined) ?? 'L1'
  await ledger.event('intimacy_level_changed', { from, source, to })
}

/** PRD 示例阈值：每档升一级所需天数；真实标定留待 P2（面板占位）。 */
export const LEVEL_TARGET_DAYS = 7

/** 总开关 ∧ 档位子开关：关时徽章不渲染、发送不计天、工具清单不做档位过滤。 */
export function useIntimacyGatingOn() {
  const memoryOpsEnabled = useMemoryOpsEnabled()
  const gatingEnabled = useIntimacyGatingEnabled()
  return computed(() => memoryOpsEnabled.value && gatingEnabled.value)
}

/**
 * 亲密度投影 store。权威事实是 memory-ops 账本事件（I3），此处状态只是可广播的投影。
 * synced 缺席时（node 测试）选项惰性；写动作一律异步且由调用方 await。
 */
export const useIntimacyStore = defineStore('intimacy', () => {
  const projections = ref<Record<string, IntimacyProjection>>({})

  /** 从账本事件重建某 persona 的投影。账本未就绪时不动旧投影。 */
  async function refresh(persona: string): Promise<void> {
    const ledger = await memoryOpsStoreFor(persona)
    if (ledger == null)
      return
    projections.value[persona] = intimacyProjection(ledger)
  }

  /** 用户主动发送计一天（本地日历日，同日重复零写入）。账本故障不牵连发送。 */
  async function countDay(persona: string): Promise<boolean> {
    try {
      const ledger = await memoryOpsStoreFor(persona)
      if (ledger == null)
        return false
      const counted = await recordDay(ledger, format(new Date(), 'yyyy-MM-dd'))
      if (counted)
        await evaluateLevel(ledger, new Date())
      await refresh(persona)
      return counted
    }
    catch (error) {
      console.warn('[intimacy] Failed to count a chat day:', errorMessageFrom(error))
      return false
    }
  }

  /** 用户主动分享私事打点（US-07 background send）；同 turnId 幂等，达阈值只产 pending。 */
  async function countShare(persona: string, turnId: string): Promise<boolean> {
    try {
      const ledger = await memoryOpsStoreFor(persona)
      if (ledger == null)
        return false
      const counted = await countShareOps(ledger, turnId)
      if (counted)
        await evaluateLevel(ledger, new Date())
      await refresh(persona)
      return counted
    }
    catch (error) {
      console.warn('[intimacy] Failed to count a private share:', errorMessageFrom(error))
      return false
    }
  }

  /** 双重确认（AC-06）：只确认账本里未决的 pending，重复确认幂等。 */
  async function confirmLevel(persona: string): Promise<void> {
    const ledger = await memoryOpsStoreFor(persona)
    if (ledger == null)
      return
    const pending = intimacyProjection(ledger).pending
    if (pending == null)
      return
    await confirmPending(ledger, pending.ts, new Date())
    await refresh(persona)
  }

  /** 驳回 pending：等级不动，阈值仍在可再产。 */
  async function dismissPending(persona: string): Promise<void> {
    const ledger = await memoryOpsStoreFor(persona)
    if (ledger == null)
      return
    const pending = intimacyProjection(ledger).pending
    if (pending == null)
      return
    await rejectPending(ledger, pending.ts, new Date())
    await refresh(persona)
  }

  /** 面板手动升降档：一次事件落账本（I3），投影即时重建。 */
  async function setLevel(persona: string, to: IntimacyLevel): Promise<void> {
    const ledger = await memoryOpsStoreFor(persona)
    if (ledger == null)
      return
    await changeLevel(ledger, to, 'manual')
    await refresh(persona)
  }

  return { projections, refresh, countDay, countShare, confirmLevel, dismissPending, setLevel }
}, {
  synced: {
    actions: ['countDay', 'countShare', 'confirmLevel', 'dismissPending', 'setLevel'],
    state: true,
  },
})
