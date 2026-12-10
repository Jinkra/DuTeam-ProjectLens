<script setup lang="ts">
/**
 * 接口协议：MCP 开放集成（接入状态 + 客户端配置 + 工具说明）与 API 开放接口（鉴权 + 接口目录 + 在线调试）。
 */
import { computed, onMounted, ref } from 'vue'
import { Check, ChevronDown, Copy, Eye, EyeOff, KeyRound, LoaderCircle, Play, Plug, RefreshCw, ShieldCheck, Terminal, TriangleAlert } from 'lucide-vue-next'
import { api, API_BASE } from '../api'
import { toast } from '../lib/toast'

const props = defineProps<{ view: 'mcp' | 'api'; user: Record<string, any> | null }>()
defineEmits<{ navigate: [target: unknown] }>()

interface McpState { connected: boolean; client?: string; connectedAt?: string; lastSeen?: string; lastTool?: string; calls?: number; sessions?: number; transport?: string; endpoint?: string; key?: { preview: string; createdAt: string } | null }
const mcp = ref<McpState>({ connected: false })
const loading = ref(false)

async function load() {
  loading.value = true
  try { mcp.value = (await api('/integrations') as { mcp: McpState }).mcp } catch (error) { toast.error('读取接入状态失败', (error as Error).message) } finally { loading.value = false }
}
onMounted(load)

const timeText = (value?: string) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
async function copy(text: string, label = '') {
  try { await navigator.clipboard.writeText(text); toast.success(`已复制${label}`) } catch { toast.error('复制失败', '浏览器不允许访问剪贴板') }
}

/* ---------- MCP（面向用户：远程 Streamable HTTP） ---------- */
const endpoint = computed(() => mcp.value.endpoint || `${location.origin.replace(':5173', ':4100')}/mcp`)
const newKey = ref('')
const keyBusy = ref(false)
const keyForConfig = computed(() => newKey.value || '<你的 MCP 访问密钥>')
async function createKey() {
  if (mcp.value.key && !window.confirm('重新生成后，旧密钥会立即失效，已配置的客户端需要更新。确定继续吗？')) return
  keyBusy.value = true
  try {
    const result = await api('/integrations/mcp-key', { method: 'POST' }) as { key: string; preview: string }
    newKey.value = result.key
    mcp.value = { ...mcp.value, key: { preview: result.preview, createdAt: new Date().toISOString() } }
    toast.success('MCP 访问密钥已生成', '密钥只显示这一次，请立即复制保存')
  } catch (error) { toast.error('生成失败', (error as Error).message) } finally { keyBusy.value = false }
}
async function revokeKey() {
  if (!window.confirm('撤销后，使用该密钥的客户端将无法再访问。确定撤销吗？')) return
  try { await api('/integrations/mcp-key', { method: 'DELETE' }); newKey.value = ''; mcp.value = { ...mcp.value, key: null }; toast.success('密钥已撤销') } catch (error) { toast.error('撤销失败', (error as Error).message) }
}
const clients = computed(() => [
  { id: 'claude-code', name: 'Claude Code', file: '在终端执行', code: `claude mcp add --transport http projectlens ${endpoint.value} \\\n  --header "Authorization: Bearer ${keyForConfig.value}"` },
  { id: 'cursor', name: 'Cursor', file: '写入 ~/.cursor/mcp.json', code: `{\n  "mcpServers": {\n    "projectlens": {\n      "url": "${endpoint.value}",\n      "headers": { "Authorization": "Bearer ${keyForConfig.value}" }\n    }\n  }\n}` },
  { id: 'vscode', name: 'VS Code', file: '写入 .vscode/mcp.json', code: `{\n  "servers": {\n    "projectlens": {\n      "type": "http",\n      "url": "${endpoint.value}",\n      "headers": { "Authorization": "Bearer ${keyForConfig.value}" }\n    }\n  }\n}` },
  { id: 'claude-desktop', name: 'Claude Desktop', file: '设置 → 开发者 → 编辑配置（需本机已安装 Node.js）', code: `{\n  "mcpServers": {\n    "projectlens": {\n      "command": "npx",\n      "args": ["-y", "mcp-remote", "${endpoint.value}", "--header", "Authorization:\${AUTH}"],\n      "env": { "AUTH": "Bearer ${keyForConfig.value}" }\n    }\n  }\n}` },
])
const activeClient = ref('claude-code')
const client = computed(() => clients.value.find((item) => item.id === activeClient.value) || clients.value[0])
const mcpTools = [
  { name: 'list_projects', desc: '列出你账号下的项目和最近一次评审分数。', params: '无' },
  { name: 'review_project', desc: '按竞赛六维标准评审项目，返回总分、维度评分和经过核验的证据。计入账户用量。', params: 'project_id?: string · text?: string · name?: string' },
  { name: 'search_project', desc: '在项目材料中做混合检索，返回最相关的原文片段。', params: 'query: string · project_id?: string · text?: string' },
  { name: 'inspect_github_repo', desc: '读取公开 GitHub 仓库的提交数、语言、测试与 CI 等工程信号。', params: 'url: string' },
  { name: 'check_demo_site', desc: '检测在线演示地址是否可访问以及响应耗时。', params: 'url: string' },
]
const prompts = ['列出我在 ProjectLens 里的项目', '用 ProjectLens 评审我的「项目名」，告诉我最该先改哪三处', '在 ProjectLens 里检索我的项目材料中关于 RAG 的描述']
/* ---------- API ---------- */
const token = computed(() => localStorage.getItem('projectlens_token') || '')
const showToken = ref(false)
const maskedToken = computed(() => token.value ? (showToken.value ? token.value : `${token.value.slice(0, 12)}••••••••••••${token.value.slice(-6)}`) : '未登录')
const baseUrl = computed(() => (API_BASE.startsWith('http') ? API_BASE : `${location.origin}${API_BASE}`).replace(/\/$/, ''))

