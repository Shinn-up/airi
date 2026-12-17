import type { MemoryOpsSource, TurnKind } from './inject'
import type { MemoryOpsStore } from './store'
import type { RecallHit } from './types'

import indexedDbDriver from 'unstorage/drivers/indexedb'

import { useLocalStorageManualReset } from '@proj-airi/stage-shared/composables'
import { subDays } from 'date-fns'
import { createStorage, prefixStorage } from 'unstorage'

import { buildDayLog, daylogDates } from './daylog'
import { guardLines } from './dialogue-guard'
import { milestoneLine } from './growth'
import { buildMemoryOpsBlock } from './inject'
import { intimacyProjection } from './intimacy-ops'
import { deriveProfile, profileLines } from './profile'
import { proactiveFacts, recall, search } from './recall'
import { remoteFirstSearch } from './remote-search'
import { MemoryOpsStore as MemoryOpsStoreClass } from './store'

/** P1 口径的缺省半衰期（天）。角色卡带 memory_policy 时由后续切片覆盖。 */
export const DEFAULT_HALF_LIFE_DAYS = 14

/**
 * 个人记忆管线开关，默认关。关闭时工具清单与系统提示词与上游基线逐字一致，
 * 本模块的任何存储与锁都不被触达。
 */
export function useMemoryOpsEnabled() {
  return useLocalStorageManualReset<boolean>('memory-ops/enabled', false)
}

let baseStorage: ReturnType<typeof createStorage> | undefined

// 独立 IndexedDB 库，不挂上游共享 storage 单例，避免越界改动其清理约定。
// 账本走 persona:<id> 前缀，daylog 走顶层 daylog:<persona>:<date>（slice-05），共享同一实例避免双开连接。
function memoryOpsBase() {
  baseStorage ??= createStorage({ driver: indexedDbDriver({ dbName: 'airi-memory-ops', storeName: 'records' }) })
  return baseStorage
}

function personaStorage(characterId: string) {
  return prefixStorage(memoryOpsBase(), `persona:${characterId}`)
}

/** 当日聊天日志（daylog）的存储缝：appendTurn/buildDayLog 等直接吃该实例。 */
export function memoryOpsDaylogStorage() {
  return memoryOpsBase()
}

function withPersonaLock<T>(characterId: string, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (locks == null)
    return fn()
  return locks.request(`airi:memory-ops:${characterId}`, fn)
}

const loaded = new Map<string, MemoryOpsStore>()
const loading = new Map<string, Promise<void>>()
/** t38：近 N 日 daylog turns 缓存，供同步注入块读护栏信号；首轮可能空。 */
const recentTurns = new Map<string, { role: string, text: string }[]>()
const RECENT_DAYLOG_DAYS = 3

async function loadRecentTurns(characterId: string): Promise<{ role: string, text: string }[]> {
  const storage = memoryOpsBase()
  const dates = (await daylogDates(storage, characterId)).slice(-RECENT_DAYLOG_DAYS)
  const turns: { role: string, text: string }[] = []
  for (const date of dates) {
    const log = await buildDayLog(storage, characterId, date)
    if (log != null)
      turns.push(...log.turns)
  }
  return turns
}

async function openStore(characterId: string): Promise<MemoryOpsStore | undefined> {
  try {
    const store = await MemoryOpsStoreClass.open({
      storage: personaStorage(characterId),
      clock: { now: () => new Date() },
      withLock: fn => withPersonaLock(characterId, fn),
    })
    loaded.set(characterId, store)
    recentTurns.set(characterId, await loadRecentTurns(characterId))
    return store
  }
  finally {
    loading.delete(characterId)
  }
}

/** 非阻塞预热：提示词组装是同步的，首轮可能还是空块，装载后下一步起命中。 */
function ensureLoaded(characterId: string): void {
  if (loaded.has(characterId) || loading.has(characterId))
    return
  // 装载失败静默重试到下一次组装：flag 关时不触达这里，失败只影响个人记忆注入。
  loading.set(characterId, openStore(characterId).then(() => {}, () => {}))
}

