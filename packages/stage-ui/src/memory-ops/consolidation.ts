import type { MemoryOpsStore } from './store'
import type { Candidate, DayLog, Fact, MemoryOpsPolicy } from './types'

import { categoryWeight } from './decay'
import { neverRememberHit } from './policy'
import { sweep } from './sweep'

export type Extractor = (log: DayLog) => Candidate[]

export interface ConsolidateResult {
  duplicate: boolean
  runId: string
  accepted: string[]
  merged: string[]
  corrected: string[]
  skipped: [string, string][]
  archived: string[]
}

function findExisting(store: MemoryOpsStore, candidate: Candidate): Fact | undefined {
  for (const fact of [...store.facts.values(), ...store.cold.values()]) {
    if (fact.category === candidate.category && fact.keywords.some(kw => candidate.keywords.includes(kw)))
      return fact
  }
  return undefined
}

/** 幂等键 (date, characterId)：同一日重复触发只跑一次（P1-AC-01） */
export async function consolidate(
  store: MemoryOpsStore,
  dayLog: DayLog,
  extractor: Extractor,
  policy: MemoryOpsPolicy,
): Promise<ConsolidateResult> {
  for (const e of store.eventsOf('run_completed')) {
    if (e.date === dayLog.date && e.character_id === policy.characterId) {
      return {
        duplicate: true,
        runId: String(e.run_id),
        accepted: [],
        merged: [],
        corrected: [],
        skipped: [],
        archived: [],
      }
    }
  }

  const now = store.now()
  const runId = `run-${dayLog.date}-${policy.characterId}`
  await store.event('run_started', { run_id: runId, date: dayLog.date, character_id: policy.characterId })

  const accepted: string[] = []
  const merged: string[] = []
  const corrected: string[] = []
  const skipped: [string, string][] = []
  for (const candidate of extractor(dayLog)) {
    if (!policy.remember.includes(candidate.category)) {
      await store.event('fact_skipped', { run_id: runId, reason: 'category', content: candidate.content })
      skipped.push([candidate.content, 'category'])
      continue
    }
    if (neverRememberHit(candidate.content, policy)) {
      await store.event('fact_skipped', { run_id: runId, reason: 'never_remember', content: candidate.content })
      skipped.push([candidate.content, 'never_remember'])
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
    run_id: runId,
    date: dayLog.date,
    character_id: policy.characterId,
    accepted,
    merged,
    corrected,
    skipped,
    archived,
  })
  return { duplicate: false, runId, accepted, merged, corrected, skipped, archived }
}
