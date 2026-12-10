import 'dotenv/config'
import bcrypt from 'bcryptjs'
import cors from 'cors'
import express from 'express'
import crypto from 'node:crypto'
import { requireAuth, signToken } from './auth.js'
import { chatWithProject, hasMaterialContent, mergeStoredProject } from './assistant.js'
import { fetchProviderModels, getAiProvider, getAiProviders, publicProvider, saveAiProvider, testProvider } from './ai-config.js'
import { createReview } from './review.js'
import { analyzeDefenseAnswer } from './defense.js'
import { readIntegration, readStore, updateStore } from './store.js'
import { mountRemoteMcp, revokeUserKey, rotateUserKey } from './mcp-remote.js'

const app = express()
const port = Number(process.env.PORT || 4100)
const configuredOrigins = (process.env.WEB_ORIGINS || process.env.WEB_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
const isLocalOrigin = (origin) => /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)
const adminEmails = (process.env.ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean)
const defaultAdmin = {
  username: process.env.ADMIN_USERNAME || 'admin',
  password: process.env.ADMIN_PASSWORD || 'admin123',
  email: process.env.ADMIN_EMAIL || 'admin@projectlens.local',
}
const judgeAccount = {
  name: process.env.JUDGE_NAME || '评委测试账号',
  email: process.env.JUDGE_EMAIL?.trim().toLowerCase() || '',
  password: process.env.JUDGE_PASSWORD || '',
  plan: ['free', 'pro', 'team'].includes(process.env.JUDGE_PLAN) ? process.env.JUDGE_PLAN : 'pro',
}
// Rolling-window limits are enforced server-side for every AI operation.
const planLimits = {
  free: { fourHours: 5, day: 15, week: 50, month: 100, total: 100 },
  pro: { fourHours: 40, day: 150, week: 800, month: 2000, total: 2000 },
  team: { fourHours: 120, day: 500, week: 3000, month: 10000, total: 10000 },
}

function publicUser(user) {
  return { id: user.id, name: user.name, username: user.username || null, email: user.email, role: user.role || (adminEmails.includes(user.email) ? 'admin' : 'user'), plan: user.plan || 'free' }
}

async function ensureDefaultAdmin() {
  await updateStore(async (data) => {
    const existing = data.users.find((user) => user.username === defaultAdmin.username || user.email === defaultAdmin.email)
    if (existing) {
      existing.username = defaultAdmin.username
      existing.role = 'admin'
      existing.status = 'active'
      return
    }
    const createdAt = new Date().toISOString()
    data.users.push({ id: crypto.randomUUID(), username: defaultAdmin.username, name: '系统管理员', email: defaultAdmin.email, passwordHash: await bcrypt.hash(defaultAdmin.password, 10), role: 'admin', status: 'active', plan: 'free', billingCycle: 'monthly', usagePeriodStartedAt: createdAt, usageEvents: [], createdAt })
  })
}

async function ensureJudgeAccount() {
  if (!judgeAccount.email || !judgeAccount.password) return
  await updateStore(async (data) => {
    const existing = data.users.find((user) => user.email === judgeAccount.email)
    if (existing) {
      existing.name = judgeAccount.name
      existing.passwordHash = await bcrypt.hash(judgeAccount.password, 10)
      existing.role = 'user'
      existing.status = 'active'
      existing.plan = judgeAccount.plan
      existing.billingCycle ||= 'monthly'
      existing.usageEvents ||= []
      return
    }
    const createdAt = new Date().toISOString()
    data.users.push({ id: crypto.randomUUID(), name: judgeAccount.name, email: judgeAccount.email, passwordHash: await bcrypt.hash(judgeAccount.password, 10), role: 'user', status: 'active', plan: judgeAccount.plan, billingCycle: 'monthly', usagePeriodStartedAt: createdAt, usageEvents: [], createdAt })
  })
}

function usageSnapshot(user, now = Date.now()) {
  const plan = user.plan || 'free'
  const limits = planLimits[plan] || planLimits.free
  const events = (user.usageEvents || []).map((value) => new Date(value).getTime()).filter(Number.isFinite)
  const periodStart = new Date(user.usagePeriodStartedAt || user.subscriptionUpdatedAt || user.createdAt || 0).getTime()
  const used = {
    fourHours: events.filter((time) => time >= now - 4 * 60 * 60 * 1000).length,
    day: events.filter((time) => time >= now - 24 * 60 * 60 * 1000).length,
    week: events.filter((time) => time >= now - 7 * 24 * 60 * 60 * 1000).length,
    month: events.filter((time) => time >= now - 30 * 24 * 60 * 60 * 1000).length,
    total: events.filter((time) => time >= now - 30 * 24 * 60 * 60 * 1000).length,
  }
  return { used, limits, periodStartedAt: new Date(periodStart || now).toISOString() }
}

