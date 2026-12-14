import type {} from 'pinia-plugin-synced'

import type { IntimacyLevel } from '../memory-ops/gating'
import type { LedgerEvent } from '../memory-ops/types'

import { errorMessageFrom } from '@moeru/std'
import { format } from 'date-fns'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { memoryOpsStoreFor, useIntimacyGatingEnabled, useMemoryOpsEnabled } from '../memory-ops/wiring'

// memory-ops 子路径不在包导出表里，UI 一律经 stores 门面取档位类型。
export type { IntimacyLevel } from '../memory-ops/gating'

/** MemoryOpsStore 的结构子集：账本事件是唯一写路径（I3），store 状态只是投影 */
export interface IntimacyLedger {
  event: (type: string, fields?: Record<string, unknown>) => Promise<unknown>
  eventsOf: (type: string) => LedgerEvent[]
}

export interface IntimacyProjection {
  days: number
  level: IntimacyLevel
}

const VALID_LEVELS: IntimacyLevel[] = ['L1', 'L2', 'L3']

export function projectIntimacy(events: LedgerEvent[]): IntimacyProjection {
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

/** eventsOf 每类内部已按账本顺序；两路合并后按 ts 排序，还原账本时间线供投影重建。 */
function intimacyEvents(ledger: IntimacyLedger): LedgerEvent[] {
  return [...ledger.eventsOf('day_counted'), ...ledger.eventsOf('intimacy_level_changed')].sort((a, b) => a.ts.localeCompare(b.ts))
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
    projections.value[persona] = projectIntimacy(intimacyEvents(ledger))
  }

  /** 用户主动发送计一天（本地日历日，同日重复零写入）。账本故障不牵连发送。 */
  async function countDay(persona: string): Promise<boolean> {
    try {
      const ledger = await memoryOpsStoreFor(persona)
      if (ledger == null)
        return false
      const counted = await recordDay(ledger, format(new Date(), 'yyyy-MM-dd'))
      if (counted)
        await refresh(persona)
      return counted
    }
    catch (error) {
      console.warn('[intimacy] Failed to count a chat day:', errorMessageFrom(error))
      return false
    }
  }

  /** 面板手动升降档：一次事件落账本（I3），投影即时重建。 */
  async function setLevel(persona: string, to: IntimacyLevel): Promise<void> {
    const ledger = await memoryOpsStoreFor(persona)
    if (ledger == null)
      return
    await changeLevel(ledger, to, 'manual')
    await refresh(persona)
  }

  return { projections, refresh, countDay, setLevel }
}, {
  synced: {
    actions: ['countDay', 'setLevel'],
    state: true,
  },
})
