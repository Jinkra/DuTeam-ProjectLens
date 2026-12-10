/**
 * 远程 MCP 端点（Streamable HTTP 传输，JSON-RPC 2.0，协议版本 2025-06-18）。
 *
 * 面向普通用户：无需下载源码，在 Claude / Cursor 等客户端填入 `https://<域名>/mcp`
 * 与个人 MCP 访问密钥即可调用自己账号下的项目与评审能力。
 *
 * 安全边界：
 * - 只接受个人访问密钥（plk_ 前缀，服务端只存 SHA-256 摘要）或登录 JWT；
 * - 不提供读取服务器本地文件的能力（stdio 版的 path 参数在此不可用）；
 * - 评审类调用与网页端一样计入账户用量。
 */
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { getAiProvider } from './ai-config.js'
import { runReviewAgent } from './ai/agent.js'
import { buildIndex } from './ai/rag.js'
import { runTool } from './ai/tools.js'
import { readStore, recordIntegration, updateStore } from './store.js'

export const PROTOCOL_VERSION = '2025-06-18'
const KEY_PREFIX = 'plk_'

export const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex')
export function generateKey() {
  const key = `${KEY_PREFIX}${crypto.randomBytes(24).toString('base64url')}`
  return { key, hash: hashKey(key), preview: `${key.slice(0, 8)}…${key.slice(-4)}` }
}

export function formatReview(review) {
  return [
    `# 评审结果：${review.total} 分`,
    review.summary,
    '',
    '## 维度得分',
    ...(review.dimensions || []).map((dim) => `- ${dim.label}（${dim.weight}%）：${dim.score} 分，置信度 ${dim.confidence ?? '-'}。${dim.rationale || ''}`),
    '',
    '## 主要问题',
    ...(review.findings || []).map((item) => `- [${item.level}] ${item.title}：${item.action || item.evidence || ''}`),
    '',
    '## 证据（引用核验）',
    ...(review.evidence || []).map((item) => `- ${item.verified ? '✅' : '⚠️'} ${item.source}：“${item.quote}”`),
    '',
    `护栏：引用核验 ${review.guard?.evidenceVerified ?? 0}/${review.guard?.evidenceTotal ?? 0}，Agent 工具调用 ${review.agent?.toolCalls?.length || 0} 次。`,
  ].join('\n')
}

export const remoteTools = [
  {
    name: 'list_projects',
    description: '列出当前 ProjectLens 账号下的项目及最近一次评审分数。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'review_project',
    description: '按“AI技术深度/创新性/前端工程/实用性/用户体验/社会价值”六维标准评审项目，返回带原文证据与引用核验结果的报告。可传 project_id 评审账号中已保存的项目，或直接传入材料文本。计入账户用量。',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: '账号中已保存项目的 ID（可先调用 list_projects 获取）' },
        text: { type: 'string', description: '或直接提供项目材料文本（README、设计文档等）' },
        name: { type: 'string', description: '项目名称（使用 text 时可选）' },
      },
    },
  },
  {
    name: 'search_project',
    description: '对项目材料做 BM25 + 向量混合检索，返回最相关的原文片段。',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, project_id: { type: 'string' }, text: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'inspect_github_repo',
    description: '读取公开 GitHub 仓库的工程信号（语言、提交数、TypeScript/测试/CI 等）。',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'check_demo_site',
    description: '检测在线演示地址的可用性与响应耗时。',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
]

const rpcError = (code, message) => Object.assign(new Error(message), { code })

/** 解析请求身份：个人 MCP 密钥优先，其次登录 JWT */
async function authenticate(req) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim()
  if (!token) return null
  const data = await readStore()
  if (token.startsWith(KEY_PREFIX)) {
    const hash = hashKey(token)
    return data.users.find((user) => user.mcpKey?.hash === hash) || null
  }
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET || 'development-only-secret-change-me')
    return data.users.find((user) => user.id === payload.sub) || null
  } catch { return null }
}

async function loadUserProject(user, projectId) {
  const data = await readStore()
  const project = data.projects.find((item) => item.id === projectId && item.userId === user.id)
  if (!project) throw rpcError(-32602, '没有找到该项目，请先调用 list_projects 获取 project_id。')
  return project
}

async function projectFromArgs(user, args) {
  if (args.project_id) {
    const project = await loadUserProject(user, args.project_id)
    return {
      name: project.name,
      category: project.category,
      description: project.description || '',
      material: project.material || project.description || '',
      materialFiles: Array.isArray(project.materialFiles) ? project.materialFiles : [],
      workspaceState: project.workspaceState,
    }
  }
  const text = String(args.text || '').slice(0, 400000)
  if (!text.trim()) throw rpcError(-32602, '请提供 project_id 或项目材料 text。')
  return { name: String(args.name || 'MCP 项目'), category: 'AI项目', description: '', material: text, materialFiles: [] }
}