async function consumeUsage(userId, requestedUnits = 1) {
  const units = Math.max(1, Math.min(5, Math.round(Number(requestedUnits) || 1)))
  return updateStore((data) => {
    const user = data.users.find((item) => item.id === userId)
    if (!user || user.status === 'suspended') return { error: user ? '账号已被暂停。' : '没有找到该用户。', status: user ? 403 : 404 }
    const usage = usageSnapshot(user)
    const exceeded = ['fourHours', 'day', 'week', 'month'].find((key) => usage.used[key] + units > usage.limits[key])
    if (exceeded) return { error: `当前${user.plan || 'free'}套餐用量已达上限，请升级套餐或等待窗口重置。`, status: 429, usage }
    const timestamp = new Date().toISOString()
    user.usageEvents = [...(user.usageEvents || []), ...Array.from({ length: units }, () => timestamp)]
    return { units, usage: usageSnapshot(user) }
  })
}

async function requireAdmin(req, res, next) {
  const data = await readStore()
  const user = data.users.find((item) => item.id === req.user.sub)
  if (!user || (user.role !== 'admin' && !adminEmails.includes(user.email))) return res.status(403).json({ message: '需要管理员权限。' })
  req.admin = user
  next()
}

app.use(cors({
  origin(origin, callback) {
    const allowed = !origin
      || configuredOrigins.includes(origin)
      || (process.env.NODE_ENV !== 'production' && isLocalOrigin(origin))
    callback(allowed ? null : new Error(`CORS blocked origin: ${origin}`), allowed)
  },
}))
app.use(express.json({ limit: '12mb' }))

app.get('/api/health', async (_req, res) => {
  const providers = await getAiProviders()
  res.json({ ok: true, aiConfigured: providers.some((provider) => provider.configured) })
})

app.get('/api/ai/providers', requireAuth, async (_req, res) => {
  const providers = await getAiProviders()
  res.json(providers.map(publicProvider))
})

app.post('/api/auth/register', async (req, res) => {
  const { name, email, password } = req.body
  if (!name?.trim() || !email?.trim() || !password || password.length < 6) return res.status(400).json({ message: '请填写姓名、邮箱，并使用至少6位密码。' })
  const normalizedEmail = email.trim().toLowerCase()
  const result = await updateStore(async (data) => {
    if (data.users.some((user) => user.email === normalizedEmail)) return null
    const createdAt = new Date().toISOString()
    const user = { id: crypto.randomUUID(), name: name.trim(), email: normalizedEmail, passwordHash: await bcrypt.hash(password, 10), role: adminEmails.includes(normalizedEmail) ? 'admin' : 'user', status: 'active', plan: 'free', billingCycle: 'monthly', usagePeriodStartedAt: createdAt, usageEvents: [], createdAt }
    data.users.push(user)
    return user
  })
  if (!result) return res.status(409).json({ message: '该邮箱已经注册。' })
  res.status(201).json({ token: signToken(result), user: publicUser(result) })
})

app.get('/api/subscription', requireAuth, async (req, res) => {
  const data = await readStore()
  const user = data.users.find((item) => item.id === req.user.sub)
  if (!user) return res.status(404).json({ message: '没有找到该用户。' })
  res.json({ user: publicUser(user), plan: user.plan || 'free', billingCycle: user.billingCycle || 'monthly', expiresAt: user.subscriptionExpiresAt || null, usage: usageSnapshot(user) })
})

// Compatibility for frontend builds that used the earlier membership path.
app.get('/api/membership', requireAuth, async (req, res) => {
  const data = await readStore()
  const user = data.users.find((item) => item.id === req.user.sub)
  if (!user) return res.status(404).json({ message: '没有找到该用户。' })
  res.json({ user: publicUser(user), plan: user.plan || 'free', billingCycle: user.billingCycle || 'monthly', expiresAt: user.subscriptionExpiresAt || null, usage: usageSnapshot(user) })
})

