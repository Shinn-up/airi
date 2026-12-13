import type { Fact } from './types'

import { parseISO } from 'date-fns'

/** 与 airi-ops-demo memory/decay.py 对齐；参数为首跑定标占位（ADR-002） */
export const WEIGHTS: Record<string, number> = {
  饮食禁忌: 1.0,
  重要日期: 0.9,
  反复提及的烦恼: 0.8,
  共同经历的事件: 0.7,
}
export const RECALL_THRESHOLD = 0.5
export const ARCHIVE_FLOOR = 0.1
export const RECALL_K = 20
export const MENTION_BONUS = 0.1
export const STRENGTH_CAP = 1.5

export function categoryWeight(category: string): number {
  return WEIGHTS[category] ?? 0.5
}

export function recallThreshold(): number {
  return RECALL_THRESHOLD
}

export function archiveFloor(): number {
  return ARCHIVE_FLOOR
}

export function recallK(): number {
  return RECALL_K
}

/** 衰减是读取时的纯函数：eff = strength × 0.5^(距上次提及天数 / 半衰期) */
export function effectiveStrength(fact: Fact, now: Date, halfLifeDays: number): number {
  const days = (now.getTime() - parseISO(fact.lastMentionedAt).getTime()) / 86_400_000
  return fact.strength * (0.5 ** (days / halfLifeDays))
}
