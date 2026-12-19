import type { Tool } from '@xsai/shared-chat'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveLlmTools, toolNameFrom } from '../stores/ai/chat-llm/tool-resolver'
import { useLlmToolsStore } from '../stores/ai/chat-llm/tools'
import { createPersonalMemoryTools, PERSONAL_MEMORY_SEARCH_TOOL_NAME } from './personal-memory'

// 同 tool-resolver.test.ts 先例：默认 spark-command 分支会读频道 store，注入显式清单并 mock 通道模块保持离线。
const { useModsServerChannelStoreMock } = vi.hoisted(() => ({
  useModsServerChannelStoreMock: vi.fn(),
}))

vi.mock('../mods/api/channel-server', () => ({
  useModsServerChannelStore: useModsServerChannelStoreMock,
}))

function hit(factId: string, tier: 'hot' | 'cold', effectiveStrength: number) {
  return {
    factId,
    content: `内容-${factId}`,
    category: '重要日期',
    sourceTurnIds: ['t1'],
    effectiveStrength,
    avoided: false,
    tier,
  }
}

function depsOf(search: (query: string, opts?: { signal?: AbortSignal }) => unknown) {
  return { search: search as never, timeoutMs: 1000 }
}

function serializableShape(tools: Tool[]) {
  return tools.map(tool => [toolNameFrom(tool), tool.function.description, JSON.stringify(tool.function.parameters ?? null)])
}

async function executeSearch(tool: Tool | undefined, input: Record<string, unknown>, options: Parameters<NonNullable<Tool['execute']>>[1] = {} as Parameters<NonNullable<Tool['execute']>>[1]) {
  if (tool?.execute == null)
    throw new Error('search tool has no executor')
  return await tool.execute(input, options)
}

describe('personalMemory_search 注册（T15）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('t15 开关开启时 resolveLlmTools 含 personalMemory_search 且无任何写类记忆工具', async () => {
    const tools = await createPersonalMemoryTools(depsOf(() => []), { enabled: true })
    const resolved = await resolveLlmTools({
      debugTools: [],
      sparkCommandTools: [],
      webSearchTools: [],
      customTools: tools,
      activeTools: [],
    })
    const names = resolved.map(tool => toolNameFrom(tool) ?? '')
    expect(names.filter(name => name === PERSONAL_MEMORY_SEARCH_TOOL_NAME)).toHaveLength(1)
    expect(names.filter(name => /builtIn_.*(?:rite|orget|hare|hange)/i.test(name))).toEqual([])
  })

  it('t15 开关关闭时工具清单与基线逐字段一致', async () => {
    const base = { debugTools: [], sparkCommandTools: [], webSearchTools: [], activeTools: [] }
    const baseline = await resolveLlmTools(base)
    const off = await createPersonalMemoryTools(depsOf(() => []), { enabled: false })
    expect(off).toEqual([])
    const gated = await resolveLlmTools({ ...base, customTools: off })
    expect(serializableShape(gated)).toEqual(serializableShape(baseline))
  })

  it('t15 运行时注册按应用 id 生效，未知工具名不产出可执行项', async () => {
    const tools = await createPersonalMemoryTools(depsOf(() => []), { enabled: true })
    const store = useLlmToolsStore()
    store.addTools({ ...tools[0]!, id: 'memory-ops:search' })
    expect(store.activeTools.map(toolNameFrom)).toContain(PERSONAL_MEMORY_SEARCH_TOOL_NAME)
    expect(store.tools.map(tool => tool.function.name)).toEqual([PERSONAL_MEMORY_SEARCH_TOOL_NAME])
    expect(store.getToolsByNames('no_such_tool')).toEqual([])
    const picked = store.getToolsByNames(PERSONAL_MEMORY_SEARCH_TOOL_NAME)
    expect(picked).toHaveLength(1)
  })
})

describe('personalMemory_search 执行回注（T17）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('t17 查询返回带 fact_id 与 tier 的 JSON 列表并保持 eff 降序', async () => {
    const tools = await createPersonalMemoryTools(depsOf(() => [hit('F01', 'hot', 0.95), hit('F02', 'cold', 0.3)]), { enabled: true })
    const result = await executeSearch(tools[0], { query: '虾' })
    expect(typeof result).toBe('string')
    const parsed = JSON.parse(result as string) as Array<Record<string, unknown>>
    expect(parsed.map(entry => entry.fact_id)).toEqual(['F01', 'F02'])
    expect(parsed.map(entry => entry.tier)).toEqual(['hot', 'cold'])
  })

  it('t17 空结果回注「无命中」且不编造（AC-08）', async () => {
    const tools = await createPersonalMemoryTools(depsOf(() => []), { enabled: true })
    const result = await executeSearch(tools[0], { query: '没提过的事' })
    expect(result).toContain('无命中')
    expect(result).not.toContain('fact_id')
  })

  it('t17 参数非法回注提示且不触检索', async () => {
    const search = vi.fn(() => [hit('F01', 'hot', 0.9)])
    const tools = await createPersonalMemoryTools(depsOf(search), { enabled: true })
    const result = await executeSearch(tools[0], { query: '' })
    expect(search).not.toHaveBeenCalled()
    expect(typeof result).toBe('string')
    expect(result as string).not.toContain('fact_id')
  })

  it('t17 store 异常回注「记忆检索失败：原因」不抛错', async () => {
    const tools = await createPersonalMemoryTools(depsOf(() => {
      throw new Error('io broken')
    }), { enabled: true })
    const result = await executeSearch(tools[0], { query: '虾' })
    expect(result).toContain('记忆检索失败：io broken')
    expect(result).not.toContain('fact_id')
  })

  it('t17 检索超时回注「记忆检索失败：超时」', async () => {
    const tools = await createPersonalMemoryTools(
      { search: () => new Promise(() => {}), timeoutMs: 25 },
      { enabled: true },
    )
    const result = await executeSearch(tools[0], { query: '虾' })
    expect(result).toContain('记忆检索失败：超时')
    expect(result).not.toContain('fact_id')
  })
})