app.post('/api/subscription', requireAuth, async (req, res) => {
  const plans = ['free', 'pro', 'team']
  const billingCycles = ['monthly', 'yearly']
  if (!plans.includes(req.body.plan) || !billingCycles.includes(req.body.billingCycle)) return res.status(400).json({ message: '套餐参数无效。' })
  const subscription = await updateStore((data) => {
    const user = data.users.find((item) => item.id === req.user.sub)
    if (!user) return null
    user.plan = req.body.plan
    user.billingCycle = req.body.billingCycle
    const now = new Date()
    user.subscriptionUpdatedAt = now.toISOString()
    user.usagePeriodStartedAt = now.toISOString()
    user.usageEvents = []
    user.subscriptionExpiresAt = user.plan === 'free' ? null : new Date(now.getTime() + (user.billingCycle === 'yearly' ? 365 : 30) * 86400000).toISOString()
    return { plan: user.plan, billingCycle: user.billingCycle, expiresAt: user.subscriptionExpiresAt, usage: usageSnapshot(user) }
  })
  if (!subscription) return res.status(404).json({ message: '没有找到该用户。' })
  res.json(subscription)
})

app.post('/api/auth/login', async (req, res) => {
  const data = await readStore()
  const identifier = req.body.email?.trim().toLowerCase()
  const user = data.users.find((item) => item.email === identifier || item.username?.toLowerCase() === identifier)
  if (!user || !(await bcrypt.compare(req.body.password || '', user.passwordHash))) return res.status(401).json({ message: '邮箱或密码不正确。' })
  if (user.status === 'suspended') return res.status(403).json({ message: '该账号已被暂停，请联系管理员。' })
  res.json({ token: signToken(user), user: publicUser(user) })
})

app.post('/api/usage/consume', requireAuth, async (req, res) => {
  const result = await consumeUsage(req.user.sub, req.body.units)
  if (result.error) return res.status(result.status).json({ message: result.error, usage: result.usage })
  res.json(result)
})

// 外部（API/MCP 等）调用助手时往往只传项目 id：未携带材料正文则从该用户保存的项目里补齐
async function withStoredContext(userId, project, context = {}) {
  if (hasMaterialContent(context)) return { project, context }
  const data = await readStore()
  return mergeStoredProject(data.projects.find((item) => item.id === project.id && item.userId === userId), project, context)
}

app.post('/api/assistant/chat', requireAuth, async (req, res) => {
  const { project, question, messages, context, preferences, providerId = 'deepseek' } = req.body
  if (!project?.id || !question?.trim()) return res.status(400).json({ message: '请选择项目并输入问题。' })
  if (question.trim().length > 2000) return res.status(400).json({ message: '单次提问不能超过2000字。' })
  const provider = await getAiProvider(providerId)
  if (!provider.configured) return res.status(503).json({ message: `暂未开放${provider.label}，请联系管理员完成模型配置。` })
  const effortUnits = { 快速响应: 1, 标准推理: 2, 深度分析: 3 }
  const consumed = await consumeUsage(req.user.sub, effortUnits[preferences?.effort] || 2)
  if (consumed.error) return res.status(consumed.status).json({ message: consumed.error, usage: consumed.usage })
  try {
    const answer = await chatWithProject({ ...(await withStoredContext(req.user.sub, project, context)), question: question.trim(), messages, preferences, provider })
    res.json({ ...answer, usage: consumed.usage })
  } catch (error) {
    console.error(error)
    res.status(502).json({ message: 'AI项目助手暂时无法回答，请稍后重试。' })
  }
})

app.post('/api/reviews/analyze', requireAuth, async (req, res) => {
  const { project, providerId = 'deepseek' } = req.body
  if (!project?.name?.trim()) return res.status(400).json({ message: '项目名称不能为空。' })
  const provider = await getAiProvider(providerId)
  if (!provider.configured) return res.status(503).json({ message: `暂未开放${provider.label}，请联系管理员完成模型配置。` })
  try {
    const review = await createReview({
      name: project.name.trim(),
      category: project.category || 'AI项目',
      description: project.description || '',
      material: project.material || '',
      materialFiles: Array.isArray(project.materialFiles) ? project.materialFiles : [],
      unreadableFiles: Array.isArray(project.unreadableFiles) ? project.unreadableFiles : [],
    }, provider)
    res.json(review)
  } catch (error) {
    console.error(error)
    res.status(502).json({ message: `AI评审失败：${error.message}` })
  }
})

