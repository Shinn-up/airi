/** 口径与 airi-ops-demo memory/remember_intent.py 逐字对齐（T22 双实现同 schema）。 */
const TRIGGER = /记(?:一下|住|下)/
const NO_SUBSTANCE = /^[\w\u4E00-\u9FFF]{0,3}的?(?:安排|事情|事|东西|内容|教训)[。！!.\s]*$/
const QUESTION = /[?？]|(?:什么|多少|几点|[哪吗呢])[。！!.\s]*$/

/**
 * 「记一下 X」程序侧识别：命中返回要记的内容片段，否则 null。
 * 误判代价=多一条候选；类别白名单与 never_remember 仍是硬闸，真实分辨力归 evals。
 */
export function detectRememberRequest(text: string): string | null {
  const match = TRIGGER.exec(text ?? '')
  if (!match)
    return null
  const content = text.slice(match.index + match[0].length)
    .replace(/^[:：,，、。.!！\s]+/, '')
    .replace(/[:：,，、。.!！\s]+$/, '')
  if (content.length < 2 || QUESTION.test(content) || NO_SUBSTANCE.test(content))
    return null
  return content
}
