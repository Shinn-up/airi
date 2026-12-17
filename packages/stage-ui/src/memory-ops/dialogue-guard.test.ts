import { describe, expect, it } from 'vitest'

import { emotionCue, guardLines, questionBackPressure, questionBackRate, repetitionPressure, topicStaleness } from './dialogue-guard'

// T38 对话质量护栏（slice-11）：逐条镜像 airi-ops-demo tests/unit/test_dialogue_guard.py。

describe('dialogue-guard', () => {
  it('t38 反问率计结尾与标记', () => {
    expect(questionBackRate(['好吗？', '难道不是这样', '今天天气不错'])).toBeCloseTo(2 / 3, 9)
    expect(questionBackRate([])).toBe(0)
  })

  it('t38 反问压力窗口与阈值', () => {
    expect(questionBackPressure(['陈述', '好吗？', '行不行？', '难道呢？'], 4, 0.5)).toBe(true)
    expect(questionBackPressure(['陈述', '陈述', '陈述', '好吗？'], 4, 0.5)).toBe(false)
  })

  it('t38 末两条重复压力 bigram', () => {
    expect(repetitionPressure(['我喜欢吃芒果蛋糕', '我喜欢吃芒果蛋糕'])).toBe(true)
    expect(repetitionPressure(['我喜欢吃芒果', '今天去公园散步'])).toBe(false)
    expect(repetitionPressure(['只有一条'])).toBe(false)
  })

  it('t38 话题停滞连续 overlap', () => {
    expect(topicStaleness(['芒果蛋糕好吃吗', '芒果蛋糕好吃么', '芒果蛋糕好吃呀'])).toBe(true)
    expect(topicStaleness(['芒果蛋糕', '今天下雨', '猫睡着了'])).toBe(false)
  })

  it('t38 情绪词典命中与无命中', () => {
    expect(emotionCue('今天被骂了好难受')).toBe('sad')
    expect(emotionCue('气死我了')).toBe('angry')
    expect(emotionCue('普通的一句闲聊')).toBeNull()
  })

  it('t38 guardLines 组合与空压力', () => {
    const assistant = ['陈述', '好吗？', '难道呢？', '我喜欢吃芒果蛋糕好吗？', '我喜欢吃芒果蛋糕好吗？']
    const user = ['芒果蛋糕好吃吗', '芒果蛋糕好吃么', '芒果蛋糕好吃呀', '好难受']
    expect(guardLines(assistant, user)).toHaveLength(4)
    expect(guardLines([], [])).toEqual([])
  })
})