/** 打开 SSE 通道，返回 send(event) 与 close() */
function openEventStream(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
  res.flushHeaders?.()
  let closed = false
  res.on('close', () => { closed = true })
  const heartbeat = setInterval(() => !closed && res.write(': ping\n\n'), 15000)
  return {
    get closed() { return closed },
    send(event) { if (!closed) res.write(`data: ${JSON.stringify(event)}\n\n`) },
    close() { clearInterval(heartbeat); if (!closed) res.end() },
  }
}

function sanitizeImages(images) {
  return (Array.isArray(images) ? images : [])
    .filter((image) => /^data:image\/(png|jpe?g|webp);base64,/.test(image?.dataUrl || '') && image.dataUrl.length < 4_000_000)
    .slice(0, 4)
    .map((image) => ({ name: String(image.name || '截图').slice(0, 80), dataUrl: image.dataUrl }))
}

// 流式 Agent 评审：通过 SSE 实时推送阶段、计划、工具调用、思考过程与最终结果
// 接口协议：MCP 接入状态与开放 API 目录
app.get('/api/integrations', requireAuth, async (req, res) => {
  const mcp = await readIntegration(`mcp:${req.user.sub}`).catch(() => null)
  const data = await readStore()
  const user = data.users.find((item) => item.id === req.user.sub)
  const origin = `${req.protocol}://${req.get('host')}`
  res.json({
    mcp: { connected: Boolean(mcp?.connectedAt), ...(mcp || {}), endpoint: `${origin}/mcp`, key: user?.mcpKey ? { preview: user.mcpKey.preview, createdAt: user.mcpKey.createdAt } : null },
    api: { baseUrl: `${origin}/api`, auth: 'Bearer JWT' },
  })
})

// 个人 MCP 访问密钥：生成（明文只返回这一次）与撤销
app.post('/api/integrations/mcp-key', requireAuth, async (req, res) => {
  res.json(await rotateUserKey(req.user.sub))
})
app.delete('/api/integrations/mcp-key', requireAuth, async (req, res) => {
  await revokeUserKey(req.user.sub)
  res.json({ ok: true })
})

mountRemoteMcp(app, { consumeUsage: (userId) => consumeUsage(userId) })

app.post('/api/reviews/agent', requireAuth, async (req, res) => {
  const { project, providerId = 'deepseek', units = 1 } = req.body
  if (!project?.name?.trim()) return res.status(400).json({ message: '项目名称不能为空。' })
  const provider = await getAiProvider(providerId)
  if (!provider.configured) return res.status(503).json({ message: `暂未开放${provider.label}，请联系管理员完成模型配置。` })
  const consumed = await consumeUsage(req.user.sub, units)
  if (consumed.error) return res.status(consumed.status).json({ message: consumed.error, usage: consumed.usage })
  const stream = openEventStream(res)
  try {
    await createReview({
      name: project.name.trim(),
      category: project.category || 'AI项目',
      description: String(project.description || ''),
      material: String(project.material || ''),
      materialFiles: (Array.isArray(project.materialFiles) ? project.materialFiles : []).slice(0, 40).map((file) => ({ name: String(file?.name || '未命名文件'), content: String(file?.content || '').slice(0, 60000) })),
    }, provider, (event) => stream.send(event), { images: sanitizeImages(project.images) })
  } catch (error) {
    console.error(error)
    stream.send({ type: 'error', message: `AI评审失败：${error.message}` })
  } finally {
    stream.send({ type: 'done' })
    stream.close()
  }
})