function sourceOf(store: MemoryOpsStore, characterId: string): MemoryOpsSource {
  return {
    recallHits: now => recall(store, now, DEFAULT_HALF_LIFE_DAYS),
    proactiveHits: now => proactiveFacts(store, now, DEFAULT_HALF_LIFE_DAYS),
    // t12：近 24h 未被接/拒的 offer 事件进注入块，模型据此措辞；提议≠执行（ADR-005）。
    offerLines: (now) => {
      const resolved = new Set([...store.eventsOf('offer_accepted'), ...store.eventsOf('offer_rejected')]
        .map(event => event.recipe_id as string))
      const floor = subDays(now, 1).toISOString()
      return store.eventsOf('offer')
        .filter(event => event.ts > floor && !resolved.has(event.recipe_id as string))
        .slice(-2)
        .map(event => `- recipe=${event.recipe_id}（因${event.trigger_key}命中，可自然提出帮忙）`)
    },
    // t38：护栏信号来自近 N 日 daylog turns 缓存；只 shaping 下一轮 prompt。
    guardLines: () => {
      const turns = recentTurns.get(characterId) ?? []
      return guardLines(
        turns.filter(turn => turn.role === 'assistant').map(turn => turn.text),
        turns.filter(turn => turn.role === 'user').map(turn => turn.text),
      )
    },
    // t40：用户画像=账本事实再组织 + 回避 + 关系状态；t41 里程碑当轮提示。
    profileLines: (now) => {
      const facts = [...store.facts.values(), ...store.cold.values()]
        .map(fact => ({ factId: fact.factId, content: fact.content, category: fact.category }))
      const projection = intimacyProjection(store, now)
      const lines = profileLines(deriveProfile(
        facts,
        store.avoidance.map(entry => entry.topic),
        { level: projection.level, days: projection.days, shares: projection.shares },
      ))
      const milestone = milestoneLine(projection.days)
      if (milestone != null)
        lines.push(milestone)
      return lines
    },
  }
}

/** 每轮注入块（同步）。flag 关闭或存储未就绪时返回空串，逐字等于基线输出。 */
export function memoryOpsBlockFor(characterId: string, kind: TurnKind = 'turn'): string {
  ensureLoaded(characterId)
  const store = loaded.get(characterId)
  if (store == null)
    return ''
  return buildMemoryOpsBlock(sourceOf(store, characterId), new Date(), { enabled: true, kind })
}

/** search 工具的数据缝：等待装载完成后走 memory-ops 的 search（热+冷，含 tier）。 */
export async function memoryOpsSearchFor(characterId: string, query: string): Promise<RecallHit[]> {
  ensureLoaded(characterId)
  await loading.get(characterId)
  const store = loaded.get(characterId)
  if (store == null)
    throw new Error('个人记忆存储不可用')
  return search(store, query, new Date(), DEFAULT_HALF_LIFE_DAYS)
}

/** 记忆服务地址（slice-10）：空串=纯本地；配了先问服务端，失败静默回退本地。 */
export const MEMORY_OPS_SERVER_URL_KEY = 'memory-ops/server-url'

export function useMemoryOpsServerUrl() {
  return useLocalStorageManualReset<string>(MEMORY_OPS_SERVER_URL_KEY, '')
}

function readMemoryOpsServerUrl(): string {
  if (typeof localStorage === 'undefined')
    return ''
  return localStorage.getItem(MEMORY_OPS_SERVER_URL_KEY) ?? ''
}

/** 服务端优先的 search 缝：URL 未配直接本地；远程失败回退 memoryOpsSearchFor。 */
export async function memoryOpsSearchRemoteFirst(characterId: string, query: string, signal?: AbortSignal): Promise<RecallHit[]> {
  return remoteFirstSearch({
    baseUrl: readMemoryOpsServerUrl(),
    persona: characterId,
    query,
    signal,
    local: () => memoryOpsSearchFor(characterId, query),
  })
}

/**
 * 账本共享实例缝：亲密度 store 与只读面板一律经这里取已装载的 MemoryOpsStore。
 * 禁止另开第二个实例——双实例的内存账本会分叉。
 */
export async function memoryOpsStoreFor(characterId: string): Promise<MemoryOpsStore | undefined> {
  ensureLoaded(characterId)
  await loading.get(characterId)
  return loaded.get(characterId)
}

/**
 * 亲密度档位过滤与面板的子开关，默认关。
 * 关时 chat.ts 的工具清单与发送路径逐字等于 slice-02 落地态。
 */
export function useIntimacyGatingEnabled() {
  return useLocalStorageManualReset<boolean>('intimacy/gating-enabled', false)
}
