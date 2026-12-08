<script setup lang="ts">
/**
 * AI 能力面板：把评审 Agent 在本项目中的真实执行数据可视化，
 * 让用户（与评委）不必重新运行也能看到 Agent / RAG / 护栏 / 多模态 / 语音 / MCP 的落地情况。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { ArrowUpRight, BrainCircuit, Check, Database, ImageIcon, Mic, Plug, ShieldCheck, Timer, Wrench } from 'lucide-vue-next'
import { api } from '../api'

interface ToolCall { tool: string; summary?: string }
interface Review {
  total?: number
  label?: string
  createdAt?: string
  evidence?: Array<{ verified?: boolean }>
  guard?: { evidenceVerified?: number; evidenceTotal?: number; hallucinationRate?: number; lowConfidenceDimensions?: string[] }
  agent?: { mode?: string; plan?: unknown[]; toolCalls?: ToolCall[]; knowledge?: { chunks?: number; sources?: string[]; vectorMode?: string }; durationMs?: number; model?: string }
}

const props = defineProps<{ project: Record<string, any> | null; user: Record<string, any> | null }>()
const emit = defineEmits<{ navigate: [target: unknown] }>()

const review = ref<Review | null>(null)
const loading = ref(false)
const mcpState = ref<{ connected: boolean; client?: string; calls?: number } | null>(null)

async function load() {
  review.value = null
  if (!props.project) return
  loading.value = true
  try {
    const list = await api('/projects') as Array<Record<string, any>>
    const match = list.find((item) => item.id === props.project?.id) || list.find((item) => item.name === props.project?.name)
    review.value = match?.review || null
  } catch { /* 未登录或离线：面板以“未运行”状态展示 */ } finally { loading.value = false }
  try { mcpState.value = (await api('/integrations') as { mcp: { connected: boolean; client?: string; calls?: number } }).mcp } catch { mcpState.value = null }
}
onMounted(load)
watch(() => props.project?.id, load)

const calls = computed(() => review.value?.agent?.toolCalls || [])
const countOf = (name: string) => calls.value.filter((call) => call.tool === name).length
const guard = computed(() => review.value?.guard || {})
const verifiedRate = computed(() => {
  const total = guard.value.evidenceTotal || 0
  return total ? Math.round(((guard.value.evidenceVerified || 0) / total) * 100) : 0
})
const assistantUsed = computed(() => {
  if (!props.project) return false
  try {
    const key = `projectlens_${props.user?.id || props.user?.email || 'anonymous'}_${props.project.id}_assistant_chat`
    const chat = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(chat) && chat.some((message: Record<string, unknown>) => message.role === 'user')
  } catch { return false }
})

const metrics = computed(() => {
  const agent = review.value?.agent
  return [
    { label: '工具调用', value: calls.value.length, unit: '次', icon: Wrench },
    { label: '知识片段', value: agent?.knowledge?.chunks ?? 0, unit: '块', icon: Database },
    { label: '引用核验', value: verifiedRate.value, unit: '%', icon: ShieldCheck },
    { label: '评审耗时', value: agent?.durationMs ? +(agent.durationMs / 1000).toFixed(1) : 0, unit: 's', icon: Timer },
  ]
})

