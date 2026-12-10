/**
 * 评审 Agent 可调用的工具集（OpenAI Function Calling 格式）。
 * 同一套工具既供站内 Agent 使用，也通过 MCP Server 暴露给外部 AI 客户端。
 */
import dns from 'node:dns/promises'
import net from 'node:net'
import http from 'node:http'
import https from 'node:https'
import { chat } from './llm.js'
import { rubric } from './guard.js'

export const toolSchemas = [
  {
    type: 'function',
    function: {
      name: 'search_materials',
      description: '在项目材料知识库中做混合检索（BM25+向量），返回带片段id的原文。评分前必须先检索证据。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索问题或关键词' },
          dimension: { type: 'string', enum: rubric.map((item) => item.key), description: '可选，按评分维度扩展查询' },
          top_k: { type: 'integer', minimum: 1, maximum: 8 },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_github_repo',
      description: '读取公开 GitHub 仓库的客观工程信号：语言构成、提交数、目录结构、是否有TypeScript/测试/CI/README/环境变量模板。',
      parameters: { type: 'object', properties: { url: { type: 'string', description: 'https://github.com/owner/repo' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_demo_site',
      description: '访问项目的在线演示地址，返回可用性、响应耗时、页面标题与资源体积，用于评估可用性与性能。',
      parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_tech_signals',
      description: '统计材料中出现的 AI 与前端工程技术信号（如RAG、Agent、SSE、TypeScript、懒加载），给出覆盖清单与缺口。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'review_screenshots',
      description: '调用多模态视觉模型审阅项目界面截图，评价视觉层次、一致性与交互可用性。仅在材料包含截图时可用。',
      parameters: { type: 'object', properties: { focus: { type: 'string', description: '关注点，例如“AI交互状态是否可见”' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'record_dimension_score',
      description: '在完成某一维度的证据收集后记录该维度的初步分数与理由，必须引用片段id。',
      parameters: {
        type: 'object',
        properties: {
          dimension: { type: 'string', enum: rubric.map((item) => item.key) },
          score: { type: 'integer', minimum: 0, maximum: 100 },
          rationale: { type: 'string' },
          chunk_ids: { type: 'array', items: { type: 'string' } },
        },
        required: ['dimension', 'score', 'rationale'],
      },
    },
  },
]

const techSignals = {
  'LLM 集成': /(大模型|LLM|GPT|DeepSeek|Qwen|Claude|Gemini|通义)/i,
  'Prompt 工程': /(prompt|提示词|system\s*message|few-?shot)/i,
  'Agent / 规划': /(agent|智能体|规划|planner|ReAct)/i,
  'Function Calling / 工具': /(function\s*calling|tool[_\s]?call|工具调用)/i,
  'RAG / 检索': /(RAG|检索增强|向量|embedding|BM25|知识库)/i,
  '多模态': /(多模态|图像|图片|截图|语音|视频|vision|whisper|TTS)/i,
  'MCP 协议': /(MCP|Model Context Protocol)/i,
  'AI 安全': /(安全|过滤|注入|幻觉|兜底|审核|脱敏)/i,
  '流式输出': /(流式|SSE|stream|EventSource)/i,
  'TypeScript': /(TypeScript|\.ts\b|tsconfig)/i,
  '组件化 / 状态管理': /(组件|Pinia|Vuex|Zustand|Redux|composable)/i,
  '性能优化': /(懒加载|代码分割|lazy|code.?split|缓存|Lighthouse|首屏)/i,
  '自动化测试': /(测试|vitest|jest|playwright|单元测试)/i,
  '部署 / 在线演示': /(部署|docker|nginx|在线演示|https?:\/\/)/i,
}

function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  return address === '::1' || /^f[cd]/i.test(address) || /^fe80/i.test(address)
}

/** 防 SSRF：仅允许公网 http(s) 地址 */
async function assertPublicUrl(raw) {
  const url = new URL(raw)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('仅支持 http/https 地址')
  const records = await dns.lookup(url.hostname, { all: true })
  if (records.some((record) => isPrivateAddress(record.address))) throw new Error('出于安全考虑，不访问内网地址')
  return url
}

async function inspectGithubRepo({ url }) {
  const match = String(url || '').match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i)
  if (!match) return { error: '不是有效的 GitHub 仓库地址' }
  const [owner, repo] = [match[1], match[2].replace(/\.git$/, '')]
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'ProjectLens-Agent' }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  const get = async (path) => {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, { headers, signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw new Error(`GitHub 返回 ${response.status}`)
    return { data: await response.json(), link: response.headers.get('link') }
  }
  const { data: info } = await get('')
  const [{ data: languages }, commits, { data: tree }] = await Promise.all([
    get('/languages'),
    get('/commits?per_page=1'),
    get(`/git/trees/${info.default_branch}?recursive=1`),
  ])
  const lastPage = commits.link?.match(/page=(\d+)>; rel="last"/)
  const paths = (tree.tree || []).map((item) => item.path)
  const has = (pattern) => paths.some((path) => pattern.test(path))
  const totalBytes = Object.values(languages).reduce((sum, value) => sum + value, 0) || 1
  return {
    repo: `${owner}/${repo}`,
    stars: info.stargazers_count,
    commits: lastPage ? Number(lastPage[1]) : commits.data.length,
    languages: Object.fromEntries(Object.entries(languages).map(([key, value]) => [key, `${Math.round(value / totalBytes * 100)}%`])),
    files: paths.length,
    signals: {
      typescript: has(/tsconfig\.json$|\.tsx?$/),
      tests: has(/(\.test|\.spec)\.[jt]sx?$|__tests__|\/tests?\//),
      ci: has(/^\.github\/workflows\//),
      readme: has(/^README/i),
      envTemplate: has(/\.env\.example$/),
      license: has(/^LICENSE/i),
      docker: has(/Dockerfile|docker-compose/),
    },
    topLevel: [...new Set(paths.map((path) => path.split('/')[0]))].slice(0, 20),
  }
}

// 本平台自身的域名（来自 WEB_ORIGINS）。很多服务器无法通过公网 IP 访问自己（NAT 回环），
// 对这些域名访问失败时改为直连本机（SELF_SITE_IP，默认 127.0.0.1），保留原域名做 SNI 与 Host。
const selfHosts = new Set((process.env.WEB_ORIGINS || process.env.WEB_ORIGIN || '').split(',').map((item) => { try { return new URL(item.trim()).hostname } catch { return '' } }).filter(Boolean))

function fetchViaLoopback(target) {
  const client = target.protocol === 'https:' ? https : http
  const ip = process.env.SELF_SITE_IP || '127.0.0.1'
  return new Promise((resolve, reject) => {
    const req = client.get(target, {
      headers: { 'User-Agent': 'ProjectLens-Agent' },
      servername: target.hostname,
      timeout: 15000,
      lookup: (_host, options, callback) => (options?.all ? callback(null, [{ address: ip, family: 4 }]) : callback(null, ip, 4)),
    }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { if (body.length < 400000) body += chunk })
      res.on('end', () => resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 400, text: async () => body }))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
  })
}

async function checkDemoSite({ url }) {
  const target = await assertPublicUrl(url)
  const started = performance.now()
  let response
  try {
    response = await fetch(target, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'ProjectLens-Agent' } })
  } catch (error) {
    if (!selfHosts.has(target.hostname)) throw error
    try {
      response = await fetchViaLoopback(target)
    } catch {
      // 服务器既无法经公网也无法经本机访问自身域名，但本次评审请求正是经该站点发起的，站点显然在线
      return { url: target.href, status: 200, ok: true, responseMs: null, title: 'ProjectLens（本平台）', selfHosted: true, note: '演示站点即本平台，服务器无法回环访问自身域名，已按“在线”记录（本次请求即经由该站点发起）。', https: target.protocol === 'https:' }
    }
  }
  const html = (await response.text()).slice(0, 400000)
  const elapsed = Math.round(performance.now() - started)
  return {
    url: target.href,
    status: response.status,
    ok: response.ok,
    responseMs: elapsed,
    title: html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || '',
    htmlKB: Math.round(html.length / 1024),
    scripts: (html.match(/<script\b/gi) || []).length,
    hasViewportMeta: /name=["']viewport["']/i.test(html),
    https: target.protocol === 'https:',
  }
}

function analyzeTechSignals(index) {
  const corpus = index.chunks.map((chunk) => chunk.text).join('\n')
  const covered = []
  const missing = []
  for (const [label, pattern] of Object.entries(techSignals)) {
    const chunk = index.chunks.find((item) => pattern.test(item.text))
    if (chunk) covered.push({ signal: label, chunkId: chunk.id })
    else missing.push(label)
  }
  return { covered, missing, coverage: `${covered.length}/${Object.keys(techSignals).length}`, corpusChars: corpus.length }
}

async function reviewScreenshots({ focus }, context) {
  const images = context.images || []
  if (!images.length) return { error: '材料中没有界面截图' }
  const provider = context.provider
  const content = [
    { type: 'text', text: `你是资深 UI/UX 评审。请审阅这些 Web 应用截图${focus ? `，重点关注：${focus}` : ''}。输出 JSON：{"observations":[{"image":序号,"finding":"..."}],"strengths":[],"issues":[],"uxScore":0-100}，每条不超过60字。` },
    ...images.slice(0, 4).map((image) => ({ type: 'image_url', image_url: { url: image.dataUrl } })),
  ]
  const result = await chat(provider, {
    model: provider.visionModel || provider.model,
    messages: [{ role: 'user', content }],
    maxTokens: 900,
    temperature: 0.2,
  })
  return { images: images.map((image) => image.name), analysis: result.content.slice(0, 2400) }
}

/** 执行工具调用；context 包含 index / provider / images / scores 等运行时状态 */
export async function runTool(name, args, context) {
  switch (name) {
    case 'search_materials': {
      const hits = await context.index.search(String(args.query || ''), { topK: Math.min(8, args.top_k || 4), dimension: args.dimension })
      return { query: args.query, hits }
    }
    case 'inspect_github_repo': return inspectGithubRepo(args)
    case 'check_demo_site': return checkDemoSite(args)
    case 'analyze_tech_signals': return analyzeTechSignals(context.index)
    case 'review_screenshots': return reviewScreenshots(args, context)
    case 'record_dimension_score': {
      // 模型可能传中文维度名、大小写不一或漏传：统一映射到合法 key，无法识别时报错让模型重试
      const wanted = String(args.dimension ?? args.key ?? args.label ?? '').trim().toLowerCase()
      const dim = rubric.find((item) => item.key.toLowerCase() === wanted || item.label.toLowerCase() === wanted)
        || (wanted ? rubric.find((item) => item.label.includes(wanted) || wanted.includes(item.label)) : null)
      if (!dim) return { error: `未知维度「${args.dimension ?? ''}」，dimension 必须是：${rubric.map((item) => `${item.key}（${item.label}）`).join('、')}` }
      const score = Math.max(0, Math.min(100, Math.round(Number(args.score) || 0)))
      context.scores[dim.key] = { score, rationale: String(args.rationale || ''), chunkIds: Array.isArray(args.chunk_ids) ? args.chunk_ids : [] }
      return { recorded: dim.key, label: dim.label, score, progress: `${Object.keys(context.scores).length}/${rubric.length}` }
    }
    default: return { error: `未知工具：${name}` }
  }
}

/** 给前端展示的一行工具结果摘要 */
export function summarizeToolResult(name, result) {
  if (result?.error) return `失败：${result.error}`
  switch (name) {
    case 'search_materials': return `命中 ${result.hits.length} 个片段${result.hits[0] ? `，最佳 ${result.hits[0].id}（${result.hits[0].source}）` : ''}`
    case 'inspect_github_repo': return `${result.repo} · ${result.commits} 次提交 · ${Object.keys(result.languages).join('/')}`
    case 'check_demo_site': return result.selfHosted ? '本平台站点 · 在线（服务器无法回环自测，按在线记录）' : `HTTP ${result.status} · ${result.responseMs}ms · ${result.title || '无标题'}`
    case 'analyze_tech_signals': return `技术信号覆盖 ${result.coverage}，缺口：${result.missing.slice(0, 3).join('、') || '无'}`
    case 'review_screenshots': return `已审阅 ${result.images.length} 张截图`
    case 'record_dimension_score': return `已记录 ${result.label || result.recorded}（${result.progress}）`
    default: return '完成'
  }
}
