import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'

test('汇总输出被截断时自动以紧凑格式重试', async () => {
  const { runReviewAgent } = await import('../src/ai/agent.js')
  let synthCalls = 0
  const maxTokens = []
  const review = {
    total: 70, summary: '项目具备 Agent 能力。',
    dimensions: ['aiDepth', 'innovation', 'engineering', 'practicality', 'experience', 'value'].map((key) => ({ key, score: 70 })),
    findings: [], evidence: [], nextSteps: ['补充评测'],
  }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      const request = JSON.parse(body)
      if (!request.stream) return res.end(JSON.stringify({ choices: [{ message: { content: '{"steps":[]}' }, finish_reason: 'stop' }] }))
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`)
      if (request.tools) { send({ content: '完成' }, 'stop'); return res.end('data: [DONE]\n\n') }
      synthCalls += 1; maxTokens.push(request.max_tokens)
      send({ reasoning_content: '先分析材料。' })
      if (synthCalls === 1) send({ content: JSON.stringify(review).slice(0, 60) }, 'length')
      else send({ content: JSON.stringify(review) }, 'stop')
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise((r) => server.listen(0, r))
  const events = []
  try {
    const result = await runReviewAgent({ name: 'T', materialFiles: [{ name: 'README.md', content: '项目使用 RAG。'.repeat(20) }] }, { configured: true, baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 't', model: 'mock' }, (e) => events.push(e))
    assert.equal(synthCalls, 2)
    assert.ok(events.some((e) => e.type === 'stage' && /思考中/.test(e.detail || '')), '应显示模型思考进度')
    assert.deepEqual(maxTokens, [8000, 8000])
    assert.ok(events.some((e) => e.type === 'guard' && /紧凑/.test(e.message)))
    assert.equal(result.dimensions.length, 6)
  } finally { server.close() }
})

test('本站域名公网不可达时改为直连本机', async () => {
  const server = http.createServer((req, res) => { res.end(`<html><title>${req.headers.host}</title></html>`) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  process.env.WEB_ORIGINS = `http://example.com:${port}`
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new TypeError('fetch failed') }
  try {
    const { runTool } = await import(`../src/ai/tools.js?self=${Date.now()}`)
    const result = await runTool('check_demo_site', { url: `http://example.com:${port}/` }, {})
    assert.equal(result.status, 200)
    assert.equal(result.title, `example.com:${port}`)
    await assert.rejects(() => runTool('check_demo_site', { url: 'http://example.org/' }, {}))
    await new Promise((r) => server.close(r))
    const offline = await runTool('check_demo_site', { url: `http://example.com:${port}/` }, {})
    assert.equal(offline.selfHosted, true)
    assert.equal(offline.ok, true)
  } finally { globalThis.fetch = realFetch; if (server.listening) server.close() }
})

