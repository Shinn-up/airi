import { contentBigrams, jaccard } from './consolidation'

/**
 * T38 对话质量护栏（slice-11）：镜像 airi-ops-demo memory/dialogue_guard.py。
 * 确定性纯函数，shaping 下一轮注入指令，不重写模型输出；阈值占位首跑定标。
 */

const QUESTION_MARKERS = ['难道', '不是吗', '好不好', '行不行']

const EMOTION_LEXICON: Record<string, string[]> = {
  sad: ['难受', '伤心', '失落', '哭', '委屈', '低落'],
  angry: ['生气', '气死', '烦死', '愤怒', '火大'],
  anxious: ['焦虑', '紧张', '担心', '害怕', '失眠'],
  happy: ['开心', '高兴', '太棒', '哈哈', '兴奋'],
}

function clean(texts: string[]): string[] {
  return texts.filter(t => t && t.trim() !== '')
}

export function isQuestionBack(text: string): boolean {
  const t = (text ?? '').trim()
  if (t === '')
    return false
  if (t.endsWith('?') || t.endsWith('？'))
    return true
  return QUESTION_MARKERS.some(marker => t.includes(marker))
}

export function questionBackRate(texts: string[]): number {
  const list = clean(texts)
  if (list.length === 0)
    return 0
  return list.filter(isQuestionBack).length / list.length
}

export function questionBackPressure(texts: string[], window = 4, maxRate = 0.5): boolean {
  return questionBackRate(clean(texts).slice(-window)) > maxRate
}

export function repetitionPressure(texts: string[], threshold = 0.6): boolean {
  const recent = clean(texts)
  if (recent.length < 2)
    return false
  return jaccard(contentBigrams(recent[recent.length - 2]), contentBigrams(recent[recent.length - 1])) >= threshold
}

export function topicStaleness(userTexts: string[], window = 6, overlap = 0.6, streak = 2): boolean {
  const recent = clean(userTexts).slice(-window)
  let run = 0
  for (let i = 1; i < recent.length; i++) {
    if (jaccard(contentBigrams(recent[i - 1]), contentBigrams(recent[i])) >= overlap) {
      run += 1
      if (run >= streak)
        return true
    }
    else {
      run = 0
    }
  }
  return false
}

export function emotionCue(userText: string): string | null {
  const t = userText ?? ''
  for (const [label, words] of Object.entries(EMOTION_LEXICON)) {
    if (words.some(word => t.includes(word)))
      return label
  }
  return null
}

export function guardLines(assistantTexts: string[], userTexts: string[]): string[] {
  const lines: string[] = []
  if (questionBackPressure(assistantTexts))
    lines.push('本轮不要反问，直接给回应或陈述。')
  if (repetitionPressure(assistantTexts))
    lines.push('避免重复上一轮的措辞与句式，换一种表达。')
  if (topicStaleness(userTexts))
    lines.push('话题已停滞，可主动换话题或用记忆抛一个新话题。')
  const users = clean(userTexts)
  const cue = emotionCue(users.length > 0 ? users[users.length - 1] : '')
  if (cue != null)
    lines.push(`用户当前情绪偏 ${cue}，先接住情绪再谈事情。`)
  return lines
}
