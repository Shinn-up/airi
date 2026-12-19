import type { MemoryOpsStore } from './store'
import type { Fact, RecallHit } from './types'

import { effectiveStrength, RECALL_K, RECALL_THRESHOLD } from './decay'

type Scored = [Fact, number]

function round4(x: number): number {
  return Number(x.toFixed(4))
}

function active(store: MemoryOpsStore, now: Date, halfLifeDays: number): Scored[] {
  const out: Scored[] = []
  for (const fact of store.facts.values()) {
    const eff = effectiveStrength(fact, now, halfLifeDays)
    if (eff >= RECALL_THRESHOLD)
      out.push([fact, eff])
  }
  return out
}

/** eff 降序 + 类别轮转多样性（多样性细节为首跑定标占位策略，ADR-003） */
function topK(pairs: Scored[], k: number): Scored[] {
  const groups = new Map<string, Scored[]>()
  for (const pair of [...pairs].sort((a, b) => b[1] - a[1])) {
    const list = groups.get(pair[0].category) ?? []
    list.push(pair)
    groups.set(pair[0].category, list)
  }
  const order = [...groups.entries()].sort((a, b) => b[1][0][1] - a[1][0][1])
  const lists = order.map(([, list]) => list)
  const picked: Scored[] = []
  const maxLen = Math.max(0, ...lists.map(l => l.length))
  for (let i = 0; i < maxLen; i++) {
    for (const list of lists) {
      if (list[i]) {
        picked.push(list[i])
        if (picked.length === k)
          return picked
      }
    }
  }
  return picked
}

function hit(store: MemoryOpsStore, fact: Fact, eff: number): RecallHit {
  return {
    factId: fact.factId,
    content: fact.content,
    category: fact.category,
    sourceTurnIds: fact.sourceTurnIds,
    effectiveStrength: round4(eff),
    avoided: store.isAvoided(fact),
  }
}

export function recall(
  store: MemoryOpsStore,
  now: Date,
  halfLifeDays: number,
  opts: { proactive?: boolean, k?: number } = {},
): RecallHit[] {
  let pairs = active(store, now, halfLifeDays)
  if (opts.proactive)
    pairs = pairs.filter(([fact]) => !store.isAvoided(fact))
  return topK(pairs, opts.k ?? RECALL_K).map(([fact, eff]) => hit(store, fact, eff))
}

/** 主动场景过滤回避话题（P1-AC-11）；被动 recall 不过滤，被问到仍认账 */
export function proactiveFacts(store: MemoryOpsStore, now: Date, halfLifeDays: number): RecallHit[] {
  return recall(store, now, halfLifeDays, { proactive: true })
}

/** 全库（热+冷）只读检索，补偿 top-K 漏与冷事实；不过阈值（P1-AC-12） */
export function search(store: MemoryOpsStore, query: string, now: Date, halfLifeDays: number): RecallHit[] {
  const out: RecallHit[] = []
  const tiers: ['hot' | 'cold', Map<string, Fact>][] = [['hot', store.facts], ['cold', store.cold]]
  for (const [tier, table] of tiers) {
    for (const fact of table.values()) {
      if (fact.keywords.some(kw => query.includes(kw)) || query.includes(fact.content) || fact.content.includes(query)) {
        const eff = effectiveStrength(fact, now, halfLifeDays)
        out.push({ ...hit(store, fact, eff), tier })
      }
    }
  }
  return out.sort((a, b) => b.effectiveStrength - a.effectiveStrength)
}

export function faded(store: MemoryOpsStore, now: Date, halfLifeDays: number): string[] {
  return [...store.facts.values()]
    .filter(f => effectiveStrength(f, now, halfLifeDays) < RECALL_THRESHOLD)
    .map(f => f.factId)
}

export function archived(store: MemoryOpsStore): string[] {
  return [...store.cold.keys()]
}
