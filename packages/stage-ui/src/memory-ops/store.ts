import type { Storage } from 'unstorage'

import type { AvoidanceEntry, Fact, LedgerEvent } from './types'

import { categoryWeight, MENTION_BONUS, STRENGTH_CAP } from './decay'
import { withMemoryLock } from './lock'

export interface StoreOptions {
  storage: Storage
  /** JS 类实例不可调用，时钟契约用 { now() } 对应 Python 可调用 Clock */
  clock: { now: () => Date }
  /** Production uses a separate lock for each persona. */
  withLock?: <T>(fn: () => Promise<T>) => Promise<T>
}

const passthrough = <T>(fn: () => Promise<T>) => fn()

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * 账本优先（append-only，按月分段键 ledger/<yyyy-mm>）+ 快照尾部重放。
 * 事件字段名保持 snake_case（与 airi-ops-demo 参考实现的账本格式互通），内存 Fact 为 camelCase。
 */
export class MemoryOpsStore {
  facts = new Map<string, Fact>()
  cold = new Map<string, Fact>()
  avoidance: AvoidanceEntry[] = []
  removed = new Map<string, string>()
  ledger: LedgerEvent[] = []

  private storage: Storage
  private clock: { now: () => Date }
  private lock: <T>(fn: () => Promise<T>) => Promise<T>
  private segments = new Map<string, LedgerEvent[]>()

  constructor(options: StoreOptions) {
    this.storage = options.storage
    this.clock = options.clock
    this.lock = options.withLock ?? (fn => withMemoryLock('airi:memory-ops:default', fn))
  }

  static async open(options: StoreOptions): Promise<MemoryOpsStore> {
    const store = new MemoryOpsStore(options)
    await store.lock(() => store.load())
    return store
  }

  now(): Date {
    return this.clock.now()
  }