const capabilities = computed(() => {
  const agent = review.value?.agent
  const knowledge = agent?.knowledge
  return [
    {
      key: 'agent', icon: BrainCircuit, title: 'ReAct 评审 Agent', target: { page: 'workflow' },
      used: calls.value.length > 0,
      detail: calls.value.length ? `${agent?.mode === 'fixed' ? '固定工作流' : '自主规划'} · ${calls.value.length} 次工具调用 · ${(agent?.plan || []).length} 步计划` : '运行一次工作流即可生成执行轨迹',
    },
    {
      key: 'rag', icon: Database, title: '混合检索 RAG', target: { page: 'assistant' },
      used: countOf('search_materials') > 0 || assistantUsed.value,
      detail: knowledge?.chunks ? `${knowledge.chunks} 个片段 · ${knowledge.sources?.length || 0} 份材料 · ${knowledge.vectorMode === 'remote' ? '远程向量' : '本地哈希向量'} + BM25 · 检索 ${countOf('search_materials')} 次` : '上传材料后自动切块建索引',
    },
    {
      key: 'guard', icon: ShieldCheck, title: '可信度护栏', target: { page: 'review' },
      used: (guard.value.evidenceTotal || 0) > 0,
      detail: guard.value.evidenceTotal ? `证据 ${guard.value.evidenceVerified}/${guard.value.evidenceTotal} 条核验通过 · 幻觉率 ${Math.round((guard.value.hallucinationRate || 0) * 100)}% · 总分服务端重算` : '评审后逐条回溯核验引用',
    },
    {
      key: 'vision', icon: ImageIcon, title: '多模态评审', target: { page: 'workflow' },
      used: countOf('review_screenshots') > 0,
      detail: countOf('review_screenshots') ? `视觉模型评审界面截图 ${countOf('review_screenshots')} 次` : '在工作流“读取项目材料”节点上传界面截图',
    },
    {
      key: 'voice', icon: Mic, title: '语音交互', target: { page: 'assistant' },
      used: assistantUsed.value,
      detail: '项目助手语音提问与朗读 · 答辩教练语音作答',
    },
    {
      key: 'mcp', icon: Plug, title: 'MCP 开放集成', target: 'mcp',
      used: Boolean(mcpState.value?.connected),
      detail: mcpState.value?.connected ? `${mcpState.value.client || 'MCP 客户端'} · 累计 ${mcpState.value.calls || 0} 次工具调用` : '在“接口协议 → MCP 开放集成”中查看接入方式',
    },
  ]
})

const toolBars = computed(() => {
  const map = new Map<string, number>()
  for (const call of calls.value) map.set(call.tool, (map.get(call.tool) || 0) + 1)
  const max = Math.max(1, ...map.values())
  return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count, width: (count / max) * 100 }))
})

function open(item: { key: string; target: unknown }) {
  if (item.key === 'mcp' || props.project) emit('navigate', item.target)
}
</script>

<template>
  <section class="cap">
    <header class="cap-head">
      <div>
        <p class="kicker">AI CAPABILITIES</p>
        <h2>本项目的 AI 能力</h2>
        <p>{{ review ? `数据来自最近一次评审 ${review.label || ''} · ${review.agent?.model || '模型'}` : project ? '运行一次评审后，这里会展示 Agent 的真实执行数据' : '创建项目后可查看' }}</p>
      </div>
      <button v-if="project" class="button button-ghost" @click="emit('navigate', { page: review ? 'review' : 'workflow' })">{{ review ? '查看完整评审' : '去运行评审' }}<ArrowUpRight :size="15" /></button>
    </header>

    <div class="cap-metrics">
      <div v-for="m in metrics" :key="m.label" :class="{ empty: !review }">
        <span><component :is="m.icon" :size="16" /></span>
        <strong>{{ review ? m.value : '—' }}<small v-if="review">{{ m.unit }}</small></strong>
        <em>{{ m.label }}</em>
      </div>
    </div>

    <div class="cap-body">
      <div class="cap-grid">
        <button v-for="item in capabilities" :key="item.key" class="cap-item" :class="{ used: item.used }" @click="open(item)">
          <span class="cap-icon"><component :is="item.icon" :size="18" /></span>
          <span class="cap-text"><strong>{{ item.title }}<i :class="item.used ? 'on' : 'off'">{{ item.key === 'mcp' ? (item.used ? '已接入' : '未接入') : item.used ? '已使用' : '未使用' }}</i></strong><small>{{ item.detail }}</small></span>
          <ArrowUpRight class="cap-go" :size="15" />
        </button>
      </div>

      <aside class="cap-side">
        <h3>工具调用分布</h3>
        <div v-if="toolBars.length" class="cap-bars">
          <div v-for="bar in toolBars" :key="bar.name"><code>{{ bar.name }}</code><i><b :style="{ width: bar.width + '%' }"></b></i><em>{{ bar.count }}</em></div>
        </div>
        <p v-else class="cap-empty">{{ loading ? '正在读取…' : '暂无调用记录' }}</p>
        <ul v-if="review" class="cap-guard">
          <li><Check :size="13" />提示词注入检测与材料隔离</li>
          <li><Check :size="13" />引用回溯核验 {{ guard.evidenceVerified ?? 0 }}/{{ guard.evidenceTotal ?? 0 }}</li>
          <li><Check :size="13" />总分按权重服务端重算</li>
        </ul>
      </aside>
    </div>

  </section>
</template>