// 流式项目助手：RAG 检索相关片段后逐字输出
app.post('/api/assistant/stream', requireAuth, async (req, res) => {
  const { project, question, messages, context, preferences, providerId = 'deepseek' } = req.body
  if (!project?.id || !question?.trim()) return res.status(400).json({ message: '请选择项目并输入问题。' })
  if (question.trim().length > 2000) return res.status(400).json({ message: '单次提问不能超过2000字。' })
  const provider = await getAiProvider(providerId)
  if (!provider.configured) return res.status(503).json({ message: `暂未开放${provider.label}，请联系管理员完成模型配置。` })
  const effortUnits = { 快速响应: 1, 标准推理: 2, 深度分析: 3 }
  const consumed = await consumeUsage(req.user.sub, effortUnits[preferences?.effort] || 2)
  if (consumed.error) return res.status(consumed.status).json({ message: consumed.error, usage: consumed.usage })
  const stream = openEventStream(res)
  try {
    const answer = await chatWithProject({ ...(await withStoredContext(req.user.sub, project, context)), question: question.trim(), messages, preferences, provider, onEvent: (event) => stream.send(event) })
    stream.send({ type: 'final', answer: { ...answer, usage: consumed.usage } })
  } catch (error) {
    console.error(error)
    stream.send({ type: 'error', message: 'AI项目助手暂时无法回答，请稍后重试。' })
  } finally {
    stream.send({ type: 'done' })
    stream.close()
  }
})

app.post('/api/projects/:id/defense/analyze', requireAuth, async (req, res) => {
  const data = await readStore()
  const project = data.projects.find((item) => item.id === req.params.id && item.userId === req.user.sub)
  if (!project) return res.status(404).json({ message: '没有找到该项目。' })
  const question = String(req.body.question || '').trim()
  const answer = String(req.body.answer || '').trim()
  if (!question || !answer) return res.status(400).json({ message: '问题和回答不能为空。' })
  const provider = await getAiProvider(req.body.providerId || 'deepseek')
  if (!provider.configured) return res.status(503).json({ message: `暂未开放${provider.label}，请联系管理员完成模型配置。` })
  const consumed = await consumeUsage(req.user.sub, 2)
  if (consumed.error) return res.status(consumed.status).json({ message: consumed.error, usage: consumed.usage })
  try {
    const analysis = await analyzeDefenseAnswer({
      project: {
        name: project.name,
        category: project.category,
        description: project.description,
        material: project.material,
        workflowReport: req.body.workflowReport || null,
      },
      question,
      answer,
      provider,
    })
    res.json({ ...analysis, usage: consumed.usage })
  } catch (error) {
    console.error(error)
    res.status(502).json({ message: `AI答辩分析失败：${error.message}` })
  }
})

app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req, res) => {
  const data = await readStore()
  const users = data.users.map((user) => ({ ...publicUser(user), status: user.status || 'active', plan: user.plan || 'free', billingCycle: user.billingCycle || 'monthly', expiresAt: user.subscriptionExpiresAt || null, usage: usageSnapshot(user), createdAt: user.createdAt }))
  res.json({
    stats: { users: users.length, paid: users.filter((user) => user.plan !== 'free').length, suspended: users.filter((user) => user.status === 'suspended').length, projects: data.projects.length },
    users,
  })
})

app.get('/api/admin/ai-providers', requireAuth, requireAdmin, async (_req, res) => {
  const providers = await getAiProviders()
  res.json(providers.map(publicProvider))
})

app.put('/api/admin/ai-providers/:id', requireAuth, requireAdmin, async (req, res) => {
  const provider = await saveAiProvider(req.params.id, req.body)
  if (!provider) return res.status(404).json({ message: '没有找到该模型供应商。' })
  res.json(publicProvider(provider))
})

app.post('/api/admin/ai-providers/:id/models', requireAuth, requireAdmin, async (req, res) => {
  try {
    const current = await getAiProvider(req.params.id)
    const provider = { ...current, baseUrl: String(req.body.baseUrl || current.baseUrl).replace(/\/$/, ''), apiKey: req.body.apiKey || current.apiKey }
    res.json({ models: await fetchProviderModels(provider) })
  } catch (error) { res.status(400).json({ message: error.message }) }
})

app.post('/api/admin/ai-providers/:id/test', requireAuth, requireAdmin, async (req, res) => {
  try {
    const current = await getAiProvider(req.params.id)
    const provider = { ...current, baseUrl: String(req.body.baseUrl || current.baseUrl).replace(/\/$/, ''), apiKey: req.body.apiKey || current.apiKey, model: req.body.model || current.model }
    res.json({ success: true, message: await testProvider(provider) })
  } catch (error) { res.status(400).json({ message: error.message }) }
})