interface Endpoint { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: string; desc: string; body?: string; sse?: boolean; tryable?: boolean }
const groups: Array<{ name: string; items: Endpoint[] }> = [
  { name: '项目', items: [
    { method: 'GET', path: '/projects', desc: '列出当前账号的全部项目及最新评审', tryable: true },
    { method: 'POST', path: '/projects', desc: '创建项目', body: '{ "name": "我的项目", "category": "AI应用", "description": "…", "material": "项目材料正文" }' },
    { method: 'PUT', path: '/projects/:id', desc: '更新项目信息与材料', body: '{ "description": "…", "material": "…" }' },
    { method: 'DELETE', path: '/projects/:id', desc: '删除项目' },
  ] },
  { name: '评审 Agent', items: [
    { method: 'POST', path: '/projects/:id/review', desc: '对已保存项目运行评审 Agent 并生成新版本；传 stream=true 时以 SSE 推送执行过程', body: '{ "providerId": "deepseek", "stream": true }', sse: true },
    { method: 'POST', path: '/reviews/agent', desc: '直接提交材料运行评审 Agent（不落库），SSE 推送 stage / tool_call / guard / review 事件', body: '{ "providerId": "deepseek", "project": { "name": "…", "material": "…", "images": [] } }', sse: true },
  ] },
  { name: '项目助手', items: [
    { method: 'POST', path: '/assistant/stream', desc: 'RAG 检索 + 流式回答，返回 [C#] 引用；不传 context 时自动读取该项目已保存的材料与最近评审', body: '{ "project": { "id": "…" }, "question": "项目的创新点是什么？", "context": { "materials": [{ "name": "README.md", "content": "（可选，覆盖已保存材料）" }] } }', sse: true },
    { method: 'POST', path: '/projects/:id/defense/analyze', desc: '答辩教练：分析回答的结构、证据与可信度', body: '{ "question": "…", "answer": "…" }' },
  ] },
  { name: '账户', items: [
    { method: 'GET', path: '/subscription', desc: '当前套餐与三个滚动窗口的用量', tryable: true },
    { method: 'GET', path: '/ai/providers', desc: '可用的模型服务商', tryable: true },
    { method: 'GET', path: '/integrations', desc: 'MCP 接入状态', tryable: true },
  ] },
]
const openKey = ref('GET /projects')
const results = ref<Record<string, { status: number; ms: number; body: string } | 'loading'>>({})
const keyOf = (e: Endpoint) => `${e.method} ${e.path}`
function curl(e: Endpoint) {
  const lines = [`curl -X ${e.method} '${baseUrl.value}${e.path}'`, `  -H 'Authorization: Bearer <你的令牌>'`]
  if (e.body) lines.push(`  -H 'Content-Type: application/json'`, `  -d '${e.body}'`)
  if (e.sse) lines.push('  -N   # 保持连接以接收 SSE 事件')
  return lines.join(' \\\n')
}
async function tryIt(e: Endpoint) {
  const key = keyOf(e)
  results.value[key] = 'loading'
  const started = performance.now()
  try {
    const response = await fetch(`${baseUrl.value}${e.path}`, { headers: { Authorization: `Bearer ${token.value}` } })
    const text = await response.text()
    let body = text
    try { body = JSON.stringify(JSON.parse(text), null, 2) } catch { /* 非 JSON 原样展示 */ }
    results.value[key] = { status: response.status, ms: Math.round(performance.now() - started), body: body.length > 4000 ? `${body.slice(0, 4000)}\n…（已截断）` : body }
  } catch (error) {
    results.value[key] = { status: 0, ms: 0, body: (error as Error).message }
  }
}
const sseEvents = ['stage', 'plan', 'tool_call', 'tool_result', 'thought', 'draft', 'guard', 'review', 'project', 'error', 'done']
</script>

