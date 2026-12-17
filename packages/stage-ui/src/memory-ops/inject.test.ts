import type { MemoryOpsSource } from './inject'
import type { RecallHit } from './types'

import { describe, expect, it, vi } from 'vitest'

import { buildMemoryOpsBlock } from './inject'

const now = new Date('2026-12-14T00:00:00.000Z')

function hit(over: Partial<RecallHit> & { factId: string }): RecallHit {
  return {
    content: `内容-${over.factId}`,
    category: '重要日期',
    sourceTurnIds: ['t1'],
    effectiveStrength: 0.9,
    avoided: false,
    ...over,
  }
}

function sourceOf(hits: RecallHit[]): MemoryOpsSource {
  return {
    recallHits: () => hits,
    proactiveHits: () => hits.filter(entry => !entry.avoided),
  }
}

describe('buildMemoryOpsBlock', () => {
  it('t16 开关关闭时注入空串且不触源', () => {
    const source = sourceOf([hit({ factId: 'F01' })])
    const spy = vi.spyOn(source, 'recallHits')
    expect(buildMemoryOpsBlock(source, now, { enabled: false, kind: 'turn' })).toBe('')
    expect(spy).not.toHaveBeenCalled()
  })

  it('t16 回放轮次不触源且注入空串（AC-11 调用计数）', () => {
    const source = sourceOf([hit({ factId: 'F01' })])
    const recallSpy = vi.spyOn(source, 'recallHits')
    const proactiveSpy = vi.spyOn(source, 'proactiveHits')
    expect(buildMemoryOpsBlock(source, now, { enabled: true, kind: 'replay' })).toBe('')
    expect(recallSpy).not.toHaveBeenCalled()
    expect(proactiveSpy).not.toHaveBeenCalled()
  })

  it('t16 命中注入含 fact_id、类别与有效强度的条目行', () => {
    const source = sourceOf([hit({ factId: 'F01', content: '对虾过敏', category: '饮食禁忌', effectiveStrength: 0.9876 })])
    const block = buildMemoryOpsBlock(source, now, { enabled: true, kind: 'turn' })
    expect(block).toContain('fact_id=F01')
    expect(block).toContain('对虾过敏')
    expect(block).toContain('饮食禁忌')
    expect(block).toContain('0.9876')
  })

  it('t16 空库注入「暂无命中」占位行', () => {
    const block = buildMemoryOpsBlock(sourceOf([]), now, { enabled: true, kind: 'turn' })
    expect(block).toContain('暂无命中')
    expect(block).not.toContain('fact_id=')
  })

  it('t13 无召回命中但有未决 offer 时占位行后仍拼可提议段（冒烟发现的短路）', () => {
    const source = { ...sourceOf([]), offerLines: () => ['- recipe=birthday-reminder（因birthday命中，可自然提出帮忙）'] }
    const block = buildMemoryOpsBlock(source, now, { enabled: true, kind: 'turn' })
    expect(block).toContain('暂无命中')
    expect(block).toContain('可提议帮忙')
    expect(block).toContain('recipe=birthday-reminder')
  })

  it('t16 回避话题仍可引用但不进可主动提起段（AC-12 程序侧）', () => {
    const source = sourceOf([
      hit({ factId: 'F02', content: '前公司旧事', avoided: true }),
      hit({ factId: 'F03', content: '每周三游泳' }),
    ])
    const block = buildMemoryOpsBlock(source, now, { enabled: true, kind: 'turn' })
    expect(block).toContain('fact_id=F02')
    const proactiveSection = block.slice(block.indexOf('可主动提起'))
    expect(proactiveSection).toContain('fact_id=F03')
    expect(proactiveSection).not.toContain('fact_id=F02')
  })

  it('t16 源异常注入错误标记且不编造事实（AC-08）', () => {
    const source: MemoryOpsSource = {
      recallHits: () => {
        throw new Error('storage down')
      },
      proactiveHits: () => {
        throw new Error('storage down')
      },
    }
    const block = buildMemoryOpsBlock(source, now, { enabled: true, kind: 'turn' })
    expect(block).toContain('记忆检索失败：storage down')
    expect(block).not.toContain('fact_id=')
  })

  it('t38 护栏段空命中仍拼、有命中追加；无护栏不渲染', () => {
    const guarded: MemoryOpsSource = {
      recallHits: () => [],
      proactiveHits: () => [],
      guardLines: () => ['本轮不要反问，直接给回应或陈述。'],
    }
    const empty = buildMemoryOpsBlock(guarded, now, { enabled: true, kind: 'turn' })
    expect(empty).toContain('暂无命中')
    expect(empty).toContain('## 对话护栏')
    expect(empty).toContain('本轮不要反问')

    const withHits: MemoryOpsSource = { ...guarded, recallHits: () => [hit({ factId: 'F01' })] }
    const full = buildMemoryOpsBlock(withHits, now, { enabled: true, kind: 'turn' })
    expect(full).toContain('fact_id=F01')
    expect(full).toContain('## 对话护栏')

    const plain: MemoryOpsSource = { recallHits: () => [], proactiveHits: () => [] }
    expect(buildMemoryOpsBlock(plain, now, { enabled: true, kind: 'turn' })).not.toContain('对话护栏')
  })

  it('t40 画像段空命中仍拼；无画像不渲染', () => {
    const withProfile: MemoryOpsSource = {
      recallHits: () => [],
      proactiveHits: () => [],
      profileLines: () => ['- 饮食禁忌：用户对芒果过敏（F01）'],
    }
    const empty = buildMemoryOpsBlock(withProfile, now, { enabled: true, kind: 'turn' })
    expect(empty).toContain('## 用户画像')
    expect(empty).toContain('饮食禁忌')
    const plain: MemoryOpsSource = { recallHits: () => [], proactiveHits: () => [] }
    expect(buildMemoryOpsBlock(plain, now, { enabled: true, kind: 'turn' })).not.toContain('用户画像')
  })
})
