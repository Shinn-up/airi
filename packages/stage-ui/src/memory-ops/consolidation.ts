import type { MemoryOpsStore } from './store'
import type { Candidate, DayLog, Fact, MemoryOpsPolicy } from './types'

import { categoryWeight } from './decay'
import { neverRememberHit } from './policy'
import { sweep } from './sweep'

export type Extractor = (log: DayLog) => Candidate[] | Promise<Candidate[]>

export type ConsolidateSource = 'daily' | 'explicit'

export interface ConsolidateOptions {
  source?: ConsolidateSource
  turnId?: string
}

export interface ConsolidateResult {
  duplicate: boolean
  runId: string
  accepted: string[]
  merged: string[]
  corrected: string[]
  skipped: [string, string][]
  archived: string[]
}

export const NEAR_DUP_THRESHOLD = 0.6

/** 中文按字符 bigram 近似词集（不引分词依赖）；len<2 退化为整串单 token。 */
export function contentBigrams(text: string): Set<string> {
  const s = text.replace(/[^\p{L}\p{N}]/gu, '')
  if (s.length < 2)
    return s.length === 1 ? new Set([s]) : new Set()
  const out = new Set<string>()
  for (let i = 0; i < s.length - 1; i++)
    out.add(s.slice(i, i + 2))
  return out
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  const union = new Set([...a, ...b])
  if (union.size === 0)
    return 0
  let inter = 0
  for (const t of a) {
    if (b.has(t))
      inter++
  }
  return inter / union.size
}

function findExisting(store: MemoryOpsStore, candidate: Candidate): Fact | undefined {
  const candTokens = contentBigrams(candidate.content)
  for (const fact of [...store.facts.values(), ...store.cold.values()]) {
    if (fact.category === candidate.category && jaccard(contentBigrams(fact.content), candTokens) >= NEAR_DUP_THRESHOLD)
      return fact
  }
  return undefined
}

/** 幂等键 (date, characterId, source)：daily 每日一次；explicit 按 turnId（P1-AC-01 / ADR-001） */
export async function consolidate(
  store: MemoryOpsStore,
  dayLog: DayLog,
  extractor: Extractor,
  policy: MemoryOpsPolicy,
  opts: ConsolidateOptions = {},
): Promise<ConsolidateResult> {
  const previous = completedRun(store, dayLog, policy, opts)
  if (previous)
    return previous
  const turns = dayLog.turns.filter(turn => !neverRememberHit(turn.text, policy))
  const candidates = await extractor({ ...dayLog, turns })
  return store.withWriteLock(async current => completedRun(current, dayLog, policy, opts)
    ?? commitRun(current, dayLog, candidates, policy, opts))
}

function completedRun(store: MemoryOpsStore, dayLog: DayLog, policy: MemoryOpsPolicy, opts: ConsolidateOptions) {
  const source = opts.source ?? 'daily'
  const empty: Omit<ConsolidateResult, 'runId'> = { duplicate: true, accepted: [], merged: [], corrected: [], skipped: [], archived: [] }
  for (const e of store.eventsOf('run_completed')) {
    if (e.date !== dayLog.date || e.character_id !== policy.characterId)
      continue
    const eventSource = (e.source as string | undefined) ?? 'daily'
    if (eventSource !== source)
      continue
    if (source !== 'explicit' || e.turn_id === opts.turnId)
      return { ...empty, runId: String(e.run_id) }
  }
}

async function commitRun(
  store: MemoryOpsStore,
  dayLog: DayLog,
  candidates: Candidate[],
  policy: MemoryOpsPolicy,
  opts: ConsolidateOptions,
): Promise<ConsolidateResult> {
  const source = opts.source ?? 'daily'
  const now = store.now()
  let runId = `run-${dayLog.date}-${policy.characterId}`
  if (source === 'explicit')
    runId = `${runId}-${opts.turnId}`
  const runFields: Record<string, unknown> = { run_id: runId, date: dayLog.date, character_id: policy.characterId, source }
  if (source === 'explicit')
    runFields.turn_id = opts.turnId
  await store.event('run_started', runFields)

  const accepted: string[] = []
  const merged: string[] = []
  const corrected: string[] = []
  const skipped: [string, string][] = []
  for (const candidate of candidates) {
    const fields = [candidate.content, candidate.category, ...candidate.keywords, ...candidate.sourceTurnIds, candidate.corrects ?? '']
    if (fields.some(field => neverRememberHit(field, policy))) {
      await store.event('fact_skipped', { run_id: runId, reason: 'never_remember' })
      skipped.push([candidate.content, 'never_remember'])
      continue
    }
    if (!policy.remember.includes(candidate.category)) {
      await store.event('fact_skipped', { run_id: runId, reason: 'category', content: candidate.content })
      skipped.push([candidate.content, 'category'])
      continue
    }
    if (candidate.corrects) {
      const fact = await store.correct(candidate.corrects, candidate.content, candidate.sourceTurnIds[0], {
        keywords: candidate.keywords,
        weight: categoryWeight(candidate.category),
      })
      if (fact == null) {
        await store.event('fact_skipped', {
          run_id: runId,
          reason: 'correct_target_missing',
          content: candidate.content,
          corrects: candidate.corrects,
        })
        skipped.push([candidate.content, 'correct_target_missing'])
        continue
      }
      corrected.push(fact.factId)
      continue
    }
    const existing = findExisting(store, candidate)
    if (existing) {
      await store.noteMention(existing.factId, candidate.sourceTurnIds[0], categoryWeight(existing.category))
      merged.push(existing.factId)
      continue
    }
    const factId = store.nextFactId()
    const strength = categoryWeight(candidate.category)
    await store.event('fact_accepted', {
      run_id: runId,
      fact_id: factId,
      content: candidate.content,
      category: candidate.category,
      keywords: candidate.keywords,
      source_turn_ids: candidate.sourceTurnIds,
      strength,
    })
    store.facts.set(factId, {
      factId,
      content: candidate.content,
      category: candidate.category,
      keywords: [...candidate.keywords],
      sourceTurnIds: [...candidate.sourceTurnIds],
      strength,
      lastMentionedAt: now.toISOString(),
      createdAt: now.toISOString(),
      mentionCount: 1,
      revisions: [],
    })
    accepted.push(factId)
  }

  const archived = await sweep(store, policy.halfLifeDays, runId)
  await store.event('run_completed', {
    ...runFields,
    accepted,
    merged,
    corrected,
    skipped: skipped.map(([content, reason]) => [reason === 'never_remember' ? '' : content, reason]),
    archived,
  })
  return { duplicate: false, runId, accepted, merged, corrected, skipped, archived }
}