<template>
  <main class="intg">
    <!-- ================= MCP ================= -->
    <template v-if="view === 'mcp'">
      <section class="intg-status" :class="{ on: mcp.connected }">
        <span class="intg-status-icon"><Plug :size="22" /></span>
        <div>
          <p class="kicker">MODEL CONTEXT PROTOCOL</p>
          <h2>MCP 开放集成 <em :class="mcp.connected ? 'on' : 'off'"><i></i>{{ mcp.connected ? '已接入' : '未接入' }}</em></h2>
          <p v-if="mcp.connected">客户端 <b>{{ mcp.client }}</b> · 最近活跃 {{ timeText(mcp.lastSeen) }} · 累计 {{ mcp.sessions || 0 }} 次连接、{{ mcp.calls || 0 }} 次工具调用<template v-if="mcp.lastTool"> · 最近调用 <code>{{ mcp.lastTool }}</code></template></p>
          <p v-else>在 Claude、Cursor 等 AI 助手里接入 ProjectLens，就能直接在对话中查看项目、发起评审。无需下载源码，三步即可完成。</p>
        </div>
        <button class="button button-ghost" :disabled="loading" @click="load"><RefreshCw :size="15" :class="{ spin: loading }" />刷新状态</button>
      </section>

      <section class="intg-card intg-flow">
        <article class="intg-step">
          <header><b>1</b><div><h3>生成访问密钥</h3><p>密钥代表你的账号，只显示一次，请妥善保存。</p></div></header>
          <div v-if="newKey" class="kv kv-new">
            <div class="kv-field"><KeyRound :size="15" /><code>{{ newKey }}</code><button class="kv-copy" title="复制密钥" @click="copy(newKey, '访问密钥')"><Copy :size="14" />复制</button></div>
            <p class="kv-warn"><TriangleAlert :size="13" />关闭页面后将无法再次查看，请立即复制保存</p>
          </div>
          <div v-else-if="mcp.key" class="kv">
            <div class="kv-field"><ShieldCheck :size="15" class="kv-ok" /><code>{{ mcp.key.preview }}</code><span class="kv-tag">有效</span></div>
            <p class="kv-meta">创建于 {{ timeText(mcp.key.createdAt) }}</p>
          </div>
          <div v-else class="kv kv-empty">
            <span class="kv-icon"><KeyRound :size="18" /></span>
            <p>还没有访问密钥</p>
          </div>
          <div class="kv-actions">
            <button v-if="!mcp.key" class="button button-primary" :disabled="keyBusy" @click="createKey"><LoaderCircle v-if="keyBusy" class="spin" :size="14" /><KeyRound v-else :size="14" />生成密钥</button>
            <template v-else>
              <button class="kv-link" :disabled="keyBusy" @click="createKey"><LoaderCircle v-if="keyBusy" class="spin" :size="13" /><RefreshCw v-else :size="13" />重新生成</button>
              <span class="kv-sep"></span>
              <button class="kv-link danger" @click="revokeKey">撤销密钥</button>
            </template>
          </div>
        </article>
        <article class="intg-step wide">
          <header><b>2</b><div><h3>添加到你的 AI 客户端</h3><p>选择你使用的客户端，复制下面的配置{{ newKey ? '（已自动填入密钥）' : '，并把尖括号部分替换为第 1 步的密钥' }}。</p></div></header>
          <div class="intg-tabs"><button v-for="item in clients" :key="item.id" :class="{ active: activeClient === item.id }" @click="activeClient = item.id">{{ item.name }}</button></div>
          <small class="intg-file">{{ client.file }}</small>
          <pre class="intg-code"><code>{{ client.code }}</code></pre>
          <button class="button button-ghost" @click="copy(client.code, `${client.name} 配置`)"><Copy :size="14" />复制配置</button>
        </article>
        <article class="intg-step">
          <header><b>3</b><div><h3>在对话中使用</h3><p>重启客户端后，看到 projectlens 工具即接入成功，本页状态会变为“已接入”。可以这样说：</p></div></header>
          <ul class="intg-prompts"><li v-for="text in prompts" :key="text"><span>“{{ text }}”</span><button class="icon-button" title="复制" @click="copy(text, '示例')"><Copy :size="13" /></button></li></ul>
        </article>
      </section>

      <section class="intg-card">
        <h3>可用工具 <small>{{ mcpTools.length }} 个 · 只能访问你自己账号下的项目</small></h3>
        <div class="intg-tools">
          <div v-for="tool in mcpTools" :key="tool.name" :class="{ last: mcp.lastTool === tool.name }">
            <code>{{ tool.name }}</code><p>{{ tool.desc }}</p><small>参数：{{ tool.params }}</small>
          </div>
        </div>
        <div class="intg-note"><Terminal :size="15" />服务地址 <code>{{ endpoint }}</code> · Streamable HTTP · JSON-RPC 2.0 · 协议版本 2025-06-18</div>
      </section>
    </template>

    <!-- ================= API ================= -->
    <template v-else>
      <section class="intg-status on api">
        <span class="intg-status-icon"><KeyRound :size="22" /></span>
        <div>
          <p class="kicker">REST · SSE</p>
          <h2>API 开放接口</h2>
          <p>Base URL <code>{{ baseUrl }}</code> · 鉴权方式 <code>Authorization: Bearer &lt;令牌&gt;</code> · 调用计入账户用量</p>
        </div>
      </section>

      <section class="intg-card intg-token">
        <div><h3>访问令牌</h3><p>当前登录会话的 JWT，有效期内可用于调用下列接口。请勿泄露给他人或提交到代码仓库。</p></div>
        <div class="intg-token-row"><code>{{ maskedToken }}</code><button class="icon-button" :title="showToken ? '隐藏' : '显示'" @click="showToken = !showToken"><EyeOff v-if="showToken" :size="16" /><Eye v-else :size="16" /></button><button class="button button-ghost" :disabled="!token" @click="copy(token, '访问令牌')"><Copy :size="14" />复制</button></div>
      </section>

      <section v-for="group in groups" :key="group.name" class="intg-card intg-endpoints">
        <h3>{{ group.name }}</h3>
        <article v-for="e in group.items" :key="keyOf(e)" :class="{ open: openKey === keyOf(e) }">
          <button class="intg-ep-head" @click="openKey = openKey === keyOf(e) ? '' : keyOf(e)">
            <b :class="e.method.toLowerCase()">{{ e.method }}</b><code>{{ e.path }}</code><span>{{ e.desc }}</span><i v-if="e.sse">SSE</i><ChevronDown :size="16" />
          </button>
          <div v-if="openKey === keyOf(e)" class="intg-ep-body">
            <div v-if="e.body"><small>请求体</small><pre class="intg-code"><code>{{ e.body }}</code></pre></div>
            <div><small>cURL</small><pre class="intg-code"><code>{{ curl(e) }}</code></pre></div>
            <div class="intg-ep-actions">
              <button class="button button-ghost" @click="copy(curl(e), ' cURL')"><Copy :size="14" />复制 cURL</button>
              <button v-if="e.tryable" class="button button-primary" :disabled="results[keyOf(e)] === 'loading'" @click="tryIt(e)"><LoaderCircle v-if="results[keyOf(e)] === 'loading'" class="spin" :size="14" /><Play v-else :size="14" />在线调试</button>
            </div>
            <div v-if="results[keyOf(e)] && results[keyOf(e)] !== 'loading'" class="intg-result">
              <header><em :class="{ ok: (results[keyOf(e)] as any).status < 400 && (results[keyOf(e)] as any).status > 0 }">{{ (results[keyOf(e)] as any).status || 'ERR' }}</em><span>{{ (results[keyOf(e)] as any).ms }} ms</span></header>
              <pre class="intg-code"><code>{{ (results[keyOf(e)] as any).body }}</code></pre>
            </div>
          </div>
        </article>
      </section>

      <section class="intg-card">
        <h3>SSE 事件</h3>
        <p class="intg-muted">流式接口以 <code>text/event-stream</code> 返回，每帧为 <code>data: {JSON}</code>，<code>type</code> 字段取值如下：</p>
        <div class="intg-chips"><span v-for="name in sseEvents" :key="name"><Check :size="12" />{{ name }}</span></div>
      </section>
    </template>
  </main>
