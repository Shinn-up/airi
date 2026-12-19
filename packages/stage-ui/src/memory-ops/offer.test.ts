import type { LedgerEvent } from './types'

import { parseISO } from 'date-fns'
import { describe, expect, it } from 'vitest'

import { buildOfferTable, DEFAULT_COOLDOWN_DAYS, MAX_OFFERS_PER_TURN, scanOffer } from './offer'

// 口径与 airi-ops-demo memory/offer.py 逐字对齐（T12，slice-06）。

function makeLedger(iso = '2026-12-15T09:00:00') {
  const events: LedgerEvent[] = []
  const current = parseISO(iso)
  return {
    events,
    event: async (type: string, fields: Record<string, unknown> = {}) => {
      const entry: LedgerEvent = { ts: current.toISOString(), type, ...fields }
      events.push(entry)
      return entry
    },
    eventsOf: (type: string) => events.filter(event => event.type === type),
  }
}

const RECIPES = [
  { id: 'competitor-analysis', proactive_offer: { min_level: 'L2', trigger_keywords: ['周报', '竞品'], trigger_categories: ['反复提及的烦恼'] } },
  { id: 'data-clean', proactive_offer: { min_level: 'L2', trigger_keywords: ['清洗数据'] } },
  { id: 'deck-polish', proactive_offer: { min_level: 'L3', trigger_keywords: ['汇报'] } },
]

const neverAvoided = () => false

describe('t12 触发表编译（ADR-005 字段完整性）', () => {
  it('缺省冷却 14 天，触发类别缺省空表', () => {
    const table = buildOfferTable(RECIPES)
    expect(table.map(entry => entry.recipeId)).toEqual(['competitor-analysis', 'data-clean', 'deck-polish'])
    expect(table[0]!.cooldownDays).toBe(DEFAULT_COOLDOWN_DAYS)
    expect(DEFAULT_COOLDOWN_DAYS).toBe(14)
    expect(table[0]!.triggerCategories).toEqual(['反复提及的烦恼'])
    expect(table[1]!.triggerCategories).toEqual([])
  })

  it('坏 recipe 抛错：缺触发条件、非法档位、缺 frontmatter', () => {
    expect(() => buildOfferTable([{ id: 'x', proactive_offer: { min_level: 'L2' } }])).toThrow()
    expect(() => buildOfferTable([{ id: 'y', proactive_offer: { min_level: 'L4', triggerKeywords: ['a'] } }])).toThrow()
    expect(() => buildOfferTable([{ id: 'z' }])).toThrow()
    expect(() => buildOfferTable([{ id: 'w', proactive_offer: { min_level: 'L2', triggerKeywords: ['ok'], cooldownDays: 0 } }])).toThrow()
  })
})

