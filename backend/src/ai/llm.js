/**
 * OpenAI 兼容 Chat Completions 客户端。
 * 统一封装：普通调用、流式调用（SSE 解析）、Function Calling 工具调用累积。
 * 兼容 DeepSeek / OpenAI / 通义千问等实现了 OpenAI 协议的服务。
 */

const DEFAULT_TIMEOUT = 90000

/** 推理模型（如 deepseek-reasoner）不支持 tools / json_object，统一降级为对话模型 */
export function chatModel(provider) {
  const model = String(provider?.model || '')
  if (/^deepseek-reasoner$/i.test(model)) return 'deepseek-chat'
  return model
}

function buildBody(provider, { messages, tools, temperature = 0.2, maxTokens = 2048, json = false, stream = false, model }) {
  const body = {
    model: model || chatModel(provider),
    temperature,
    max_tokens: maxTokens,
    messages,
    stream,
  }
  if (tools?.length) {
    body.tools = tools
    body.tool_choice = 'auto'
  }
  if (json) body.response_format = { type: 'json_object' }
  return body
}

async function post(provider, path, body, timeout = DEFAULT_TIMEOUT) {
  const response = await fetch(`${provider.baseUrl}${path}`, {
    method: 'POST',
    signal: AbortSignal.timeout(timeout),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    const error = new Error(`模型服务返回${response.status}${text ? `：${text.slice(0, 200)}` : ''}`)
    error.status = response.status
    throw error
  }
  return response
}

/** 非流式调用，返回 { content, toolCalls, finishReason, usage } */
export async function chat(provider, options) {
  const response = await post(provider, '/chat/completions', buildBody(provider, options), options.timeout)
  const data = await response.json()
  const choice = data.choices?.[0] || {}
  return {
    content: choice.message?.content || '',
    toolCalls: choice.message?.tool_calls || [],
    finishReason: choice.finish_reason,
    usage: data.usage || null,
  }
}

/**
 * 流式调用：逐 token 回调 onToken，同时把分片到达的 tool_calls 拼装完整。
 * 返回值结构与 chat() 一致，便于 Agent 循环统一处理。
 */
export async function chatStream(provider, options, onToken = () => {}) {
  const response = await post(provider, '/chat/completions', buildBody(provider, { ...options, stream: true }), options.timeout)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let finishReason = null
  const toolCalls = []

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const raw of lines) {
      const line = raw.trim()
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') continue
      let chunk
      try { chunk = JSON.parse(payload) } catch { continue }
      const choice = chunk.choices?.[0]
      if (!choice) continue
      const delta = choice.delta || {}
      if (delta.content) {
        content += delta.content
        onToken(delta.content)
      }
      for (const part of delta.tool_calls || []) {
        const index = part.index ?? 0
        toolCalls[index] ||= { id: '', type: 'function', function: { name: '', arguments: '' } }
        if (part.id) toolCalls[index].id = part.id
        if (part.function?.name) toolCalls[index].function.name += part.function.name
        if (part.function?.arguments) toolCalls[index].function.arguments += part.function.arguments
      }
      if (choice.finish_reason) finishReason = choice.finish_reason
    }
  }
  return { content, toolCalls: toolCalls.filter(Boolean), finishReason }
}

/** 调用 /embeddings；服务不支持时返回 null，由调用方降级为本地向量 */
export async function embed(provider, inputs) {
  if (!provider?.embeddingModel) return null
  try {
    const response = await post(provider, '/embeddings', { model: provider.embeddingModel, input: inputs }, 30000)
    const data = await response.json()
    return (data.data || []).map((item) => item.embedding)
  } catch {
    return null
  }
}

/** 从模型输出中提取 JSON 对象，容忍 ```json 包裹与前后说明文字 */
export function extractJson(content) {
  const cleaned = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('模型没有返回可识别的JSON对象。')
  return JSON.parse(cleaned.slice(start, end + 1))
}