<style scoped>
.cap { margin-top: 20px; padding: 22px 24px; border: 1px solid var(--line); border-radius: 20px; background: #fff; box-shadow: var(--shadow-sm); }
.cap-head { display: flex; gap: 16px; align-items: flex-start; justify-content: space-between; }
.cap-head h2 { margin: 6px 0 4px; font-size: 20px; letter-spacing: -0.02em; }
.cap-head p:not(.kicker) { margin: 0; color: var(--muted); font-size: 13px; }
.cap-metrics { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 18px 0; }
.cap-metrics div { display: grid; grid-template-columns: auto 1fr; grid-template-rows: auto auto; gap: 2px 10px; align-items: center; padding: 14px 16px; border: 1px solid var(--line); border-radius: 14px; background: #fafbfd; }
.cap-metrics span { grid-row: span 2; display: grid; place-items: center; width: 34px; height: 34px; border: 1px solid var(--brand-100); border-radius: 10px; color: var(--brand-600); background: var(--brand-50); }
.cap-metrics strong { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
.cap-metrics strong small { margin-left: 2px; color: var(--muted); font-size: 12px; font-weight: 600; }
.cap-metrics em { color: var(--muted); font-size: 12px; font-style: normal; }
.cap-metrics .empty strong { color: var(--subtle); }
.cap-body { display: grid; grid-template-columns: 1fr 300px; gap: 16px; }
.cap-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
.cap-item { display: flex; gap: 12px; align-items: flex-start; padding: 14px; border: 1px solid var(--line); border-radius: 14px; text-align: left; background: #fff; cursor: pointer; transition: border-color 0.2s, box-shadow 0.2s, transform 0.2s var(--ease); }
.cap-item:hover { border-color: var(--brand-200); box-shadow: var(--shadow-sm); transform: translateY(-1px); }
.cap-icon { display: grid; flex: none; place-items: center; width: 36px; height: 36px; border: 1px solid var(--line); border-radius: 10px; color: var(--subtle); background: #fafbfd; }
.cap-item.used .cap-icon { border-color: var(--brand-100); color: var(--brand-600); background: var(--brand-50); }
.cap-text { display: grid; flex: 1; gap: 4px; min-width: 0; }
.cap-text strong { display: flex; gap: 8px; align-items: center; color: var(--ink); font-size: 14px; }
.cap-text i { padding: 1px 7px; border-radius: 99px; font-size: 11px; font-style: normal; font-weight: 650; }
.cap-text i.on { color: #047857; background: #ecfdf5; }
.cap-text i.off { color: var(--subtle); background: var(--canvas); }
.cap-text small { color: var(--muted); font-size: 12px; line-height: 1.55; }
.cap-go { flex: none; color: var(--subtle); opacity: 0; transition: opacity 0.2s; }
.cap-item:hover .cap-go { opacity: 1; color: var(--brand-500); }
.cap-side { padding: 16px; border: 1px solid var(--line); border-radius: 14px; background: #fafbfd; }
.cap-side h3 { margin: 0 0 12px; font-size: 13.5px; }
.cap-bars { display: grid; gap: 9px; }
.cap-bars div { display: grid; grid-template-columns: 1fr 70px 18px; gap: 8px; align-items: center; }
.cap-bars code { overflow: hidden; color: var(--ink-2); font-size: 11.5px; text-overflow: ellipsis; white-space: nowrap; }
.cap-bars i { height: 6px; overflow: hidden; border-radius: 99px; background: #e9ebf3; }
.cap-bars b { display: block; height: 100%; border-radius: inherit; background: var(--brand-400); transition: width 0.6s var(--ease); }
.cap-bars em { color: var(--muted); font-size: 12px; font-style: normal; font-weight: 700; text-align: right; }
.cap-empty { margin: 0; color: var(--subtle); font-size: 13px; }
.cap-guard { display: grid; gap: 6px; margin: 14px 0 0; padding: 12px 0 0; border-top: 1px dashed var(--line-strong); list-style: none; color: var(--muted); font-size: 12px; }
.cap-guard li { display: flex; gap: 6px; align-items: center; }
.cap-guard svg { color: #10b981; }
@media (max-width: 1100px) { .cap-body { grid-template-columns: 1fr; } }
@media (max-width: 720px) { .cap-metrics { grid-template-columns: repeat(2, 1fr); } .cap-grid { grid-template-columns: 1fr; } .cap-head { flex-direction: column; } }
</style>
