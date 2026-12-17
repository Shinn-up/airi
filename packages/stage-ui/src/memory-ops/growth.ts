/**
 * T41 关系成长里程碑（slice-12）：镜像 airi-ops-demo memory/growth.py。
 * 只读派生不落新事件类型；days 恰为里程碑当轮提示。
 */

export const MILESTONES = [7, 30, 100, 365] as const

export function milestoneLine(days: number): string | null {
  if ((MILESTONES as readonly number[]).includes(days))
    return `今天是你和用户相处满 ${days} 天的日子，可自然提起。`
  return null
}
