import type { Tool } from '@xsai/shared-chat'

import type { RecallHit } from '../memory-ops/types'

import { errorMessageFrom } from '@moeru/std'
import { rawTool } from '@xsai/tool'
import { description, minLength, pipe, safeParse, strictObject, string } from 'valibot'
import { toJsonSchema } from 'xsschema'

export const PERSONAL_MEMORY_SEARCH_TOOL_NAME = 'personalMemory_search'

/** 单次工具检索上限（P1 数字限制），与调用方的取消信号合成（tools/web-search.ts 先例）。 */
const DEFAULT_TIMEOUT_MS = 5_000

export interface PersonalMemorySearchDeps {
  /** 全库只读检索（memory-ops 的 search 绑定 store 与 policy 后适配）。 */
  search: (query: string, opts?: { signal?: AbortSignal }) => RecallHit[] | Promise<RecallHit[]>
  timeoutMs?: number
}

// Strict function calling needs every property in `required`, so the query is one plain string.
const searchParameters = strictObject({
  query: pipe(string(), minLength(1), description('A keyword or a quoted fact to look up in the personal memory ledger.')),
})

function hitsAsJson(hits: RecallHit[]): string {
  return JSON.stringify(hits.map(hit => ({
    fact_id: hit.factId,
    content: hit.content,
    category: hit.category,
    tier: hit.tier ?? 'hot',
    effective_strength: hit.effectiveStrength,
    source_turn_ids: hit.sourceTurnIds,
  })))
}

/**
 * 只读的个人记忆检索工具（P1-AC-01：清单里永远没有写类记忆工具）。
 * 错误分类以字符串结果回注给模型，不抛错：异常→「记忆检索失败：<原因>」，超时→「记忆检索失败：超时」，
 * 空结果→「无命中」。禁止把错误包装成事实（P1 禁止列）。
 */
export async function createPersonalMemoryTools(
  deps: PersonalMemorySearchDeps,
  options: { enabled?: boolean } = {},
): Promise<Tool[]> {
  if (options.enabled === false)
    return []

  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  return [
    rawTool({
      name: PERSONAL_MEMORY_SEARCH_TOOL_NAME,
      description: 'Search the character\'s own long-term memory (hot and cold facts) by keyword. Read-only. Returns JSON lines with fact_id, tier, and effective_strength.',
      parameters: await toJsonSchema(searchParameters),
      execute: async (rawInput: unknown, toolOptions?: { abortSignal?: AbortSignal }) => {
        const parsed = safeParse(searchParameters, rawInput)
        if (!parsed.success)
          return 'Give a non-empty query string.'

        const timeout = AbortSignal.timeout(timeoutMs)
        const callerSignal = toolOptions?.abortSignal
        const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout
        try {
          const hits = await Promise.race([
            Promise.resolve(deps.search(parsed.output.query, { signal })),
            new Promise<never>((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(signal.reason), { once: true })
            }),
          ])
          return hits.length === 0 ? '无命中' : hitsAsJson(hits)
        }
        catch (error) {
          if (error instanceof DOMException && error.name === 'TimeoutError')
            return '记忆检索失败：超时'
          if (error instanceof DOMException && error.name === 'AbortError')
            return '记忆检索失败：本轮已取消'
          const reason = errorMessageFrom(error) ?? '未知错误'
          return `记忆检索失败：${reason}`
        }
      },
    }),
  ]
}
