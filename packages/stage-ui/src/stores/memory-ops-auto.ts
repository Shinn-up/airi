import type { MemoryOpsDriver } from '../memory-ops/auto'
import type { Extractor } from '../memory-ops/consolidation'
import type { MemoryOpsPolicy } from '../memory-ops/types'
import type { ChatHistoryItem } from '../types/chat'

import { format } from 'date-fns'
import { defineStore, storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'

import { useTextGeneration } from '../composables/text-generation'
import { createMemoryOpsDriver } from '../memory-ops/auto'
import { buildDayLog, daylogDates } from '../memory-ops/daylog'
import { createModelExtractor } from '../memory-ops/extractor'
import { policyFromOps } from '../memory-ops/policy'
import { memoryOpsDaylogStorage, memoryOpsStoreFor, useIntimacyGatingEnabled, useMemoryOpsEnabled } from '../memory-ops/wiring'
import { useAiriCardStore } from './modules/airi-card'
import { useConsciousnessStore } from './modules/consciousness'

const TICK_INTERVAL_MS = 5 * 60 * 1000

export interface DaylogSummaryEntry {
  date: string
  turns: number
}

/**
 * 浏览器自动固化驱动门面（slice-05 过渡方案，B4 Worker 就绪后整体替换）。
 * 双开关（memory-ops 总开关 × 档位开关）同闸：关时不触达任何键，发送路径零开销。
 */
export const useMemoryOpsAutoStore = defineStore('memory-ops-auto', () => {
  const cards = useAiriCardStore()
  const consciousness = useConsciousnessStore()
  const { generateText } = useTextGeneration()
  const memoryOpsEnabled = useMemoryOpsEnabled()
  const gatingEnabled = useIntimacyGatingEnabled()
  const autoOn = computed(() => memoryOpsEnabled.value && gatingEnabled.value)

  function policyFor(persona: string): MemoryOpsPolicy {
    // ops 是演示期约定的扩展位（extensions.airi.ops），类型未收窄，读侧按 unknown 合并。
    const airi = cards.cards.get(persona)?.extensions?.airi as { ops?: unknown } | undefined
    return policyFromOps(persona, airi?.ops)
  }

  function extractorFor(policy: MemoryOpsPolicy): Extractor | undefined {
    const providerId = consciousness.activeProvider
    const model = consciousness.activeModel
    if (!providerId || !model)
      return undefined
    const generate = generateText({ providerId, model, temperature: 0, maxTokens: 1024 })
    return createModelExtractor(policy, async prompt => generate(
      { turns: [{ id: 'memory-consolidation', type: 'user', content: [{ type: 'text', text: prompt }] }] },
      new AbortController().signal,
    ))
  }

  const drivers = new Map<string, MemoryOpsDriver>()
  function driverFor(persona: string): MemoryOpsDriver | undefined {
    if (!autoOn.value || persona === '')
      return undefined
    let driver = drivers.get(persona)
    if (driver == null) {
      driver = createMemoryOpsDriver({
        storage: memoryOpsDaylogStorage(),
        openStore: p => memoryOpsStoreFor(p),
        getPolicy: policyFor,
        getExtractor: extractorFor,
        now: () => new Date(),
        log: (message, error) => console.warn(message, error),
      })
      drivers.set(persona, driver)
    }
    return driver
  }

  /** chat.ts 接缝：一轮发送成功后把 user 与 assistant 终稿落 daylog，「记一下」在驱动内即时固化。 */
  async function ingestSend(persona: string, messages: ChatHistoryItem[]): Promise<void> {
    try {
      const driver = driverFor(persona)
      if (driver == null)
        return
      const date = format(new Date(), 'yyyy-MM-dd')
      for (const item of messages) {
        if (item.role !== 'user' && item.role !== 'assistant')
          continue
        const text = typeof item.content === 'string' ? item.content.trim() : ''
        if (!text || typeof item.id !== 'string' || item.id === '')
          continue
        await driver.onTurn(persona, date, { id: item.id, role: item.role, text })
      }
    }
    catch (error) {
      console.warn('memory-ops: daylog ingest failed', error)
    }
  }

  async function tick(persona: string): Promise<void> {
    await driverFor(persona)?.tick(persona)
  }

  /** 面板可观测性：各 daylog 日期与条数（不渲染原文）。 */
  async function daylogSummary(persona: string): Promise<DaylogSummaryEntry[]> {
    const storage = memoryOpsDaylogStorage()
    const dates = await daylogDates(storage, persona)
    const out: DaylogSummaryEntry[] = []
    for (const date of dates) {
      const log = await buildDayLog(storage, persona, date)
      out.push({ date, turns: log?.turns.length ?? 0 })
    }
    return out
  }

  return { autoOn, ingestSend, tick, daylogSummary }
})

/**
 * 会话级宿主（聊天页）挂载自动固化调度：首查 + 5 分钟 tick + 回前台补查。
 * 双开关或 activeCardId 变化时重挂。
 */
export function useMemoryOpsAuto() {
  const auto = useMemoryOpsAutoStore()
  const { autoOn } = storeToRefs(auto)
  const cards = useAiriCardStore()
  let timer: ReturnType<typeof setInterval> | undefined
  let listening = false

  async function tickActive(): Promise<void> {
    if (cards.activeCardId !== '')
      await auto.tick(cards.activeCardId)
  }

  function onVisibility(): void {
    if (document.visibilityState === 'visible')
      void tickActive()
  }

  function stop(): void {
    if (timer != null)
      clearInterval(timer)
    timer = undefined
    if (listening && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility)
      listening = false
    }
  }

  function start(): void {
    stop()
    if (!autoOn.value || typeof document === 'undefined' || typeof window === 'undefined')
      return
    void tickActive()
    timer = setInterval(() => void tickActive(), TICK_INTERVAL_MS)
    document.addEventListener('visibilitychange', onVisibility)
    listening = true
  }

  watch(() => [autoOn.value, cards.activeCardId] as const, start)
  onMounted(start)
  onBeforeUnmount(stop)
}
