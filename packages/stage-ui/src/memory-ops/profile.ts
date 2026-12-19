/**
 * T40 用户画像投影（slice-12）：镜像 airi-ops-demo memory/profile.py。
 * 账本事实的再组织（纯派生零新存储）；不猜偏好，未知类别落 other 不丢。
 */

export interface ProfileFact {
  factId: string
  content: string
  category: string
}

export interface ProfileItem {
  factId: string
  content: string
}

export interface ProfileRelationship {
  level: string
  days: number
  shares: number
}

export interface Profile {
  dietaryRestrictions: ProfileItem[]
  importantDates: ProfileItem[]
  worries: ProfileItem[]
  sharedExperiences: ProfileItem[]
  other: ProfileItem[]
  avoidance: string[]
  relationship: ProfileRelationship
}

const KNOWN_SLOTS: Record<string, keyof Pick<Profile, 'dietaryRestrictions' | 'importantDates' | 'worries' | 'sharedExperiences'>> = {
  饮食禁忌: 'dietaryRestrictions',
  重要日期: 'importantDates',
  反复提及的烦恼: 'worries',
  共同经历的事件: 'sharedExperiences',
}

const SLOT_ORDER: { slot: keyof Pick<Profile, 'dietaryRestrictions' | 'importantDates' | 'worries' | 'sharedExperiences' | 'other'>, label: string }[] = [
  { slot: 'dietaryRestrictions', label: '饮食禁忌' },
  { slot: 'importantDates', label: '重要日期' },
  { slot: 'worries', label: '反复提及的烦恼' },
  { slot: 'sharedExperiences', label: '共同经历的事件' },
  { slot: 'other', label: '其他' },
]

export function deriveProfile(facts: ProfileFact[], avoidanceTopics: string[], relationship: ProfileRelationship): Profile {
  const profile: Profile = {
    dietaryRestrictions: [],
    importantDates: [],
    worries: [],
    sharedExperiences: [],
    other: [],
    avoidance: [],
    relationship: { ...relationship },
  }
  const seen = new Set<string>()
  for (const fact of [...facts].sort((a, b) => a.factId.localeCompare(b.factId))) {
    if (seen.has(fact.factId))
      continue
    seen.add(fact.factId)
    const slot = KNOWN_SLOTS[fact.category] ?? 'other'
    profile[slot].push({ factId: fact.factId, content: fact.content ?? '' })
  }
  for (const topic of avoidanceTopics ?? []) {
    if (!profile.avoidance.includes(topic))
      profile.avoidance.push(topic)
  }
  return profile
}

export function profileLines(profile: Profile, perSlot = 2): string[] {
  const lines: string[] = []
  for (const { slot, label } of SLOT_ORDER) {
    const items = profile[slot] ?? []
    if (items.length === 0)
      continue
    let shown = items.slice(0, perSlot).map(item => `${item.content}（${item.factId}）`).join('；')
    if (items.length > perSlot)
      shown += ` 等 ${items.length} 条`
    lines.push(`- ${label}：${shown}`)
  }
  if (profile.avoidance.length > 0)
    lines.push(`- 回避话题：${profile.avoidance.join('、')}`)
  const rel = profile.relationship
  if (rel.days || rel.shares)
    lines.push(`- 关系：当前 ${rel.level || 'L1'}，已相处 ${rel.days} 天，私事 ${rel.shares} 件`)
  return lines
}
