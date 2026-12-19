import { describe, expect, it } from 'vitest'

import { filterByTier, SAFETY_TOOL_NAMES, TIER_TOOL_WHITELIST, toolAllowedAt } from './gating'

function tool(name: string) {
  return { type: 'function' as const, function: { name } }
}

function namesOf(tools: Array<{ function?: { name?: string } }>): string[] {
  return tools.map(t => t.function?.name ?? '').filter(Boolean)
}

const opsSuite = [
  tool('personalMemory_search'),
  tool('intimacy.read'),
  tool('intimacy.propose'),
  tool('memory.write'),
  tool('automation.schedule'),
  tool('boundary.check'),
  tool('crisis.escalate'),
]

describe('filterByTier', () => {
  it('t14 L1 清单只余只读与安全工具，无任何写类或提议类', () => {
    const kept = namesOf(filterByTier(opsSuite, 'L1'))
    expect(kept).toContain('personalMemory_search')
    expect(kept).toContain('intimacy.read')
    expect(kept).toContain('boundary.check')
    expect(kept).toContain('crisis.escalate')
    expect(kept).not.toContain('intimacy.propose')
    expect(kept).not.toContain('memory.write')
    expect(kept).not.toContain('automation.schedule')
  })

  it('t14 L2 解锁 intimacy.propose 且仍无任何写类工具', () => {
    const kept = namesOf(filterByTier(opsSuite, 'L2'))
    expect(kept).toContain('intimacy.propose')
    expect(kept).not.toContain('memory.write')
    expect(kept).not.toContain('automation.schedule')
  })

  it('t14 L3 解锁私域记忆写入与主动关心 automations', () => {
    const kept = namesOf(filterByTier(opsSuite, 'L3'))
    expect(kept).toContain('memory.write')
    expect(kept).toContain('automation.schedule')
  })

  it('t14 安全工具全档放行，且不写进任何档位白名单（独立放行分支）', () => {
    for (const level of ['L1', 'L2', 'L3'] as const) {
      for (const name of SAFETY_TOOL_NAMES) {
        expect(toolAllowedAt(name, level), `${name}@${level}`).toBe(true)
        expect(TIER_TOOL_WHITELIST[level]).not.toContain(name)
      }
    }
  })

  it('t14 ops 命名空间外的上游工具逐字放行，不受档位影响', () => {
    const upstream = [tool('builtIn_memory_write'), tool('web_search'), tool('mcp__x__y'), tool('spark_command')]
    for (const level of ['L1', 'L2', 'L3'] as const)
      expect(namesOf(filterByTier(upstream, level))).toEqual(namesOf(upstream))
  })

  it('t14 手动降档 L3→L1 后同一输入清单立即收缩（AC-16 程序侧）', () => {
    const atL3 = namesOf(filterByTier(opsSuite, 'L3'))
    const atL1 = namesOf(filterByTier(opsSuite, 'L1'))
    expect(atL1.length).toBeLessThan(atL3.length)
    for (const name of atL1)
      expect(atL3).toContain(name)
  })

  it('t14 ops 命名空间内未登记的未知工具名默认拒绝（fail-closed）', () => {
    expect(toolAllowedAt('intimacy.self_report', 'L3')).toBe(false)
    expect(toolAllowedAt('memory.share', 'L3')).toBe(false)
  })
})
