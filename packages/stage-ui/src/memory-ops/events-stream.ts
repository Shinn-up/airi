/**
 * T54 fork 事件流客户端（slice-18）：airi-runner SSE 事件流适配。
 * EventSource 工厂可注入（node 测试用 fake）；坏 data 行静默忽略。
 */

import { runnerFetch } from './runner-access'

export interface ServerEvent {
  seq: number
  topic: string
  payload: Record<string, unknown>
  publishedAt: string
}

export interface EventSourceLike {
  addEventListener: (type: string, listener: (event: { data?: string }) => void) => void
  close: () => void
}

export interface EventStreamHandlers {
  onEvent?: (event: ServerEvent) => void
  onOpen?: () => void
  onError?: () => void
}

export function parseSseData(raw: string): ServerEvent | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  }
  catch {
    return null
  }
  if (data == null || typeof data !== 'object')
    return null
  const record = data as Record<string, unknown>
  if (typeof record.seq !== 'number' || typeof record.topic !== 'string')
    return null
  const payload = (record.payload != null && typeof record.payload === 'object')
    ? record.payload as Record<string, unknown>
    : {}
  return {
    seq: record.seq,
    topic: record.topic,
    payload,
    publishedAt: typeof record.published_at === 'string' ? record.published_at : '',
  }
}

// Runner sends one JSON data line per event. Resume after the last complete line.
function subscribe(base: string, after: number, handlers?: EventStreamHandlers) {
  const controller = new AbortController()
  let retry: ReturnType<typeof setTimeout> | undefined
  const { signal } = controller
  async function connect() {
    try {
      const response = await runnerFetch(`${base}/events/stream?after_seq=${after}`, { signal })
      if (!response.ok || !response.body) {
        handlers?.onError?.()
        return
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      handlers?.onOpen?.()
      let pending = ''
      while (!signal.aborted) {
        const { value, done } = await reader.read()
        if (done || signal.aborted)
          break
        const lines = (pending + value).split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) {
          const event = line.startsWith('data:') ? parseSseData(line.slice(5)) : null
          if (event && event.seq > after) {
            after = event.seq
            handlers?.onEvent?.(event)
          }
        }
      }
    }
    catch {
      if (signal.aborted)
        return
    }
    if (!signal.aborted) {
      handlers?.onError?.()
      retry = setTimeout(connect, 3000)
    }
  }
  void connect()
  return {
    close() {
      clearTimeout(retry)
      controller.abort()
    },
  }
}

export function createEventStream(options: {
  baseUrl: string
  afterSeq?: number
  handlers?: EventStreamHandlers
  factory?: (url: string) => EventSourceLike
}): { close: () => void } {
  const base = options.baseUrl.trim().replace(/\/+$/, '')
  const suffix = options.afterSeq != null ? `?after_seq=${options.afterSeq}` : ''
  if (!options.factory)
    return subscribe(base, options.afterSeq ?? 0, options.handlers)
  const factory = options.factory
  const source = factory(`${base}/events/stream${suffix}`)
  source.addEventListener('open', () => options.handlers?.onOpen?.())
  source.addEventListener('error', () => options.handlers?.onError?.())
  source.addEventListener('message', (event) => {
    const parsed = typeof event.data === 'string' ? parseSseData(event.data) : null
    if (parsed != null)
      options.handlers?.onEvent?.(parsed)
  })
  return { close: () => source.close() }
}