</template>

<style scoped>
.intg { display: grid; gap: 16px; padding: 28px 32px 60px; }
.intg-status { display: flex; gap: 18px; align-items: center; padding: 22px 24px; border: 1px solid var(--line); border-radius: 20px; background: #fff; box-shadow: var(--shadow-sm); }
.intg-status > div { flex: 1; min-width: 0; }
.intg-status h2 { display: flex; gap: 12px; align-items: center; margin: 6px 0; font-size: 22px; letter-spacing: -0.02em; }
.intg-status p:not(.kicker) { margin: 0; color: var(--muted); font-size: 13.5px; line-height: 1.7; }
.intg-status-icon { display: grid; flex: none; place-items: center; width: 52px; height: 52px; border: 1px solid var(--line); border-radius: 14px; color: var(--subtle); background: #fafbfd; }
.intg-status.on .intg-status-icon { border-color: var(--brand-100); color: var(--brand-600); background: var(--brand-50); }
.intg-status h2 em { display: inline-flex; gap: 6px; align-items: center; padding: 3px 10px; border-radius: 99px; font-size: 12.5px; font-style: normal; font-weight: 650; }
.intg-status h2 em i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.intg-status h2 em.on { color: #047857; background: #ecfdf5; }
.intg-status h2 em.on i { animation: intg-pulse 1.6s infinite; }
.intg-status h2 em.off { color: #64748b; background: #f1f5f9; }
@keyframes intg-pulse { 50% { opacity: 0.3; } }
code { padding: 1px 6px; border-radius: 6px; color: var(--brand-700); font-size: 12.5px; background: var(--brand-50); }
.intg-grid { display: grid; grid-template-columns: 1fr 1.3fr; gap: 16px; }
.intg-card { padding: 20px 22px; border: 1px solid var(--line); border-radius: 18px; background: #fff; box-shadow: var(--shadow-sm); }
.intg-card h3 { display: flex; gap: 8px; align-items: baseline; margin: 0 0 14px; font-size: 15px; }
.intg-card h3 small { color: var(--subtle); font-size: 12px; font-weight: 500; }
.intg-note { display: flex; gap: 8px; align-items: center; margin-top: 18px; padding: 10px 12px; border-radius: 10px; color: var(--muted); font-size: 12.5px; background: var(--canvas); }
.intg-tabs { display: inline-flex; gap: 2px; padding: 3px; border-radius: 10px; background: var(--canvas); }
.intg-tabs button { padding: 6px 12px; border: 0; border-radius: 8px; color: var(--muted); font-size: 13px; font-weight: 600; background: none; cursor: pointer; }
.intg-tabs button.active { color: var(--ink); background: #fff; box-shadow: var(--shadow-xs); }
.intg-file { display: block; margin: 12px 0 8px; color: var(--subtle); font-size: 12px; }
.intg-code { margin: 0 0 12px; padding: 14px; overflow-x: auto; border-radius: 12px; color: #e6e8f5; font-size: 12.5px; line-height: 1.6; background: #12152a; }
.intg-code code { padding: 0; color: inherit; background: none; }
.intg-tools { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
.intg-tools > div { padding: 14px; border: 1px solid var(--line); border-radius: 14px; }
.intg-tools > div.last { border-color: #a7f3d0; background: #f6fffb; }
.intg-tools p { margin: 8px 0 6px; color: var(--ink-2); font-size: 13px; line-height: 1.6; }
.intg-tools small { color: var(--subtle); font-size: 12px; }
.intg-token { display: flex; gap: 20px; align-items: center; justify-content: space-between; }
.intg-token h3 { margin-bottom: 4px; }
.intg-token p, .intg-muted { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.7; }
.intg-token-row { display: flex; gap: 8px; align-items: center; }
.intg-token-row code { max-width: 360px; overflow: hidden; padding: 8px 12px; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.intg-endpoints article { border-top: 1px solid var(--line); }
.intg-endpoints article:first-of-type { border-top: 0; }
.intg-ep-head { display: flex; gap: 12px; align-items: center; width: 100%; padding: 12px 4px; border: 0; text-align: left; background: none; cursor: pointer; }
.intg-ep-head:hover { background: #fafbff; }
.intg-ep-head b { flex: none; width: 58px; padding: 3px 0; border-radius: 6px; font: 700 11px ui-monospace, Menlo, monospace; text-align: center; }
.intg-ep-head b.get { color: #047857; background: #ecfdf5; }
.intg-ep-head b.post { color: #4338ca; background: #eef2ff; }
.intg-ep-head b.put { color: #b45309; background: #fffbeb; }
.intg-ep-head b.delete { color: #b91c1c; background: #fef2f2; }
.intg-ep-head > code { flex: none; }
.intg-ep-head span { flex: 1; overflow: hidden; color: var(--muted); font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
.intg-ep-head i { padding: 1px 7px; border-radius: 99px; color: #0e7490; font-size: 11px; font-style: normal; font-weight: 700; background: #ecfeff; }
.intg-ep-head svg { flex: none; color: var(--subtle); transition: transform 0.2s; }
.open .intg-ep-head svg { transform: rotate(180deg); }
.intg-ep-body { display: grid; gap: 4px; padding: 4px 4px 16px; }
.intg-ep-body small { display: block; margin-bottom: 6px; color: var(--subtle); font-size: 12px; }
.intg-ep-actions { display: flex; gap: 8px; }
.intg-ep-actions .button { min-height: 34px; font-size: 13px; }
.intg-result { margin-top: 10px; }
.intg-result header { display: flex; gap: 10px; align-items: center; margin-bottom: 6px; font-size: 12px; color: var(--muted); }
.intg-result em { padding: 1px 8px; border-radius: 6px; color: #b91c1c; font-style: normal; font-weight: 700; background: #fef2f2; }
.intg-result em.ok { color: #047857; background: #ecfdf5; }
.intg-result .intg-code { max-height: 320px; }
.intg-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.intg-chips span { display: inline-flex; gap: 5px; align-items: center; padding: 4px 10px; border: 1px solid var(--line); border-radius: 99px; color: var(--ink-2); font: 600 12px ui-monospace, Menlo, monospace; }
.intg-chips svg { color: #10b981; }
@media (max-width: 960px) { .intg { padding: 20px 16px 48px; } .intg-grid, .intg-tools { grid-template-columns: 1fr; } .intg-token { flex-direction: column; align-items: stretch; } .intg-ep-head span { display: none; } .intg-status { flex-wrap: wrap; } }
.intg-flow { display: grid; grid-template-columns: 1fr 1.6fr 1fr; gap: 0; padding: 0; overflow: hidden; }
.intg-step { display: grid; align-content: start; gap: 12px; padding: 20px 22px; }
.intg-step + .intg-step { border-left: 1px solid var(--line); }
.intg-step header { display: flex; gap: 12px; align-items: flex-start; }
.intg-step header b { display: grid; flex: none; place-items: center; width: 28px; height: 28px; border: 1px solid var(--brand-100); border-radius: 9px; color: var(--brand-600); font-size: 13px; background: var(--brand-50); }
.intg-step h3 { margin: 2px 0 4px !important; }
.intg-step header p { margin: 0; color: var(--muted); font-size: 12.5px; line-height: 1.6; }
.intg-step .intg-code { margin: 0; }
.intg-step .intg-file { margin: 0; }
.intg-step .button { justify-self: start; min-height: 34px; font-size: 13px; }
.kv { display: grid; gap: 8px; }
.kv-field { display: flex; gap: 10px; align-items: center; min-height: 44px; padding: 0 6px 0 14px; border: 1px solid var(--line); border-radius: 11px; color: var(--muted); background: var(--surface-2, #f8fafc); }
.kv-field code { flex: 1; min-width: 0; overflow: hidden; padding: 0; color: var(--ink, #0f172a); font: 500 12.5px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; text-overflow: ellipsis; white-space: nowrap; background: none; }
.kv-new .kv-field { border-color: var(--brand-100); background: var(--brand-50); color: var(--brand-600); box-shadow: 0 0 0 3px color-mix(in srgb, var(--brand-50) 70%, transparent); }
.kv-copy { display: inline-flex; flex: none; gap: 5px; align-items: center; height: 32px; padding: 0 12px; border: 0; border-radius: 8px; color: #fff; font-size: 12.5px; background: var(--brand-600); cursor: pointer; }
.kv-copy:hover { filter: brightness(1.08); }
.kv-warn, .kv-meta { display: flex; gap: 6px; align-items: center; margin: 0; padding-left: 2px; color: var(--muted); font-size: 12px; }
.kv-warn { color: #b45309; }
.kv-ok { color: #16a34a; }
.kv-tag { flex: none; margin-right: 8px; padding: 2px 8px; border-radius: 999px; color: #15803d; font-size: 11.5px; background: #dcfce7; }
.kv-empty { justify-items: center; gap: 6px; padding: 18px 12px; border: 1px dashed var(--line); border-radius: 12px; text-align: center; }
.kv-empty p { margin: 0; color: var(--muted); font-size: 12.5px; }
.kv-icon { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; color: var(--brand-600); background: var(--brand-50); }
.kv-actions { display: flex; gap: 10px; align-items: center; }
.kv-link { display: inline-flex; gap: 5px; align-items: center; padding: 0; border: 0; color: var(--muted); font-size: 12.5px; background: none; cursor: pointer; }
.kv-link:hover { color: var(--brand-600); }
.kv-link.danger:hover { color: #dc2626; }
.kv-sep { width: 1px; height: 12px; background: var(--line); }
.intg-danger:hover:not(:disabled) { border-color: #fecaca !important; color: #dc2626 !important; background: #fef2f2 !important; }
.intg-prompts { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.intg-prompts li { display: flex; gap: 8px; align-items: center; justify-content: space-between; padding: 9px 12px; border-radius: 10px; color: var(--ink-2); font-size: 13px; background: var(--canvas); }
.intg-prompts .icon-button { flex: none; width: 28px; height: 28px; }
@media (max-width: 1200px) { .intg-flow { grid-template-columns: 1fr; } .intg-step + .intg-step { border-left: 0; border-top: 1px solid var(--line); } }
</style>
