import type { Candidate } from './types'

import { describe, expect, it } from 'vitest'

import { createModelExtractor, parseCandidates, sanitizeCandidates } from './extractor'
import { POLICY } from './test-helpers'

// 移植自 airi-ops-demo tests/unit/test_extractor.py（T21 纯函数加固，slice-05 TS 侧）。
describe('t21 候选解析与清洗', () => {
  it('parseCandidates 解析裸 JSON 数组', () => {
    expect(parseCandidates('[{"content":"甲"}]')).toEqual([{ content: '甲' }])
  })

  it('parseCandidates 容忍代码围栏与前后噪声', () => {
    const text = '好的，结果如下：\n```json\n[{"content":"甲"},{"content":"乙"}]\n```\n以上。'
    expect(parseCandidates(text)).toEqual([{ content: '甲' }, { content: '乙' }])
  })

  it('parseCandidates 抠不到、坏 JSON 或非数组一律返回空，不抛', () => {
    expect(parseCandidates('没有方括号')).toEqual([])
    expect(parseCandidates('[坏掉的 json')).toEqual([])
    expect(parseCandidates('{"content":"甲"}')).toEqual([])
    expect(parseCandidates('')).toEqual([])
  })

  it('sanitizeCandidates 丢弃非对象、缺必备字段与非白名单类别', () => {
    const raw: unknown[] = [
      '不是对象',
      { content: '缺类别', keywords: ['kw'], source_turn_ids: ['t1'] },
      { content: '', category: '饮食禁忌', keywords: ['kw'], source_turn_ids: ['t1'] },
      { content: '空白名单外', category: '闲聊', keywords: ['kw'], source_turn_ids: ['t1'] },
      { content: '合法', category: '饮食禁忌', keywords: ['kw'], source_turn_ids: ['t1'] },
    ]
    const out = sanitizeCandidates(raw, POLICY)
    expect(out.map(c => c.content)).toEqual(['合法'])
  })

  it('sanitizeCandidates 保留 corrects 并把 source_turn_ids 转驼峰', () => {
    const out = sanitizeCandidates(
      [{ content: '用户对菠萝过敏', category: '饮食禁忌', keywords: ['菠萝'], source_turn_ids: ['t9'], corrects: 'F01' }],
      POLICY,
    )
    expect(out).toEqual([{ content: '用户对菠萝过敏', category: '饮食禁忌', keywords: ['菠萝'], sourceTurnIds: ['t9'], corrects: 'F01' }])
  })

  it('createModelExtractor 走注入的 generate，提示词含当日 turns，输出经清洗', async () => {
    const seen: string[] = []
    const generate = async (prompt: string) => {
      seen.push(prompt)
      return '```json\n[{"content":"用户对芒果过敏","category":"饮食禁忌","keywords":["芒果"],"source_turn_ids":["t1"]},{"content":"杂聊","category":"闲聊","keywords":[],"source_turn_ids":["t2"]}]\n```'
    }
    const extractor = createModelExtractor(POLICY, generate)
    const out = await extractor({
      date: '2026-12-01',
      turns: [{ id: 't1', role: 'user', text: '我对芒果过敏' }],
      candidates: [],
    })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain('我对芒果过敏')
    expect(seen[0]).toContain('只输出 JSON')
    const candidates: Candidate[] = out
    expect(candidates.map(c => c.content)).toEqual(['用户对芒果过敏'])
    expect(candidates[0]?.sourceTurnIds).toEqual(['t1'])
  })

  it('createModelExtractor 透传 generate 异常，驱动层捕获后该日可次日重试', async () => {
    const extractor = createModelExtractor(POLICY, async () => {
      throw new Error('network down')
    })
    await expect(extractor({ date: '2026-12-01', turns: [], candidates: [] })).rejects.toThrow('network down')
  })
})