app.post('/api/admin/users', requireAuth, requireAdmin, async (req, res) => {
  const { name, email, password, role = 'user', plan = 'free' } = req.body
  if (!name?.trim() || !email?.trim() || typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ message: '请填写姓名、邮箱，并使用至少6位密码。' })
  }
  if (!['user', 'admin'].includes(role) || !['free', 'pro', 'team'].includes(plan)) {
    return res.status(400).json({ message: '用户角色或会员套餐无效。' })
  }
  const normalizedEmail = email.trim().toLowerCase()
  const created = await updateStore(async (data) => {
    if (data.users.some((user) => user.email === normalizedEmail)) return null
    const createdAt = new Date().toISOString()
    const user = {
      id: crypto.randomUUID(),
      name: name.trim(),
      email: normalizedEmail,
      passwordHash: await bcrypt.hash(password, 10),
      role,
      status: 'active',
      plan,
      billingCycle: 'monthly',
      subscriptionExpiresAt: plan === 'free' ? null : new Date(Date.now() + 30 * 86400000).toISOString(),
      usagePeriodStartedAt: createdAt,
      usageEvents: [],
      createdAt,
    }
    data.users.push(user)
    return { ...publicUser(user), status: user.status, plan: user.plan, billingCycle: user.billingCycle, expiresAt: user.subscriptionExpiresAt, usage: usageSnapshot(user), createdAt: user.createdAt }
  })
  if (!created) return res.status(409).json({ message: '该邮箱已经注册。' })
  res.status(201).json(created)
})

app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
  const allowedPlans = ['free', 'pro', 'team']
  const allowedCycles = ['monthly', 'yearly']
  if (req.body.password !== undefined && (typeof req.body.password !== 'string' || req.body.password.length < 6)) {
    return res.status(400).json({ message: '新密码不能少于6位。' })
  }
  const updated = await updateStore(async (data) => {
    const user = data.users.find((item) => item.id === req.params.id)
    if (!user) return null
    if (typeof req.body.name === 'string' && req.body.name.trim()) user.name = req.body.name.trim()
    if (['active', 'suspended'].includes(req.body.status)) user.status = req.body.status
    if (['user', 'admin'].includes(req.body.role)) user.role = req.body.role
    if (allowedPlans.includes(req.body.plan)) user.plan = req.body.plan
    if (allowedCycles.includes(req.body.billingCycle)) user.billingCycle = req.body.billingCycle
    if (req.body.password !== undefined) user.passwordHash = await bcrypt.hash(req.body.password, 10)
    if (req.body.resetUsage) { user.usageEvents = []; user.usagePeriodStartedAt = new Date().toISOString() }
    if (req.body.plan || req.body.billingCycle) {
      const now = new Date()
      user.subscriptionUpdatedAt = now.toISOString()
      user.subscriptionExpiresAt = user.plan === 'free' ? null : new Date(now.getTime() + (user.billingCycle === 'yearly' ? 365 : 30) * 86400000).toISOString()
    }
    return { ...publicUser(user), status: user.status || 'active', plan: user.plan || 'free', billingCycle: user.billingCycle || 'monthly', expiresAt: user.subscriptionExpiresAt || null, usage: usageSnapshot(user), createdAt: user.createdAt }
  })
  if (!updated) return res.status(404).json({ message: '没有找到该用户。' })
  res.json(updated)
})

app.delete('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
  if (req.params.id === req.user.sub) return res.status(400).json({ message: '不能删除当前登录的管理员账号。' })
  const deleted = await updateStore((data) => {
    const index = data.users.findIndex((item) => item.id === req.params.id)
    if (index < 0) return false
    data.users.splice(index, 1)
    data.projects = data.projects.filter((project) => project.userId !== req.params.id)
    return true
  })
  if (!deleted) return res.status(404).json({ message: '没有找到该用户。' })
  res.json({ success: true })
})

