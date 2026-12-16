import { describe, expect, it } from 'vitest'

import { pickFill } from './voice-fill'

// T25 语音 turn 人设填充语（US-10 / AC-11/12，slice-07 双实现口径）。
// 逐条镜像 airi-ops-demo tests/unit/test_voice_fill.py；另锁双键容忍（同 offer 编译口径）。

const OPS = {
  speech_rules: {
    tone: '短句、口语',
    catchphrases: ['啧', '……行吧'],
    acknowledgments: ['我想想啊', '等我翻翻'],
  },
}

describe('pickFill', () => {
  it('t25 语音轮工具调用取 acknowledgments 首条', () => {
    expect(pickFill(OPS, 'voice', true, 0)).toBe('我想想啊')
  })

  it('t25 轮转按 seq 取模且确定', () => {
    expect(pickFill(OPS, 'voice', true, 2)).toBe(pickFill(OPS, 'voice', true, 0))
    expect(pickFill(OPS, 'voice', true, 1)).toBe('等我翻翻')
    expect(pickFill(OPS, 'voice', true, 3)).toBe('等我翻翻')
  })

  it('t25 后台轮与无工具调用恒不填充（AC-12 延伸）', () => {
    expect(pickFill(OPS, 'background', true, 0)).toBeNull()
    expect(pickFill(OPS, 'voice', false, 0)).toBeNull()
  })

  it('t25 acknowledgments 缺省或为空回退 catchphrases', () => {
    expect(pickFill({ speech_rules: { catchphrases: ['啧', '……行吧'] } }, 'voice', true, 0)).toBe('啧')
    expect(pickFill({ speech_rules: { acknowledgments: [], catchphrases: ['啧'] } }, 'voice', true, 0)).toBe('啧')
  })

  it('t25 无候选返回空不编系统腔', () => {
    expect(pickFill(null, 'voice', true, 0)).toBeNull()
    expect(pickFill({}, 'voice', true, 0)).toBeNull()
    expect(pickFill({ speech_rules: {} }, 'voice', true, 0)).toBeNull()
    expect(pickFill({ speech_rules: { acknowledgments: ['  ', ''] } }, 'voice', true, 0)).toBeNull()
  })

  it('t25 驼峰键形与 snake 键形同口径（角色卡扩展位双键容忍）', () => {
    expect(pickFill({ speechRules: { acknowledgments: ['稍等'] } }, 'voice', true, 0)).toBe('稍等')
  })
})
