import type { LedgerEvent } from '../memory-ops/types'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// t25 store 门面（slice-07）：voiceFill 从角色卡 ops.speech_rules 选人设填充，
// 轮转游标取账本长度；门面对象可测，真实语音发声链归模型配置后的端到端补验（卡片边界）。
const hoisted = vi.hoisted(() => {
  const events: LedgerEvent[] = []
  return {
    events,
    ledger: {
      ledger: events,
      eventsOf: (type: string) => events.filter(event => event.type === type),
      event: async () => undefined,
    },
    cardMap: new Map<string, unknown>(),
  }
})

vi.mock('../memory-ops/wiring', () => ({
  DEFAULT_HALF_LIFE_DAYS: 14,
  memoryOpsStoreFor: async () => hoisted.ledger,
  memoryOpsDaylogStorage: () => undefined,
  useIntimacyGatingEnabled: () => ({ value: true }),
  useMemoryOpsEnabled: () => ({ value: true }),
}))
vi.mock('../composables/text-generation', () => ({
  useTextGeneration: () => ({ generateText: () => async () => '' }),
}))
vi.mock('./modules/airi-card', () => ({
  useAiriCardStore: () => ({ cards: hoisted.cardMap }),
}))
vi.mock('./modules/consciousness', () => ({
  useConsciousnessStore: () => ({ activeProvider: null, activeModel: null }),
}))

describe('useMemoryOpsAutoStore voiceFill（t25）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    hoisted.cardMap.clear()
    hoisted.events.length = 0
  })

  it('语音轮工具调用取角色卡填充语', async () => {
    hoisted.cardMap.set('A', { extensions: { airi: { ops: { speech_rules: { acknowledgments: ['我想想啊'] } } } } })
    const { useMemoryOpsAutoStore } = await import('./memory-ops-auto')
    expect(await useMemoryOpsAutoStore().voiceFill('A', 'voice', true)).toBe('我想想啊')
  })

  it('后台轮不发声（AC-12 延伸）', async () => {
    hoisted.cardMap.set('A', { extensions: { airi: { ops: { speech_rules: { acknowledgments: ['我想想啊'] } } } } })
    const { useMemoryOpsAutoStore } = await import('./memory-ops-auto')
    expect(await useMemoryOpsAutoStore().voiceFill('A', 'background', true)).toBeNull()
  })

  it('无卡无 ops 静默返回空，不编系统腔', async () => {
    const { useMemoryOpsAutoStore } = await import('./memory-ops-auto')
    expect(await useMemoryOpsAutoStore().voiceFill('missing', 'voice', true)).toBeNull()
  })
})