function thinkingModelServer() {
  // 模拟“思考占满上限”的模型：max_tokens < 8000 时只返回思考、正文为空
  const calls = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      const request = JSON.parse(body)
      calls.push(request)
      const truncated = request.max_tokens < 8000
      const content = truncated ? '' : (request.response_format ? JSON.stringify({ summary: '回答结构清晰', structure: 80, evidence: 70, credibility: 75, strengths: ['有数据'], suggestions: ['补充对比实验'], followUp: '如何评测？' }) : '最需要改进的三点：……')
      if (request.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '思考中…' }, finish_reason: null }] })}\n\n`)
        if (content) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\n`)
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: truncated ? 'length' : 'stop' }] })}\n\n`)
        return res.end('data: [DONE]\n\n')
      }
      res.end(JSON.stringify({ choices: [{ message: { content, reasoning_content: '思考中…' }, finish_reason: truncated ? 'length' : 'stop' }] }))
    })
  })
  return new Promise((r) => server.listen(0, () => r({ server, calls, provider: { configured: true, baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 't', model: 'deepseek-reasoner' } })))
}

test('思考占满输出上限时，流式与非流式调用都自动放大上限重试', async () => {
  const { chat, chatStream } = await import('../src/ai/llm.js')
  const { server, calls, provider } = await thinkingModelServer()
  try {
    const a = await chat(provider, { messages: [{ role: 'user', content: 'hi' }], maxTokens: 600 })
    assert.match(a.content, /三点/)
    let resets = 0
    const b = await chatStream(provider, { messages: [{ role: 'user', content: 'hi' }], maxTokens: 600 }, () => {}, () => { resets += 1 })
    assert.match(b.content, /三点/)
    assert.equal(resets, 1)
    assert.deepEqual(calls.map((c) => c.max_tokens), [600, 8000, 600, 8000])
    assert.ok(calls.every((c) => c.model === 'deepseek-chat'), '推理模型应降级为对话模型')
  } finally { server.close() }
})

test('答辩分析走统一调用层并能从思考截断中恢复', async () => {
  const { analyzeDefenseAnswer } = await import('../src/defense.js')
  const { server, calls, provider } = await thinkingModelServer()
  try {
    const result = await analyzeDefenseAnswer({ project: { name: 'T', material: 'x'.repeat(50000) }, question: 'Q', answer: 'A', provider })
    assert.equal(result.mode, 'ai')
    assert.equal(result.structure, 80)
    assert.equal(calls.length, 2)
    assert.ok(JSON.parse(calls[0].messages[1].content).project.material.length <= 24000)
  } finally { server.close() }
})

test('评审 Agent 会读取项目工作流节点上保存的材料', async () => {
  const { runReviewAgent } = await import('../src/ai/agent.js')
  let seenMaterial = ''
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      const request = JSON.parse(body)
      seenMaterial += JSON.stringify(request.messages)
      if (!request.stream) return res.end(JSON.stringify({ choices: [{ message: { content: '{"steps":[]}' }, finish_reason: 'stop' }] }))
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const review = { total: 80, summary: 's', dimensions: ['aiDepth', 'innovation', 'engineering', 'practicality', 'experience', 'value'].map((key) => ({ key, score: 80 })), findings: [], evidence: [], nextSteps: [] }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: request.tools ? '完成' : JSON.stringify(review) }, finish_reason: 'stop' }] })}\n\n`)
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise((r) => server.listen(0, r))
  const provider = { configured: true, baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 't', model: 'mock' }
  const readme = Array.from({ length: 6 }, (_, i) => `## 第${i + 1}节\n${'节点材料正文，介绍检索增强与 Agent 工具调用。'.repeat(20)}`).join('\n\n')
  const chunks = async (project) => {
    const events = []
    await runReviewAgent(project, provider, (e) => events.push(e))
    return Number(events.find((e) => e.type === 'stage' && e.stage === 'index' && e.status === 'done').detail.match(/^(\d+)/)[1])
  }
  try {
    const bare = await chunks({ name: 'T', description: '简介' })
    const withNode = await chunks({ name: 'T', description: '简介', workspaceState: { workflow: { nodes: [{ data: { config: { files: [{ name: 'README.md', content: readme }] } } }] } } })
    assert.equal(bare, 1)
    assert.ok(withNode > bare + 3, `节点材料应被切块索引（${withNode}）`)
  } finally { server.close() }
})

test('流式调用：持续有数据（含思考）就不超时，长时间无数据才超时', async () => {
  const { chatStream } = await import('../src/ai/llm.js')
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const stall = req.url.includes('stall')
    let n = 0
    const tick = setInterval(() => {
      n += 1
      if (stall && n > 1) return
      if (n <= 8) return res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '想' }, finish_reason: null }] })}\n\n`)
      clearInterval(tick)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '完成' }, finish_reason: 'stop' }] })}\n\n`)
      res.end('data: [DONE]\n\n')
    }, 150)
    req.on('close', () => clearInterval(tick))
  })
  await new Promise((r) => server.listen(0, r))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    // 总耗时约 1.35s，远超 400ms 空闲阈值，但每 150ms 都有思考数据，不应超时
    const ok = await chatStream({ baseUrl: `${base}/v1`, apiKey: 't', model: 'm' }, { messages: [], idleTimeout: 400, timeout: 5000 })
    assert.equal(ok.content, '完成')
    await assert.rejects(
      () => chatStream({ baseUrl: `${base}/stall`, apiKey: 't', model: 'm' }, { messages: [], idleTimeout: 400, timeout: 5000 }),
      (error) => error.name === 'TimeoutError',
    )
  } finally { server.close() }
})

test('混合思考模型默认显式关闭思考；服务端不认该参数时自动去掉重试', async () => {
  const seen = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      const request = JSON.parse(body)
      seen.push(request)
      if (request.model === 'strict-deepseek' && request.thinking) { res.writeHead(400); return res.end('{"error":"Unrecognized request argument supplied: thinking"}') }
      res.end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }))
    })
  })
  await new Promise((r) => server.listen(0, r))
  const { chat } = await import('../src/ai/llm.js')
  const base = { baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 't' }
  try {
    assert.equal((await chat({ ...base, model: 'deepseek-v4-flash-0731' }, { messages: [] })).content, 'ok')
    assert.deepEqual(seen.at(-1).thinking, { type: 'disabled' })
    await chat({ ...base, model: 'deepseek-r1' }, { messages: [] })
    assert.equal(seen.at(-1).thinking, undefined)
    assert.equal((await chat({ ...base, model: 'strict-deepseek' }, { messages: [] })).content, 'ok')
    assert.equal(seen.at(-1).thinking, undefined)
    const count = seen.length
    await chat({ ...base, model: 'strict-deepseek' }, { messages: [] })
    assert.equal(seen.length, count + 1, '记住不支持后不再携带参数')
  } finally { server.close() }
})