  private segmentKey(d: Date): string {
    // unstorage 会把 '/' 规范化成 ':'，直接用其规范形态作键
    return `ledger:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  }

  private async load(): Promise<void> {
    const keys = (await this.storage.getKeys()).filter(k => k.startsWith('ledger:')).sort()
    for (const key of keys) {
      const entries = clone((await this.storage.getItem(key) as LedgerEvent[] | null) ?? [])
      this.segments.set(key, entries)
      this.ledger.push(...entries)
    }
    let start = 0
    const raw = await this.storage.getItem('snapshot')
    if (raw) {
      const snap = clone(raw as {
        ledgerLen: number
        facts: Fact[]
        cold: Fact[]
        avoidance: AvoidanceEntry[]
        removed: Record<string, string>
      })
      for (const f of snap.facts) this.facts.set(f.factId, f)
      for (const f of snap.cold) this.cold.set(f.factId, f)
      this.avoidance = snap.avoidance
      this.removed = new Map(Object.entries(snap.removed))
      start = snap.ledgerLen
    }
    for (const entry of this.ledger.slice(start))
      this.apply(entry)
  }

  // Replay only the tail that other windows appended since our last write.
  private async catchUp(): Promise<void> {
    const keys = (await this.storage.getKeys()).filter(key => key.startsWith('ledger:')).sort()
    const last = [...this.segments.keys()].at(-1)
    for (const key of keys) {
      if (last && key < last)
        continue
      const offset = this.segments.get(key)?.length ?? 0
      const entries = await this.storage.getItem<LedgerEvent[]>(key) ?? []
      for (const entry of entries.slice(offset)) {
        this.apply(entry)
        this.ledger.push(entry)
      }
      this.segments.set(key, entries)
    }
  }

  async withWriteLock<T>(write: (store: MemoryOpsStore) => Promise<T>): Promise<T> {
    if (this.lock === passthrough)
      return write(this)
    return this.lock(async () => {
      await this.catchUp()
      // Only this callback can reuse the lock. Other callers still queue on this instance.
      const scoped = new MemoryOpsStore({ storage: this.storage, clock: this.clock, withLock: passthrough })
      scoped.facts = this.facts
      scoped.cold = this.cold
      scoped.avoidance = this.avoidance
      scoped.removed = this.removed
      scoped.ledger = this.ledger
      scoped.segments = this.segments
      return write(scoped)
    })
  }

  eventsOf(type: string): LedgerEvent[] {
    return this.ledger.filter(e => e.type === type)
  }

  async event(type: string, fields: Record<string, unknown> = {}): Promise<LedgerEvent> {
    if (this.lock !== passthrough)
      return this.withWriteLock(store => store.event(type, fields))
    const entry: LedgerEvent = { ts: this.now().toISOString(), type }
    for (const [k, v] of Object.entries(fields)) {
      if (v !== undefined)
        entry[k] = v
    }
    const key = this.segmentKey(this.now())
    const segment = [...(this.segments.get(key) ?? []), entry]
    await this.storage.setItem(key, segment)
    this.segments.set(key, segment)
    this.ledger.push(entry)
    return entry
  }

  private apply(e: LedgerEvent): void {
    const ts = e.ts
    switch (e.type) {
      case 'fact_accepted': {
        this.facts.set(e.fact_id as string, {
          factId: e.fact_id as string,
          content: e.content as string,
          category: e.category as string,
          keywords: [...(e.keywords as string[])],
          sourceTurnIds: [...(e.source_turn_ids as string[])],
          strength: e.strength as number,
          lastMentionedAt: ts,
          createdAt: ts,
          mentionCount: 1,
          revisions: [],
        })
        break
      }
      case 'mention_restrengthen': {
        const factId = e.fact_id as string
        const turnId = e.source_turn_id as string
        const fact = e.revived ? this.cold.get(factId) : this.facts.get(factId)
        if (fact == null)
          return
        if (e.revived)
          this.cold.delete(factId)
        this.facts.set(factId, fact)
        fact.strength = e.strength as number
        fact.mentionCount = e.mention_count as number
        fact.lastMentionedAt = ts
        if (!fact.sourceTurnIds.includes(turnId))
          fact.sourceTurnIds.push(turnId)
        break
      }
      case 'fact_archived': {
        const factId = e.fact_id as string
        const fact = this.facts.get(factId)
        if (fact == null)
          return
        this.facts.delete(factId)
        this.cold.set(factId, fact)
        break
      }
      case 'avoidance_added': {
        this.avoidance.push({ topic: e.topic as string, createdAt: ts, sourceTurnId: e.source_turn_id as string })
        break
      }
      case 'fact_corrected': {
        const factId = e.fact_id as string
        const turnId = e.source_turn_id as string
        let fact = this.facts.get(factId)
        if (fact == null) {
          fact = this.cold.get(factId)
          if (fact == null)
            return
          this.cold.delete(factId)
          this.facts.set(factId, fact)
        }
        fact.revisions.push({ content: e.old_content as string, sourceTurnIds: [...fact.sourceTurnIds], supersededAt: ts })
        fact.content = e.new_content as string
        fact.keywords = [...(e.keywords as string[])]
        fact.strength = e.strength as number
        fact.mentionCount = e.mention_count as number
        fact.lastMentionedAt = ts
        if (!fact.sourceTurnIds.includes(turnId))
          fact.sourceTurnIds.push(turnId)
        break
      }
      case 'fact_removed': {
        for (const fid of e.ids as string[]) {
          this.facts.delete(fid)
          this.cold.delete(fid)
          this.removed.set(fid, ts)
        }
        break
      }
    }
  }

  async writeSnapshot(): Promise<void> {
    if (this.lock !== passthrough)
      return this.withWriteLock(store => store.writeSnapshot())
    const snap = {
      ledgerLen: this.ledger.length,
      facts: [...this.facts.values()],
      cold: [...this.cold.values()],
      avoidance: this.avoidance,
      removed: Object.fromEntries(this.removed),
    }
    await this.storage.setItem('snapshot', clone(snap))
  }

  /** 编号跨热/冷/墓碑取最大值，删除后不复用（P1-AC-16） */
  nextFactId(): string {
    const nums = [...this.facts.keys(), ...this.cold.keys(), ...this.removed.keys()]
      .filter(k => /^F\d+$/.test(k))
      .map(k => Number(k.slice(1)))
    return `F${String(Math.max(0, ...nums) + 1).padStart(2, '0')}`
  }

  async addAvoidance(topic: string, turnId: string): Promise<void> {
    if (this.lock !== passthrough)
      return this.withWriteLock(store => store.addAvoidance(topic, turnId))
    await this.event('avoidance_added', { topic, source_turn_id: turnId })
    this.avoidance.push({ topic, createdAt: this.now().toISOString(), sourceTurnId: turnId })
  }

  isAvoided(fact: Fact): boolean {
    return this.avoidance.some(a => fact.keywords.includes(a.topic) || fact.content.includes(a.topic))
  }

  async noteMention(factId: string, turnId: string, weight: number): Promise<void> {
    if (this.lock !== passthrough)
      return this.withWriteLock(store => store.noteMention(factId, turnId, weight))
    const revived = this.cold.has(factId)
    const fact = revived ? this.cold.get(factId) : this.facts.get(factId)
    if (fact == null)
      throw new Error(`unknown fact: ${factId}`)
    const count = fact.mentionCount + 1
    const strength = Math.min(STRENGTH_CAP, weight + MENTION_BONUS * count)
    await this.event('mention_restrengthen', {
      fact_id: factId,
      source_turn_id: turnId,
      weight,
      strength,
      mention_count: count,
      revived,
    })
    if (revived) {
      this.cold.delete(factId)
      this.facts.set(factId, fact)
    }
    fact.mentionCount = count
    fact.strength = strength
    fact.lastMentionedAt = this.now().toISOString()
    if (!fact.sourceTurnIds.includes(turnId))
      fact.sourceTurnIds.push(turnId)
  }

  /** 纠正覆盖（P1-AC-13）：新版本为当前事实，修订日志留旧版与源轮次；纠正也算提及 */
  async correct(
    factId: string,
    newContent: string,
    sourceTurnId: string,
    opts: { keywords?: string[], weight?: number } = {},
  ): Promise<Fact | null> {
    if (this.lock !== passthrough)
      return this.withWriteLock(store => store.correct(factId, newContent, sourceTurnId, opts))
    const revived = this.cold.has(factId)
    const fact = revived ? this.cold.get(factId) : this.facts.get(factId)
    if (fact == null) {
      await this.event('correct_failed', { fact_id: factId, reason: 'not_found', source_turn_id: sourceTurnId })
      return null
    }
    const count = fact.mentionCount + 1
    const w = opts.weight ?? categoryWeight(fact.category)
    const strength = Math.min(STRENGTH_CAP, w + MENTION_BONUS * count)
    const newKeywords = opts.keywords ? [...opts.keywords] : [...fact.keywords]
    await this.event('fact_corrected', {
      fact_id: factId,
      old_content: fact.content,
      new_content: newContent,
      source_turn_id: sourceTurnId,
      keywords: newKeywords,
      strength,
      mention_count: count,
      revived,
    })
    if (revived) {
      this.cold.delete(factId)
      this.facts.set(factId, fact)
    }
    fact.revisions.push({ content: fact.content, sourceTurnIds: [...fact.sourceTurnIds], supersededAt: this.now().toISOString() })
    fact.content = newContent
    fact.keywords = newKeywords
    fact.strength = strength
    fact.mentionCount = count
    fact.lastMentionedAt = this.now().toISOString()
    if (!fact.sourceTurnIds.includes(sourceTurnId))
      fact.sourceTurnIds.push(sourceTurnId)
    return fact
  }

  /** 平台隐私能力：墓碑跨分段生效，replay 后不复活（P1-AC-16） */
  async remove(ids: string[]): Promise<void> {
    if (this.lock !== passthrough)
      return this.withWriteLock(store => store.remove(ids))
    await this.event('fact_removed', { ids: [...ids] })
    for (const fid of ids) {
      this.facts.delete(fid)
      this.cold.delete(fid)
      this.removed.set(fid, this.now().toISOString())
    }
  }
}
