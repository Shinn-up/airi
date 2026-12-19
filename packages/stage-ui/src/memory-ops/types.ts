export interface FactRevision {
  content: string
  sourceTurnIds: string[]
  supersededAt: string
}

export interface Fact {
  factId: string
  content: string
  category: string
  keywords: string[]
  sourceTurnIds: string[]
  strength: number
  /** ISO 字符串，账本与快照统一用字符串存时间 */
  lastMentionedAt: string
  createdAt: string
  mentionCount: number
  revisions: FactRevision[]
}

export interface LedgerEvent {
  ts: string
  type: string
  [field: string]: unknown
}

export interface Turn {
  id: string
  role: string
  text: string
}

export interface Candidate {
  content: string
  category: string
  keywords: string[]
  sourceTurnIds: string[]
  corrects?: string
}

export interface AvoidanceIntent {
  topic: string
  sourceTurnId: string
}

export interface DayLog {
  date: string
  turns: Turn[]
  candidates: Candidate[]
  avoidanceIntents?: AvoidanceIntent[]
}

export interface AvoidanceEntry extends AvoidanceIntent {
  createdAt: string
}

export interface MemoryOpsPolicy {
  remember: string[]
  neverRemember: string[]
  halfLifeDays: number
  characterId: string
}

export interface RecallHit {
  factId: string
  content: string
  category: string
  sourceTurnIds: string[]
  effectiveStrength: number
  avoided: boolean
  tier?: 'hot' | 'cold'
}
