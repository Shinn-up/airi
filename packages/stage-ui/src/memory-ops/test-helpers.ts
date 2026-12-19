import type { DayLog, MemoryOpsPolicy } from './types'

import memoryDriver from 'unstorage/drivers/memory'

import { parseISO } from 'date-fns'
import { createStorage } from 'unstorage'

import fixturesJson from './fixtures/day-logs.json'

export const fixtures = fixturesJson as unknown as Record<string, DayLog>

/** 与 airi-ops-demo cards/xiaoyu.json 的 memory_policy 对齐（正则来自 policy.py 默认值） */
export const POLICY: MemoryOpsPolicy = {
  remember: ['饮食禁忌', '重要日期', '反复提及的烦恼', '共同经历的事件'],
  neverRemember: [String.raw`\d{17}[\dXx]`, String.raw`\d{16,19}`, String.raw`密码\s*[:：]?\s*\S+`],
  halfLifeDays: 14,
  characterId: 'xiaoyu',
}

export const HALF = POLICY.halfLifeDays

export const EMPTY_DAY: DayLog = { date: '2027-01-20', turns: [], candidates: [] }

export function stubExtractor(log: DayLog) {
  return log.candidates
}

export class Clock {
  private current: Date
  constructor(iso: string) {
    this.current = parseISO(iso)
  }

  now = (): Date => this.current
  set(iso: string): void {
    this.current = parseISO(iso)
  }
}

export function newStorage() {
  return createStorage({ driver: memoryDriver() })
}

/** 25 条同库候选，压 top-K 与 search 补位（对应 k_pressure_day） */
export function kPressureDay(): DayLog {
  return {
    date: '2026-12-01',
    turns: Array.from({ length: 25 }, (_, i) => ({ id: `t${i + 1}`, role: 'user', text: `事实${i + 1}` })),
    // 内容两两 bigram Jaccard < 0.6，避开 T18 近重复归并，保住 25 条独立事实的前提（与 Python k_pressure_day 同步）。
    candidates: Array.from({ length: 25 }, (_, i) => ({
      content: `语料${String(i + 1).padStart(2, '0')}样本${String(i + 1).padStart(2, '0')}终`,
      category: '饮食禁忌',
      keywords: [`kw${String(i + 1).padStart(2, '0')}`],
      sourceTurnIds: [`t${i + 1}`],
    })),
  }
}