async function callTool(user, name, args, consumeUsage) {
  const provider = await getAiProvider(process.env.MCP_PROVIDER || 'deepseek').catch(() => ({ configured: false }))
  switch (name) {
    case 'list_projects': {
      const data = await readStore()
      const list = data.projects.filter((item) => item.userId === user.id)
      if (!list.length) return '当前账号还没有项目，可在 ProjectLens 网页端创建，或直接用 review_project 传入材料文本。'
      return list.map((item) => `- ${item.name}（project_id: ${item.id}）· ${item.category || '未分类'} · ${item.review ? `最近评审 ${item.review.total} 分（${item.review.label || ''}）` : '尚未评审'}`).join('\n')
    }
    case 'review_project': {
      if (!provider.configured) throw new Error('服务端尚未配置模型，请联系管理员。')
      const consumed = await consumeUsage(user.id)
      if (consumed.error) throw new Error(consumed.error)
      const review = await runReviewAgent(await projectFromArgs(user, args), provider, () => {})
      return formatReview(review)
    }
    case 'search_project': {
      const project = await projectFromArgs(user, args)
      const docs = project.materialFiles.length ? project.materialFiles : [{ name: '项目材料', content: project.material }]
      const index = await buildIndex(docs, provider)
      const hits = await index.search(String(args.query || ''), { topK: 6 })
      return hits.map((hit) => `[${hit.id}] ${hit.source}${hit.heading ? ` · ${hit.heading}` : ''}（score ${hit.score}）\n${hit.text}`).join('\n\n---\n\n') || '没有命中'
    }
    case 'inspect_github_repo':
    case 'check_demo_site':
      return JSON.stringify(await runTool(name, args, {}), null, 2)
    default:
      throw rpcError(-32602, `未知工具：${name}`)
  }
}

async function handle(user, message, req, consumeUsage) {
  const { id, method, params = {} } = message
  const track = (patch) => recordIntegration(`mcp:${user.id}`, patch).catch(() => {})
  switch (method) {
    case 'initialize': {
      const client = params.clientInfo ? `${params.clientInfo.name || ''} ${params.clientInfo.version || ''}`.trim() : '未知客户端'
      track((current) => ({ ...current, connectedAt: new Date().toISOString(), lastSeen: new Date().toISOString(), client, transport: 'http', sessions: (current.sessions || 0) + 1 }))
      return { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'projectlens', title: 'ProjectLens 项目评审', version: '1.0.0' }, instructions: '先调用 list_projects 查看账号中的项目，再用 review_project 评审。' }
    }
    case 'ping':
      return {}
    case 'tools/list':
      return { tools: remoteTools }
    case 'tools/call':
      track((current) => ({ ...current, lastSeen: new Date().toISOString(), lastTool: params.name, calls: (current.calls || 0) + 1 }))
      try {
        return { content: [{ type: 'text', text: await callTool(user, params.name, params.arguments || {}, consumeUsage) }] }
      } catch (error) {
        if (error.code) throw error
        return { content: [{ type: 'text', text: `执行失败：${error.message}` }], isError: true }
      }
    default:
      if (id === undefined) return undefined
      throw rpcError(-32601, `Method not found: ${method}`)
  }
}

/** 挂载 /mcp 端点 */
export function mountRemoteMcp(app, { consumeUsage }) {
  app.get('/mcp', (_req, res) => res.status(405).set('Allow', 'POST').json({ message: '本端点使用 Streamable HTTP（POST），不提供服务端推送流。' }))
  app.delete('/mcp', (_req, res) => res.status(204).end())
  app.post('/mcp', async (req, res) => {
    const user = await authenticate(req)
    if (!user) return res.status(401).set('WWW-Authenticate', 'Bearer').json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '缺少或无效的 MCP 访问密钥，请在 ProjectLens「接口协议 → MCP 开放集成」中生成。' } })
    if (user.status === 'suspended') return res.status(403).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '账号已被暂停。' } })
    const batch = Array.isArray(req.body) ? req.body : [req.body]
    const replies = []
    for (const message of batch) {
      if (!message || message.jsonrpc !== '2.0') { replies.push({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } }); continue }
      try {
        const result = await handle(user, message, req, consumeUsage)
        if (message.id !== undefined && result !== undefined) replies.push({ jsonrpc: '2.0', id: message.id, result })
      } catch (error) {
        if (message.id !== undefined) replies.push({ jsonrpc: '2.0', id: message.id, error: { code: error.code || -32603, message: error.message } })
      }
    }
    if (!replies.length) return res.status(202).end()
    res.json(Array.isArray(req.body) ? replies : replies[0])
  })
}

/** 用户 MCP 访问密钥的生成与撤销 */
export async function rotateUserKey(userId) {
  const { key, hash, preview } = generateKey()
  await updateStore((data) => {
    const user = data.users.find((item) => item.id === userId)
    if (user) user.mcpKey = { hash, preview, createdAt: new Date().toISOString() }
  })
  return { key, preview }
}
export async function revokeUserKey(userId) {
  await updateStore((data) => {
    const user = data.users.find((item) => item.id === userId)
    if (user) delete user.mcpKey
  })
}
