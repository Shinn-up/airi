export type IntimacyLevel = 'L1' | 'L2' | 'L3'

/** 安全工具全档放行且刻意不进任何白名单：改档位表时不会把它误门禁掉（PRD §3） */
export const SAFETY_TOOL_NAMES = ['boundary.check', 'crisis.escalate']

/** 仅 ops 命名空间的工具受档位管辖；上游 builtIn/debug/spark/web-search 等逐字放行 */
const OPS_TOOL_PREFIXES = ['personalMemory_', 'intimacy.', 'memory.', 'automation.', 'boundary.', 'crisis.']

const TIER_ADDITIONS: Record<IntimacyLevel, string[]> = {
  L1: ['personalMemory_search', 'intimacy.read'],
  L2: ['intimacy.propose'],
  L3: ['memory.write', 'automation.schedule'],
}

export const TIER_TOOL_WHITELIST: Record<IntimacyLevel, string[]> = {
  L1: [...TIER_ADDITIONS.L1],
  L2: [...TIER_ADDITIONS.L1, ...TIER_ADDITIONS.L2],
  L3: [...TIER_ADDITIONS.L1, ...TIER_ADDITIONS.L2, ...TIER_ADDITIONS.L3],
}

interface NamedTool {
  function?: { name?: string }
  name?: string
}

function toolNameOf(tool: NamedTool): string {
  return tool.function?.name ?? tool.name ?? ''
}

function isOpsTool(name: string): boolean {
  return OPS_TOOL_PREFIXES.some(prefix => name.startsWith(prefix))
}

export function toolAllowedAt(name: string, level: IntimacyLevel): boolean {
  if (SAFETY_TOOL_NAMES.includes(name))
    return true
  if (!isOpsTool(name))
    return true
  return TIER_TOOL_WHITELIST[level].includes(name)
}

export function filterByTier<T extends NamedTool>(tools: T[], level: IntimacyLevel): T[] {
  return tools.filter(tool => toolAllowedAt(toolNameOf(tool), level))
}
