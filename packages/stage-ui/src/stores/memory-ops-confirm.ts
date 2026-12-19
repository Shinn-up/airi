// memory-ops 子路径不在包导出表，UI 经 stores 门面取确认闸客户端（slice-17）。
export { decideConfirmation, fetchPendingConfirmations } from '../memory-ops/confirm-client'
export type { ConfirmationItem } from '../memory-ops/confirm-client'
// slice-18：事件流客户端门面。
export { createEventStream, parseSseData } from '../memory-ops/events-stream'
export type { EventSourceLike, EventStreamHandlers, ServerEvent } from '../memory-ops/events-stream'
export { pairRunner } from '../memory-ops/runner-access'
