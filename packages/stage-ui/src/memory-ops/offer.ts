import type { IntimacyLevel } from './gating'
import type { IntimacyOpsLedger } from './intimacy-ops'
import type { LedgerEvent } from './types'

import { differenceInCalendarDays, parseISO } from 'date-fns'

/**
 * T12 主动提议触发表与冷却（口径与 airi-ops-demo memory/offer.py 逐字对齐，ADR-005）。
 * 触发表来自 recipe frontmatter 的 proactive_offer（角色卡 ops 演示期扩展位，类型
 * unknown[]，防御式解析；字段坏 → 抛错，模型不得许愿不存在的能力）。
 * 账本事件字段保持 snake_case，与 Python 侧同 schema。
 */

export const DEFAULT_COOLDOWN_DAYS = 14
export const MAX_OFFERS_PER_TURN = 2

const LEVEL_RANK: Record<IntimacyLevel, number> = { L1: 1, L2: 2, L3: 3 }

export interface OfferEntry {
  recipeId: string
  minLevel: IntimacyLevel
  triggerKeywords: string[]
  triggerCategories: string[]
  cooldownDays: number
}

function field<T>(record: Record<string, unknown>, ...names: string[]): T | undefined {
  for (const name of names) {
    if (record[name] !== undefined)
      return record[name] as T
  }
  return undefined
}

function stringList(value: unknown, label: string, recipeId: string): string[] {
  if (value == null)
    return []
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || item === ''))
    throw new TypeError(`recipe ${recipeId} ${label} 必须为非空字符串列表`)
  return [...value] as string[]
}

export function buildOfferTable(recipes: unknown[]): OfferEntry[] {
  if (!Array.isArray(recipes))
    throw new TypeError('recipes 必须为列表')
  return recipes.map((raw) => {
    if (typeof raw !== 'object' || raw == null)
      throw new TypeError('recipe 必须为含 id 的 dict')
    const recipe = raw as Record<string, unknown>
    const recipeId = recipe.id
    if (typeof recipeId !== 'string' || recipeId === '')
      throw new TypeError('recipe 必须含 id')
    const offer = recipe.proactive_offer ?? recipe.proactiveOffer
    if (typeof offer !== 'object' || offer == null)
      throw new TypeError(`recipe ${recipeId} 缺 proactive_offer`)
    const declared = offer as Record<string, unknown>
    const minLevel = field<IntimacyLevel>(declared, 'min_level', 'minLevel')
    if (minLevel == null || !(minLevel in LEVEL_RANK))
      throw new TypeError(`recipe ${recipeId} min_level 非法: ${String(minLevel)}`)
    const triggerKeywords = stringList(field(declared, 'trigger_keywords', 'triggerKeywords'), 'trigger_keywords', recipeId)
    const triggerCategories = stringList(field(declared, 'trigger_categories', 'triggerCategories'), 'trigger_categories', recipeId)
    if (triggerKeywords.length === 0 && triggerCategories.length === 0)
      throw new TypeError(`recipe ${recipeId} 两类触发条件全缺`)
    const cooldownDays = field<number>(declared, 'cooldown_days', 'cooldownDays') ?? DEFAULT_COOLDOWN_DAYS
    if (!Number.isInteger(cooldownDays) || cooldownDays <= 0)
      throw new TypeError(`recipe ${recipeId} cooldown_days 必须为正整数`)
    return { recipeId, minLevel, triggerKeywords, triggerCategories, cooldownDays }
  })
}

function match(entry: OfferEntry, userText: string, factCategories: string[]): { trigger: string, key: string } | undefined {
  for (const keyword of entry.triggerKeywords) {
    if (userText.includes(keyword))
      return { trigger: 'keyword', key: keyword }
  }
  for (const category of entry.triggerCategories) {
    if (factCategories.includes(category))
      return { trigger: 'fact', key: category }
  }
  return undefined
}

function cooldownState(ledger: IntimacyOpsLedger, recipeId: string): { lastTs: string, accepted: boolean } {
  let lastTs = ''
  for (const event of [...ledger.eventsOf('offer'), ...ledger.eventsOf('offer_rejected')]) {
    if (event.recipe_id === recipeId && event.ts > lastTs)
      lastTs = event.ts as string
  }
  if (lastTs === '')
    return { lastTs, accepted: false }
  const accepted = ledger.eventsOf('offer_accepted').some(event => event.recipe_id === recipeId && event.ts >= lastTs)
  return { lastTs, accepted }
}

/**
 * 逐轮扫描：L1 恒零（AC-22）→ 档位门槛 → 关键词/事实命中 → 回避闸（AC-23）→
 * 冷却闸（AC-24：accepted 或冷却内关键词再提视为清冷却）→ 落 offer 事件，同轮至多 2 条。
 */
export async function scanOffer(
  ledger: IntimacyOpsLedger,
  level: IntimacyLevel,
  userText: string,
  factCategories: string[],
  table: OfferEntry[],
  isAvoided: (topic: string) => boolean,
  now: Date,
): Promise<LedgerEvent[]> {
  if (level === 'L1')
    return []
  const created: LedgerEvent[] = []
  for (const entry of table) {
    if (LEVEL_RANK[level] < LEVEL_RANK[entry.minLevel])
      continue
    const hit = match(entry, userText, factCategories)
    if (hit == null || isAvoided(hit.key))
      continue
    const { lastTs, accepted } = cooldownState(ledger, entry.recipeId)
    const inCooldown = lastTs !== '' && differenceInCalendarDays(now, parseISO(lastTs)) < entry.cooldownDays
    if (inCooldown && !accepted) {
      const remention = hit.trigger === 'keyword'
        && ledger.eventsOf('offer').some(event => event.recipe_id === entry.recipeId)
      if (!remention)
        continue
      await ledger.event('offer_cooldown_cleared', { recipe_id: entry.recipeId, reason: 'remention' })
    }
    const event = await ledger.event('offer', { recipe_id: entry.recipeId, trigger: hit.trigger, trigger_key: hit.key, level })
    created.push(event as LedgerEvent)
    if (created.length >= MAX_OFFERS_PER_TURN)
      break
  }
  return created
}
