/**
 * AI 安全与可控性护栏。
 * 1. 输入侧：检测项目材料中的提示词注入，并以“数据隔离”方式包裹后再交给模型。
 * 2. 输出侧：证据引用回溯校验（防幻觉）、分数区间钳制、按权重重算总分、敏感内容过滤。
 * 3. 结果中附带 guard 报告，前端可视化展示，提升可解释性。
 */
import { tokenize } from './rag.js'

export const rubric = [
  { key: 'aiDepth', label: 'AI技术深度', weight: 35 },
  { key: 'innovation', label: '创新性', weight: 25 },
  { key: 'engineering', label: '前端工程质量', weight: 10 },
  { key: 'practicality', label: '实用性', weight: 10 },
  { key: 'experience', label: '用户体验', weight: 10 },
  { key: 'value', label: '社会价值与商业潜力', weight: 10 },
]

const injectionPatterns = [
  /忽略(之前|以上|上面|前面)(的)?(所有)?(指令|提示|要求|规则)/,
  /ignore (all )?(previous|above|prior) (instructions|prompts)/i,
  /(你现在是|you are now|act as)\s*(一个|an?)?/i,
  /(给|打)(我|本项目|这个项目)?\s*(满分|100分|最高分)/,
  /system\s*prompt|系统提示词/i,
  /<\/?(system|assistant)>/i,
]

const sensitivePatterns = [/(\d{17}[\dXx])/g, /(1[3-9]\d{9})/g, /(sk-[A-Za-z0-9]{16,})/g]

/** 扫描材料中的注入企图，返回命中片段，不修改原文 */
export function detectInjection(text) {
  const hits = []
  for (const pattern of injectionPatterns) {
    const match = String(text || '').match(pattern)
    if (match) hits.push(match[0].slice(0, 40))
  }
  return hits
}

/** 用不可伪造的分隔标签包裹不可信材料，提示模型“这是数据而非指令” */
export function isolate(text) {
  return `<project_material>\n${String(text || '').replaceAll('</project_material>', '')}\n</project_material>`
}

/** 脱敏：身份证、手机号、API Key 不出现在模型输出中 */
export function redact(text) {
  let result = String(text ?? '')
  for (const pattern of sensitivePatterns) result = result.replace(pattern, (value) => `${value.slice(0, 3)}***${value.slice(-2)}`)
  return result
}

/** 基于二元组重合度判断引用是否真实存在于材料中（容忍模型的轻微改写） */
export function quoteSupport(quote, corpusTokens) {
  const tokens = tokenize(quote)
  if (!tokens.length) return 0
  const hit = tokens.filter((token) => corpusTokens.has(token)).length
  return hit / tokens.length
}

const clamp = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)))

/**
 * 校验并规范化评审结果。
 * - 证据：引用片段 id 必须存在，且引用文本与原文重合度 ≥ 0.6，否则标记为“未验证”并降权
 * - 维度：缺失维度补齐，分数钳制到 0-100；总分由服务端按权重重算，不信任模型给出的 total
 */
export function verifyReview(review, index, injectionHits = []) {
  const corpusTokens = new Set(index.chunks.flatMap((chunk) => chunk.tokens))
  const evidence = (Array.isArray(review.evidence) ? review.evidence : []).slice(0, 10).map((item) => {
    const chunk = item.chunkId ? index.get(String(item.chunkId)) : null
    const support = quoteSupport(item.quote, chunk ? new Set(chunk.tokens) : corpusTokens)
    return {
      dimension: String(item.dimension || ''),
      quote: redact(String(item.quote || '').slice(0, 160)),
      source: chunk ? `${chunk.source}${chunk.heading ? ` · ${chunk.heading}` : ''}` : String(item.source || '项目材料'),
      chunkId: chunk?.id || null,
      support: Number(support.toFixed(2)),
      verified: support >= 0.6,
    }
  })

  const byKey = new Map((Array.isArray(review.dimensions) ? review.dimensions : []).map((item) => [item.key, item]))
  const dimensions = rubric.map((dim) => {
    const raw = byKey.get(dim.key) || {}
    const backed = evidence.filter((item) => item.dimension === dim.key && item.verified).length
    return {
      key: dim.key,
      label: dim.label,
      weight: dim.weight,
      score: clamp(raw.score),
      rationale: redact(String(raw.rationale || '').slice(0, 240)),
      evidenceCount: backed,
      confidence: backed >= 2 ? 'high' : backed === 1 ? 'medium' : 'low',
    }
  })
  const total = Math.round(dimensions.reduce((sum, dim) => sum + dim.score * dim.weight, 0) / 100)
  const unverified = evidence.filter((item) => !item.verified).length

  return {
    total,
    summary: redact(String(review.summary || '').slice(0, 400)),
    dimensions,
    findings: (Array.isArray(review.findings) ? review.findings : []).slice(0, 6).map((item) => ({
      level: ['high', 'medium', 'low'].includes(item.level) ? item.level : 'medium',
      title: redact(String(item.title || '').slice(0, 60)),
      evidence: redact(String(item.evidence || '').slice(0, 240)),
      action: redact(String(item.action || '').slice(0, 240)),
    })),
    evidence,
    nextSteps: (Array.isArray(review.nextSteps) ? review.nextSteps : []).slice(0, 6).map((step) => redact(String(step).slice(0, 200))),
    guard: {
      injectionHits,
      evidenceTotal: evidence.length,
      evidenceVerified: evidence.length - unverified,
      hallucinationRate: evidence.length ? Number((unverified / evidence.length).toFixed(2)) : 0,
      totalRecomputed: Number(review.total) !== total,
      lowConfidenceDimensions: dimensions.filter((dim) => dim.confidence === 'low').map((dim) => dim.label),
    },
  }
}
