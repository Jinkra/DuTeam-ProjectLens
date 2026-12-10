/**
 * OpenAI 兼容 Chat Completions 客户端。
 * 统一封装：普通调用、流式调用（SSE 解析）、Function Calling 工具调用累积。
 * 兼容 DeepSeek / OpenAI / 通义千问等实现了 OpenAI 协议的服务。
 */

const DEFAULT_TIMEOUT = 90000
const STREAM_IDLE_TIMEOUT = 60000
const STREAM_TOTAL_TIMEOUT = 300000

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
  // 混合思考模型（DeepSeek V3.1+/V4、Qwen3、GLM、豆包等）默认可能开启思考：思考内容占用输出额度、拖慢响应，
  // 甚至导致正文/工具调用为空。业务调用一律显式关闭思考；服务端不认识该参数时自动去掉重试（见 post）。
  if (thinkingToggle(body.model) && !noThinkingParam.has(thinkingKey(provider, body.model))) {
    body.thinking = { type: 'disabled' }
    if (/qwen/i.test(body.model)) body.enable_thinking = false
  }
  return body
}

const noThinkingParam = new Set()
const thinkingKey = (provider, model) => `${provider?.baseUrl || ''}|${model}`
const thinkingToggle = (model) => /deepseek|qwen|glm|doubao|kimi|hunyuan/i.test(model) && !/reasoner|r1\b/i.test(model)
const rejectsThinking = (status, text) => status === 400 || status === 422 ? /thinking|enable_thinking|unrecognized|unknown|not permitted|extra/i.test(text) : false

async function post(provider, path, body, timeout = DEFAULT_TIMEOUT, signal = AbortSignal.timeout(timeout)) {
  const send = (payload) => fetch(`${provider.baseUrl}${path}`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify(payload),
  })
  let response = await send(body)
  if (!response.ok) {
    let text = await response.text().catch(() => '')
    if ('thinking' in body && rejectsThinking(response.status, text)) {
      noThinkingParam.add(thinkingKey(provider, body.model))
      const { thinking, enable_thinking, ...plain } = body
      response = await send(plain)
      text = response.ok ? '' : await response.text().catch(() => '')
    }
    if (response.ok) return response
    const error = new Error(`模型服务返回${response.status}${text ? `：${text.slice(0, 200)}` : ''}`)
    error.status = response.status
    throw error
  }
  return response
}

/** 非流式调用，返回 { content, toolCalls, finishReason, usage } */
async function chatOnce(provider, options) {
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
async function chatStreamOnce(provider, options, onToken = () => {}) {
  // 流式调用用“空闲超时”而不是总超时：推理模型思考时间可能很长，只要持续有数据（含思考内容）就不中断；
  // 连续 STREAM_IDLE_TIMEOUT 无数据才判定超时，另有总时长上限兜底
  const controller = new AbortController()
  const timeoutError = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
  let idleTimer
  const touch = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => controller.abort(timeoutError()), options.idleTimeout ?? STREAM_IDLE_TIMEOUT) }
  const totalTimer = setTimeout(() => controller.abort(timeoutError()), options.timeout ?? STREAM_TOTAL_TIMEOUT)
  touch()
  try {
    return await readStream(await post(provider, '/chat/completions', buildBody(provider, { ...options, stream: true }), undefined, controller.signal), options, onToken, touch)
  } finally {
    clearTimeout(idleTimer)
    clearTimeout(totalTimer)
  }
}

async function readStream(response, options, onToken, touch) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let finishReason = null
  const toolCalls = []

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    touch()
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
      // 推理模型的思考内容不计入正文，但转给调用方用于显示进度、保持连接有数据流动
      const reasoning = delta.reasoning_content || delta.reasoning
      if (reasoning) options.onReasoning?.(reasoning)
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

// 带"思考"的模型（推理模型或默认开启思考的新版本）会把思考内容计入 max_tokens，
// 可能导致正文为空或被截断。遇到这种情况时自动放大输出上限重试一次。
const RETRY_MAX_TOKENS = 8000
const isEmpty = (reply) => !reply.toolCalls.length && !reply.content.trim()
const needsRetry = (reply, options) => isEmpty(reply) || (reply.finishReason === 'length' && !reply.toolCalls.length && (options.maxTokens ?? 2048) < RETRY_MAX_TOKENS && options.json)
const retryTokens = (options) => Math.max(options.maxTokens ?? 2048, RETRY_MAX_TOKENS)

export async function chat(provider, options) {
  const reply = await chatOnce(provider, options)
  return needsRetry(reply, options) ? chatOnce(provider, { ...options, maxTokens: retryTokens(options) }) : reply
}

export async function chatStream(provider, options, onToken = () => {}, onReset = () => {}) {
  const reply = await chatStreamOnce(provider, options, onToken)
  if (!needsRetry(reply, options)) return reply
  onReset()
  return chatStreamOnce(provider, { ...options, maxTokens: retryTokens(options) }, onToken)
}
