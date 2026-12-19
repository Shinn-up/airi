import { describe, expect, it } from 'vitest'

import { deriveProfile, profileLines } from './profile'

// T40 用户画像投影（slice-12）：逐条镜像 airi-ops-demo tests/unit/test_profile.py。

const FACTS = [
  { factId: 'F01', content: '用户对芒果过敏', category: '饮食禁忌' },
  { factId: 'F02', content: '用户生日想吃自制蛋糕', category: '重要日期' },
  { factId: 'F03', content: '用户最近失眠', category: '反复提及的烦恼' },
  { factId: 'F04', content: '一起去了海边', category: '共同经历的事件' },
  { factId: 'F05', content: '养了一只猫', category: '其他类别' },
]
const REL = { level: 'L2', days: 12, shares: 3 }

describe('profile', () => {
  it('t40 按类别归槽未知落 other', () => {
    const profile = deriveProfile(FACTS, ['猫'], REL)
    expect(profile.dietaryRestrictions.map(f => f.factId)).toEqual(['F01'])
    expect(profile.importantDates.map(f => f.factId)).toEqual(['F02'])
    expect(profile.worries.map(f => f.factId)).toEqual(['F03'])
    expect(profile.sharedExperiences.map(f => f.factId)).toEqual(['F04'])
    expect(profile.other.map(f => f.factId)).toEqual(['F05'])
    expect(profile.avoidance).toEqual(['猫'])
    expect(profile.relationship).toEqual(REL)
  })

  it('t40 去重并按 factId 排序', () => {
    const dup = [...FACTS, { factId: 'F01', content: '用户对芒果过敏', category: '饮食禁忌' }]
    const profile = deriveProfile([...dup].reverse(), [], REL)
    expect(profile.dietaryRestrictions).toHaveLength(1)
    expect(profile.sharedExperiences.map(f => f.factId)).toEqual(['F04'])
  })

  it('t40 行格式化与截断', () => {
    const many = [
      { factId: 'F01', content: '事项一', category: '反复提及的烦恼' },
      { factId: 'F02', content: '事项二', category: '反复提及的烦恼' },
      { factId: 'F03', content: '事项三', category: '反复提及的烦恼' },
    ]
    const text = profileLines(deriveProfile(many, ['猫'], REL)).join('\n')
    expect(text).toContain('反复提及的烦恼')
    expect(text).toContain('F01')
    expect(text).not.toContain('F03')
    expect(text).toContain('等 3 条')
    expect(text).toContain('回避话题')
    expect(text).toContain('已相处 12 天')
  })

  it('t40 空画像返回 []，有关系积累即有内容', () => {
    expect(profileLines(deriveProfile([], [], { level: 'L1', days: 0, shares: 0 }))).toEqual([])
    expect(profileLines(deriveProfile([], [], { level: 'L1', days: 3, shares: 0 }))).toHaveLength(1)
  })
})
