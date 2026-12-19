import { describe, expect, it } from 'vitest'

import { milestoneLine, MILESTONES } from './growth'

// T41 关系成长里程碑（slice-12）：逐条镜像 airi-ops-demo tests/unit/test_growth.py。

describe('growth', () => {
  it('t41 里程碑命中', () => {
    expect([...MILESTONES]).toEqual([7, 30, 100, 365])
    for (const days of MILESTONES) {
      const line = milestoneLine(days)
      expect(line).not.toBeNull()
      expect(line).toContain(String(days))
      expect(line).toContain('相处满')
    }
  })

  it('t41 非里程碑返回 null', () => {
    expect(milestoneLine(8)).toBeNull()
    expect(milestoneLine(1)).toBeNull()
    expect(milestoneLine(29)).toBeNull()
  })

  it('t41 0 与负数返回 null', () => {
    expect(milestoneLine(0)).toBeNull()
    expect(milestoneLine(-7)).toBeNull()
  })
})
