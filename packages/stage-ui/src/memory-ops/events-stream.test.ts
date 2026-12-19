import { describe, expect, it, vi } from 'vitest'

import { createEventStream, parseSseData } from './events-stream'

// T54 fork 事件流客户端（slice-18）：fake EventSource 工厂，全离线。

describe('parseSseData', () => {
  it('t54 解析合法 data 行并映射 publishedAt', () => {
    const raw = JSON.stringify({ seq: 3, topic: 'run_completed', payload: { run_id: 'r1' }, published_at: 't1' })
    expect(parseSseData(raw)).toEqual({ seq: 3, topic: 'run_completed', payload: { run_id: 'r1' }, publishedAt: 't1' })
  })

  it('t54 坏串或缺字段返回 null', () => {
    expect(parseSseData('not-json')).toBeNull()
    expect(parseSseData(JSON.stringify({ seq: 1 }))).toBeNull()
  })
})

describe('createEventStream', () => {
  function fakeFactory() {
    const listeners: Record<string, Array<(event: { data?: string }) => void>> = {}
    const close = vi.fn()
    const factory = vi.fn((_url: string) => ({
      addEventListener: (type: string, listener: (event: { data?: string }) => void) => {
        listeners[type] = [...(listeners[type] ?? []), listener]
      },
      close,
    }))
    const emit = (type: string, event: { data?: string } = {}) => {
      for (const listener of listeners[type] ?? [])
        listener(event)
    }
    return { factory, emit, close }
  }

  it('t54 URL 拼接与 afterSeq 参数', () => {
    const fake = fakeFactory()
    createEventStream({ baseUrl: 'http://127.0.0.1:8000/', afterSeq: 5, factory: fake.factory })
    expect(String(fake.factory.mock.calls[0][0])).toBe('http://127.0.0.1:8000/events/stream?after_seq=5')
  })

  it('t54 message 派发 onEvent（坏 data 忽略）且 open/error 回调', () => {
    const fake = fakeFactory()
    const onEvent = vi.fn()
    const onOpen = vi.fn()
    const onError = vi.fn()
    createEventStream({ baseUrl: 'http://x', handlers: { onEvent, onOpen, onError }, factory: fake.factory })
    fake.emit('open')
    fake.emit('error')
    fake.emit('message', { data: JSON.stringify({ seq: 1, topic: 'run_completed', payload: {}, published_at: 't1' }) })
    fake.emit('message', { data: 'bad' })
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onEvent.mock.calls[0][0].topic).toBe('run_completed')
  })

  it('t54 close 透传关闭', () => {
    const fake = fakeFactory()
    const stream = createEventStream({ baseUrl: 'http://x', factory: fake.factory })
    stream.close()
    expect(fake.close).toHaveBeenCalledTimes(1)
  })
})