test('模型返回全 0 / 无效评分时不入库，转兜底评审', async () => {
  const { runReviewAgent } = await import('../src/ai/agent.js')
  const zero = { total: 0, summary: '', dimensions: [], findings: [], evidence: [], nextSteps: [] }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      const request = JSON.parse(body)
      if (!request.stream) return res.end(JSON.stringify({ choices: [{ message: { content: '{"steps":[]}' }, finish_reason: 'stop' }] }))
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`)
      send({ content: request.tools ? '完成' : JSON.stringify(zero) }, 'stop')
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise((r) => server.listen(0, r))
  try {
    await assert.rejects(
      () => runReviewAgent({ name: 'T', materialFiles: [{ name: 'README.md', content: '项目使用 RAG。'.repeat(20) }] }, { configured: true, baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 't', model: 'mock' }, () => {}),
      /有效的维度评分/,
    )
  } finally { server.close() }
})

test('空回复（无正文无工具调用）自动重试一次', async () => {
  let calls = 0
  const server = http.createServer((req, res) => {
    req.resume(); req.on('end', () => {
      calls += 1
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: calls === 1 ? { reasoning: '想…' } : { content: '你好' }, finish_reason: 'stop' }] })}\n\n`)
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise((r) => server.listen(0, r))
  const { chatStream } = await import('../src/ai/llm.js')
  let resets = 0
  try {
    const reply = await chatStream({ baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 't', model: 'm' }, { messages: [], maxTokens: 1200 }, () => {}, () => { resets += 1 })
    assert.equal(reply.content, '你好')
    assert.equal(calls, 2)
    assert.equal(resets, 1)
  } finally { server.close() }
})

test('记录维度评分：中文名/大小写自动映射，非法维度报错且不计入进度', async () => {
  const { runTool, summarizeToolResult } = await import('../src/ai/tools.js')
  const context = { scores: {} }
  const a = await runTool('record_dimension_score', { dimension: '实用性', score: 85, rationale: 'x' }, context)
  assert.equal(a.recorded, 'practicality')
  assert.match(summarizeToolResult('record_dimension_score', a), /已记录 实用性（1\/6）/)
  const b = await runTool('record_dimension_score', { dimension: 'AIDEPTH', score: '90', rationale: 'x' }, context)
  assert.equal(b.recorded, 'aiDepth')
  await runTool('record_dimension_score', { dimension: 'aiDepth', score: 88, rationale: 'y' }, context)
  const c = await runTool('record_dimension_score', { score: 70, rationale: 'x' }, context).catch((e) => ({ error: e.message }))
  assert.ok(c.error, '缺维度应报错')
  assert.doesNotMatch(summarizeToolResult('record_dimension_score', c), /undefined/)
  assert.deepEqual(Object.keys(context.scores).sort(), ['aiDepth', 'practicality'])
})

test('助手：未携带材料时用已保存项目补齐材料与最近评审，携带材料时不覆盖', async () => {
  const { hasMaterialContent, mergeStoredProject } = await import('../src/assistant.js')
  const stored = {
    name: '课伴', description: '校园学习助手', material: '检索方案：BM25 + 向量 + RRF 融合',
    workspaceState: { workflow: { nodes: [{ data: { config: { files: [{ name: 'README.md', content: '讲义按标题切块' }] } } }] } },
    review: { label: 'v1.2', total: 77, summary: '良好', dimensions: [], findings: [] },
  }
  assert.equal(hasMaterialContent({}), false)
  assert.equal(hasMaterialContent({ materials: ['README.md'] }), false)
  const merged = mergeStoredProject(stored, { id: 'p1' }, {})
  assert.equal(merged.project.name, '课伴')
  assert.deepEqual(merged.context.materials.map((m) => m.name), ['项目材料', 'README.md'])
  assert.equal(merged.context.workflowReport.total, 77)
  assert.deepEqual(mergeStoredProject(null, { id: 'x' }, {}), { project: { id: 'x' }, context: {} })
  assert.equal(hasMaterialContent({ materials: [{ name: 'a', content: 'b' }] }), true)
})