describe('t12 逐轮扫描', () => {
  it('l1 恒零 offer（AC-22）', async () => {
    const ledger = makeLedger()
    const out = await scanOffer(ledger, 'L1', '这周的周报还没写', [], buildOfferTable(RECIPES), neverAvoided, new Date('2026-12-15T09:00:00'))
    expect(out).toEqual([])
    expect(ledger.eventsOf('offer')).toEqual([])
  })

  it('关键词命中落 offer 事件（AC-23）', async () => {
    const ledger = makeLedger()
    const out = await scanOffer(ledger, 'L2', '竞品又发新版了，头大', [], buildOfferTable(RECIPES), neverAvoided, new Date('2026-12-15T09:00:00'))
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ recipe_id: 'competitor-analysis', trigger: 'keyword', trigger_key: '竞品', level: 'L2' })
    expect(ledger.eventsOf('offer')).toEqual(out)
  })

  it('事实类别命中 trigger=fact', async () => {
    const ledger = makeLedger()
    const out = await scanOffer(ledger, 'L2', '唉', ['反复提及的烦恼'], buildOfferTable(RECIPES), neverAvoided, new Date('2026-12-15T09:00:00'))
    expect(out[0]).toMatchObject({ trigger: 'fact', trigger_key: '反复提及的烦恼' })
  })

  it('回避话题零提议（AC-23）', async () => {
    const ledger = makeLedger()
    const avoided = (topic: string) => topic === '竞品' || topic === '反复提及的烦恼'
    const out = await scanOffer(ledger, 'L2', '竞品又发新版了', ['反复提及的烦恼'], buildOfferTable(RECIPES), avoided, new Date('2026-12-15T09:00:00'))
    expect(out).toEqual([])
    expect(ledger.eventsOf('offer')).toEqual([])
  })

  it('冷却期内抑制、期满再提（AC-24）', async () => {
    const ledger = makeLedger()
    await scanOffer(ledger, 'L2', '帮我看看竞品', [], buildOfferTable(RECIPES), neverAvoided, new Date('2026-12-15T09:00:00'))
    const day3 = new Date('2026-12-18T09:00:00')
    expect(await scanOffer(ledger, 'L2', '又是烦心事', ['反复提及的烦恼'], buildOfferTable(RECIPES), neverAvoided, day3)).toEqual([])
    const day14 = new Date('2026-12-29T09:00:00')
    expect(await scanOffer(ledger, 'L2', '又是烦心事', ['反复提及的烦恼'], buildOfferTable(RECIPES), neverAvoided, day14)).toHaveLength(1)
  })

  it('拒绝启动冷却；关键词再提清冷却并跟进（AC-24）', async () => {
    const ledger = makeLedger()
    const [offer] = await scanOffer(ledger, 'L2', '竞品又发新版了', [], buildOfferTable(RECIPES), neverAvoided, new Date('2026-12-15T09:00:00'))
    await ledger.event('offer_rejected', { recipe_id: offer!.recipe_id })
    const day2 = new Date('2026-12-16T09:00:00')
    expect(await scanOffer(ledger, 'L2', '唉', ['反复提及的烦恼'], buildOfferTable(RECIPES), neverAvoided, day2)).toEqual([])
    const out = await scanOffer(ledger, 'L2', '竞品那边又有动静', [], buildOfferTable(RECIPES), neverAvoided, day2)
    expect(out).toHaveLength(1)
    expect(ledger.eventsOf('offer_cooldown_cleared')).toHaveLength(1)
  })

  it('正面回应清冷却（AC-24）', async () => {
    const ledger = makeLedger()
    const [offer] = await scanOffer(ledger, 'L2', '帮我看看竞品', [], buildOfferTable(RECIPES), neverAvoided, new Date('2026-12-15T09:00:00'))
    await ledger.event('offer_accepted', { recipe_id: offer!.recipe_id })
    const day1 = new Date('2026-12-16T09:00:00')
    expect(await scanOffer(ledger, 'L2', '竞品继续给我压力', [], buildOfferTable(RECIPES), neverAvoided, day1)).toHaveLength(1)
  })

  it('档位门槛：L3 特权的 recipe 在 L2 命中不提', async () => {
    const ledger = makeLedger()
    const out = await scanOffer(ledger, 'L2', '下周要汇报了', [], buildOfferTable(RECIPES), neverAvoided, new Date('2026-12-15T09:00:00'))
    expect(out).toEqual([])
  })

  it('同轮多命中按表序截断到 2 条', async () => {
    const ledger = makeLedger()
    const recipes = Array.from({ length: 3 }, (_, i) => ({ id: `r${i}`, proactive_offer: { min_level: 'L2' as const, triggerKeywords: ['烦'] } }))
    const out = await scanOffer(ledger, 'L2', '烦死了', [], buildOfferTable(recipes), neverAvoided, new Date('2026-12-15T09:00:00'))
    expect(out.map(event => event.recipe_id)).toEqual(['r0', 'r1'])
    expect(out).toHaveLength(MAX_OFFERS_PER_TURN)
  })
})
