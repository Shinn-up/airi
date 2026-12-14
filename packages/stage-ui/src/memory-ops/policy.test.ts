import { describe, expect, it } from 'vitest'

import { mergeCardMemoryPolicy } from './policy'
import { POLICY } from './test-helpers'

// slice-02 已知差异5 兑现：角色卡 extensions.airi.ops.memory_policy 的覆盖读取（纯函数）。

describe('t19 前置 memory_policy 覆盖读取', () => {
  it('卡片给出 remember 与 review_cycle_days 时覆盖基线，缺省项回退', () => {
    const merged = mergeCardMemoryPolicy(POLICY, {
      memory_policy: { remember: ['饮食禁忌'], review_cycle_days: 30 },
    })
    expect(merged.remember).toEqual(['饮食禁忌'])
    expect(merged.halfLifeDays).toBe(30)
    expect(merged.neverRemember).toEqual(POLICY.neverRemember)
    expect(merged.characterId).toBe(POLICY.characterId)
  })

  it('卡片没有 ops 段或字段坏值时整体回退基线', () => {
    expect(mergeCardMemoryPolicy(POLICY, undefined)).toEqual(POLICY)
    expect(mergeCardMemoryPolicy(POLICY, { memory_policy: { review_cycle_days: '两周' } })).toEqual(POLICY)
    expect(mergeCardMemoryPolicy(POLICY, { memory_policy: { remember: '饮食禁忌' } })).toEqual(POLICY)
  })
})
