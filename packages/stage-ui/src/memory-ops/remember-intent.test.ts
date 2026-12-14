import { describe, expect, it } from 'vitest'

import { detectRememberRequest } from './remember-intent'

// 移植自 airi-ops-demo tests/unit/test_remember_intent.py（T22，slice-05 双实现同口径）。
describe('t22 记一下程序侧识别', () => {
  it('触发词后提取内容片段', () => {
    expect(detectRememberRequest('记一下：我对香菜过敏')).toBe('我对香菜过敏')
    expect(detectRememberRequest('帮我记住我喜欢吃柿子')).toBe('我喜欢吃柿子')
    expect(detectRememberRequest('请记下妈妈的生日是三月五日')).toBe('妈妈的生日是三月五日')
  })

  it('疑问句返回空', () => {
    expect(detectRememberRequest('记住这首歌叫什么')).toBeNull()
    expect(detectRememberRequest('记一下我刚才说的那个餐厅是哪家？')).toBeNull()
  })

  it('空或无实义宾语返回空', () => {
    expect(detectRememberRequest('记一下')).toBeNull()
    expect(detectRememberRequest('记一下明天的安排')).toBeNull()
    expect(detectRememberRequest('你记住这件事')).toBeNull()
  })

  it('普通闲聊不触发', () => {
    expect(detectRememberRequest('今天天气不错')).toBeNull()
    expect(detectRememberRequest('注意一下台阶')).toBeNull()
    expect(detectRememberRequest('')).toBeNull()
  })
})
