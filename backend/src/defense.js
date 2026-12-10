import { chat } from './ai/llm.js'
import { extractJson } from './review.js'

export async function analyzeDefenseAnswer({ project, question, answer, provider }) {
  if (!provider?.configured) throw new Error('当前模型尚未配置，无法执行AI答辩分析。')
  const messages = [
    {
      role: 'system',
      content: '你是高校AI竞赛答辩教练。请结合项目上下文、评委问题和学生本次回答进行真实分析，不得返回固定话术，不得假设项目拥有材料中没有的能力。仅输出JSON：summary为总体评价；structure、evidence、credibility为0到100整数；strengths和suggestions为字符串数组；followUp为一条针对本次回答的追问。建议必须具体、可执行，并点明应补充的数据、材料或表达结构。',
    },
    { role: 'user', content: JSON.stringify({ project: { ...project, material: String(project.material || '').slice(0, 24000) }, question, answer }) },
  ]
  let reply
  try {
    // 走统一调用层：推理模型自动降级为对话模型、思考占满上限时自动重试；
    // 超时设在 CDN 回源超时（约 100s）之前，给用户明确提示而不是 524
    reply = await chat(provider, { messages, json: true, temperature: 0.25, maxTokens: 3000, timeout: 85000 })
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error('模型响应超时，请稍后重试。')
    throw error
  }
  const content = reply.content
  if (!content) throw new Error('模型没有返回答辩分析。')
  const result = extractJson(content)
  if (!result.summary || !Array.isArray(result.suggestions)) throw new Error('模型返回的答辩分析结构不完整。')
  return { ...result, mode: 'ai' }
}
