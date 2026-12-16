// T25 语音 turn 人设填充语（口径与 airi-ops-demo memory/voice_fill.py 逐字对齐）。
// 纯选择逻辑：宁缺毋滥，无候选返回 null，不编系统腔（AC-11）。
// speech_rules 键形容忍 snake/camel（同 offer 编译口径，角色卡 ops 演示期扩展位）。

export type VoiceTurnKind = 'voice' | 'background'

function rulesOf(ops: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const raw = (ops?.speech_rules ?? ops?.speechRules) as Record<string, unknown> | undefined
  return raw ?? {}
}

function usable(value: unknown): string[] {
  if (!Array.isArray(value))
    return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
}

export function pickFill(ops: Record<string, unknown> | null | undefined, turnKind: VoiceTurnKind, toolCalled: boolean, seq = 0): string | null {
  if (turnKind === 'background' || !toolCalled)
    return null
  const rules = rulesOf(ops)
  const acks = usable(rules.acknowledgments)
  const candidates = acks.length > 0 ? acks : usable(rules.catchphrases)
  if (candidates.length === 0)
    return null
  return candidates[seq % candidates.length]
}