app.get('/api/projects', requireAuth, async (req, res) => {
  const data = await readStore()
  res.json(data.projects.filter((project) => project.userId === req.user.sub).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
})

app.post('/api/projects', requireAuth, async (req, res) => {
  const { name, category, description, material, status, clientId, workspaceState } = req.body
  if (!name?.trim() || !description?.trim()) return res.status(400).json({ message: '项目名称和简介不能为空。' })
  const project = await updateStore((data) => {
    const now = new Date().toISOString()
    const reusableClientId = typeof clientId === 'string' && /^project-[a-zA-Z0-9-]{6,80}$/.test(clientId) && !data.projects.some((entry) => entry.id === clientId)
    const item = { id: reusableClientId ? clientId : crypto.randomUUID(), userId: req.user.sub, name: name.trim(), category: category || 'AI Web应用', description: description.trim(), material: material?.trim() || '', status: status || '草稿', workspaceState: workspaceState && typeof workspaceState === 'object' ? workspaceState : {}, review: null, createdAt: now, updatedAt: now, lastOpenedAt: now }
    data.projects.push(item)
    return item
  })
  res.status(201).json(project)
})

app.put('/api/projects/:id', requireAuth, async (req, res) => {
  const { name, category, description, material, status, lastOpenedAt, workspaceState } = req.body
  const project = await updateStore((data) => {
    const item = data.projects.find((entry) => entry.id === req.params.id && entry.userId === req.user.sub)
    if (!item) return null
    if (name !== undefined) {
      if (!name?.trim()) return { validationError: '项目名称不能为空。' }
      item.name = name.trim()
    }
    if (description !== undefined) item.description = description.trim()
    if (category !== undefined) item.category = category
    if (material !== undefined) item.material = material?.trim() || ''
    if (status !== undefined) item.status = status
    if (lastOpenedAt !== undefined) item.lastOpenedAt = lastOpenedAt
    if (workspaceState !== undefined && workspaceState && typeof workspaceState === 'object') item.workspaceState = { ...(item.workspaceState || {}), ...workspaceState }
    item.updatedAt = new Date().toISOString()
    return item
  })
  if (!project) return res.status(404).json({ message: '没有找到该项目。' })
  if (project.validationError) return res.status(400).json({ message: project.validationError })
  res.json(project)
})

app.delete('/api/projects/:id', requireAuth, async (req, res) => {
  const deleted = await updateStore((data) => {
    const index = data.projects.findIndex((entry) => entry.id === req.params.id && entry.userId === req.user.sub)
    if (index < 0) return false
    data.projects.splice(index, 1)
    return true
  })
  if (!deleted) return res.status(404).json({ message: '没有找到该项目。' })
  res.json({ success: true })
})

app.post('/api/projects/:id/review', requireAuth, async (req, res) => {
  const data = await readStore()
  const project = data.projects.find((item) => item.id === req.params.id && item.userId === req.user.sub)
  if (!project) return res.status(404).json({ message: '没有找到该项目。' })
  const provider = await getAiProvider(req.body.providerId || 'deepseek')
  if (!provider.configured) return res.status(503).json({ message: `暂未开放${provider.label}，请联系管理员完成模型配置。` })
  const consumed = await consumeUsage(req.user.sub)
  if (consumed.error) return res.status(consumed.status).json({ message: consumed.error, usage: consumed.usage })
  // stream=true 时以 SSE 推送 Agent 执行过程，最后推送保存后的项目
  const stream = req.body.stream ? openEventStream(res) : null
  let review
  try {
    review = await createReview(project, provider, stream ? (event) => stream.send(event) : undefined)
  } catch (error) {
    console.error(error)
    if (stream) {
      stream.send({ type: 'error', message: `AI评审失败：${error.message}` })
      stream.send({ type: 'done' })
      return stream.close()
    }
    return res.status(502).json({ message: `AI评审失败：${error.message}` })
  }
  const updated = await updateStore((store) => {
    const target = store.projects.find((item) => item.id === project.id)
    const now = new Date().toISOString()
    target.reviewVersions = Array.isArray(target.reviewVersions) ? target.reviewVersions : []
    if (!target.reviewVersions.length && target.review) {
      target.reviewVersions.push({ ...target.review, id: crypto.randomUUID(), label: 'v1.0', createdAt: target.review.createdAt || target.updatedAt || now })
    }
    const label = `v1.${target.reviewVersions.length}`
    const version = { ...review, id: crypto.randomUUID(), label, createdAt: now }
    target.reviewVersions.push(version)
    target.review = version
    target.updatedAt = now
    return target
  })
  if (stream) {
    stream.send({ type: 'project', project: updated })
    stream.send({ type: 'done' })
    return stream.close()
  }
  res.json(updated)
})

app.use((error, _req, res, _next) => {
  console.error(error)
  res.status(500).json({ message: '服务暂时不可用，请稍后重试。' })
})

await ensureDefaultAdmin()
await ensureJudgeAccount()
app.listen(port, () => console.log(`ProjectLens API running at http://localhost:${port}`))
