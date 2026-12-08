<script setup>
/**
 * 工具中心（控制台首页）：问候 + 当前项目概览、上手清单、实时指标、工具入口与最近项目。
 * 数据来自本地项目缓存、工作流最新报告与 /subscription 用量接口。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ArrowRight, BarChart3, Bot, Check, Clock3, FileSearch, FolderKanban, MessageCircleMore, Play, Plus, ShieldCheck, Sparkles, Workflow } from 'lucide-vue-next'
import { api } from '../api'
import AiCapabilityPanel from './AiCapabilityPanel.vue'
import { getActiveWorkspace, loadAccountProjects, refreshWorkspaceProjects, setActiveWorkspace } from '../projectStorage'

const props = defineProps({ user: Object, embedded: Boolean })
const emit = defineEmits(['navigate', 'logout'])

const projects = ref([])
const usage = ref(null)
const activeProject = ref(getActiveWorkspace(props.user))

const tools = [
  { page: 'workflow', icon: Workflow, tone: 'violet', name: 'Agent 工作流', text: '上传材料，评审 Agent 自主检索、调用工具并输出可溯源报告。', tag: '核心' },
  { page: 'review', icon: FileSearch, tone: 'blue', name: '项目智能评审', text: '按六维竞赛标准评分，每条证据回溯到原文核验。', tag: '' },
  { page: 'analysis', icon: BarChart3, tone: 'orange', name: '迭代效果分析', text: '对比多次评审版本，量化每次改进带来的分数变化。', tag: '' },
  { page: 'coach', icon: Bot, tone: 'green', name: 'AI 答辩教练', text: '基于项目材料模拟评委追问，点评回答的逻辑与证据。', tag: '' },
]

const hour = new Date().getHours()
const greeting = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
const today = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })

function workflowState(project) {
  try {
    return JSON.parse(localStorage.getItem(`projectlens_${props.user?.id || props.user?.email || 'anonymous'}_${project.id}_workflow`) || 'null')
  } catch { return null }
}
const reports = computed(() => projects.value.map((project) => ({ project, state: workflowState(project) })))
const activeState = computed(() => activeProject.value ? workflowState(activeProject.value) : null)
const activeReport = computed(() => activeState.value?.reviewResult || null)
const materialCount = computed(() => (activeState.value?.nodes || []).reduce((sum, node) => sum + (node.data?.config?.files?.length || 0) + (node.data?.config?.folderFiles?.length || 0), 0))
const reviewedCount = computed(() => reports.value.filter((item) => item.state?.reviewResult).length)
const bestScore = computed(() => Math.max(0, ...reports.value.map((item) => item.state?.reviewResult?.total || 0)))
const toolCalls = computed(() => reports.value.reduce((sum, item) => sum + (item.state?.reviewResult?.agent?.toolCalls?.length || 0), 0))

const checklist = computed(() => [
  { done: projects.value.length > 0, label: '创建第一个项目', hint: '填写项目方向与简介', action: () => emit('navigate', 'projects') },
  { done: materialCount.value > 0, label: '上传项目材料', hint: 'README、技术文档、截图都可以', action: () => emit('navigate', { page: 'workflow', selectProject: true }) },
  { done: Boolean(activeReport.value), label: '运行评审 Agent', hint: '获得六维评分与证据链', action: () => emit('navigate', { page: 'workflow', selectProject: true }) },
  { done: hasChatted(), label: '向 Duts 助手提问', hint: '基于材料的连续对话', action: () => emit('navigate', { page: 'assistant', selectProject: true }) },
])
const progress = computed(() => checklist.value.filter((item) => item.done).length)

function hasChatted() {
  if (!activeProject.value) return false
  try {
    const chat = JSON.parse(localStorage.getItem(`projectlens_${props.user?.id || props.user?.email || 'anonymous'}_${activeProject.value.id}_assistant_chat`) || '[]')
    return chat.some((message) => message.role === 'user')
  } catch { return false }
}
function openProject(project, page = 'workflow') {
  setActiveWorkspace(props.user, project)
  activeProject.value = project
  window.dispatchEvent(new CustomEvent('projectlens:active-project-changed', { detail: project }))
  emit('navigate', page)
}
function relativeTime(value) {
  const diff = Date.now() - new Date(value).getTime()
  if (!Number.isFinite(diff)) return ''
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`
  return `${Math.floor(diff / 86400000)} 天前`
}
function refresh() {
  projects.value = loadAccountProjects('workspace', props.user)
  activeProject.value = getActiveWorkspace(props.user) || projects.value[0] || null
}

onMounted(async () => {
  refresh()
  window.addEventListener('projectlens:projects-changed', refresh)
  try { projects.value = await refreshWorkspaceProjects(props.user); refresh() } catch { /* 离线时使用本地缓存 */ }
  try { usage.value = (await api('/subscription')).usage } catch { /* 用量卡片显示占位 */ }
})
onBeforeUnmount(() => window.removeEventListener('projectlens:projects-changed', refresh))
</script>

<template>
  <div class="hub">
    <section class="hub-hero">
      <div class="hub-hero-copy">
        <span class="hub-date">{{ today }}</span>
        <h2>{{ greeting }}，{{ user?.name }}</h2>
        <p v-if="activeProject">正在推进 <b>{{ activeProject.name }}</b>{{ activeReport ? `，最近一次评审 ${activeReport.total} 分` : '，还没有评审记录' }}。</p>
        <p v-else>创建一个项目，评审 Agent 会帮你找出离一等奖还差什么。</p>
        <div class="hub-hero-actions">
          <button class="button button-primary button-large" @click="activeProject ? openProject(activeProject) : $emit('navigate', 'projects')">
            <Play v-if="activeProject" :size="16" /><Plus v-else :size="16" />{{ activeProject ? '打开工作流运行评审' : '创建项目' }}
          </button>
          <button class="button button-ghost button-large hub-ghost" @click="$emit('navigate', { page: 'assistant', selectProject: true })"><MessageCircleMore :size="16" />问问 Duts 助手</button>
        </div>
      </div>
      <div v-if="activeReport" class="hub-score">
        <div class="hub-ring" :style="{ '--p': activeReport.total }"><strong>{{ activeReport.total }}</strong><small>综合分</small></div>
        <ul>
          <li v-for="dim in (activeReport.dimensions || []).slice(0, 4)" :key="dim.key"><span>{{ dim.label }}</span><i><b :style="{ width: `${dim.score}%` }"></b></i><em>{{ dim.score }}</em></li>
        </ul>
        <small v-if="activeReport.guard" class="hub-guard"><ShieldCheck :size="13" />引用核验 {{ activeReport.guard.evidenceVerified }}/{{ activeReport.guard.evidenceTotal }}</small>
      </div>
      <div v-else class="hub-orb" aria-hidden="true"><Sparkles :size="34" /></div>
    </section>

    <section class="hub-stats">
      <article><span class="stat-icon violet"><FolderKanban :size="18" /></span><div><strong>{{ projects.length }}</strong><small>项目</small></div></article>
      <article><span class="stat-icon blue"><FileSearch :size="18" /></span><div><strong>{{ reviewedCount }}</strong><small>已完成评审</small></div></article>
      <article><span class="stat-icon green"><BarChart3 :size="18" /></span><div><strong>{{ bestScore || '—' }}</strong><small>最高综合分</small></div></article>
      <article><span class="stat-icon orange"><Bot :size="18" /></span><div><strong>{{ toolCalls }}</strong><small>Agent 工具调用</small></div></article>
      <article class="usage"><div class="usage-head"><small>24 小时用量</small><b>{{ usage ? `${usage.used.day}/${usage.limits.day}` : '—' }}</b></div><i><b :style="{ width: usage ? `${Math.min(100, usage.used.day / usage.limits.day * 100)}%` : '0%' }"></b></i></article>
    </section>

    <div class="hub-grid">
      <section class="hub-panel hub-checklist">
        <header><div><h3>上手清单</h3><p>完成 4 步，跑通一次完整评审</p></div><span class="check-count">{{ progress }}/4</span></header>
        <div class="check-bar"><i :style="{ width: `${progress * 25}%` }"></i></div>
        <button v-for="(item, index) in checklist" :key="item.label" :class="{ done: item.done }" @click="item.action()">
          <span class="check-dot"><Check v-if="item.done" :size="13" /><template v-else>{{ index + 1 }}</template></span>
          <span class="check-text"><strong>{{ item.label }}</strong><small>{{ item.hint }}</small></span>
          <ArrowRight v-if="!item.done" :size="15" />
        </button>
      </section>

      <section class="hub-panel hub-recent">
        <header><div><h3>最近项目</h3><p>点击直接回到工作流</p></div><button class="hub-link" @click="$emit('navigate', 'projects')">全部项目<ArrowRight :size="14" /></button></header>
        <button v-for="item in reports.slice(0, 5)" :key="item.project.id" class="recent-item" @click="openProject(item.project)">
          <span class="recent-avatar">{{ item.project.name.slice(0, 1) }}</span>
          <span class="recent-text"><strong>{{ item.project.name }}</strong><small><Clock3 :size="12" />{{ relativeTime(item.project.lastOpenedAt || item.project.updatedAt) }} · {{ item.project.category }}</small></span>
          <span v-if="item.state?.reviewResult" class="recent-score">{{ item.state.reviewResult.total }}</span>
          <span v-else class="recent-pending">未评审</span>
        </button>
        <div v-if="!projects.length" class="hub-empty"><FolderKanban :size="26" /><p>还没有项目</p><button class="button button-primary" @click="$emit('navigate', 'projects')"><Plus :size="15" />创建项目</button></div>
      </section>
    </div>

    <AiCapabilityPanel :project="activeProject" :user="user" @navigate="$emit('navigate', $event)" />

    <section>
      <div class="hub-section-title"><h3>AI 工具</h3><p>所有工具共享当前项目的材料与评审结果</p></div>
      <div class="hub-tools">
        <button v-for="tool in tools" :key="tool.page" class="hub-tool" :class="tool.tone" @click="$emit('navigate', { page: tool.page, selectProject: true })">
          <span class="hub-tool-icon"><component :is="tool.icon" :size="22" /></span>
          <em v-if="tool.tag">{{ tool.tag }}</em>
          <h4>{{ tool.name }}</h4>
          <p>{{ tool.text }}</p>
          <span class="hub-tool-go">进入<ArrowRight :size="15" /></span>
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.hub { display: flex; flex-direction: column; gap: 22px; max-width: 1240px; margin: 0 auto; padding: 28px 32px 48px; }
.hub-hero { position: relative; display: flex; gap: 32px; align-items: center; justify-content: space-between; overflow: hidden; padding: 32px 36px; border-radius: 22px; color: #fff; background: radial-gradient(700px 320px at 100% 0%, rgba(14, 165, 183, 0.45), transparent 60%), radial-gradient(600px 300px at 0% 100%, rgba(124, 77, 255, 0.5), transparent 60%), linear-gradient(135deg, #1a1d3a, #2a2470); box-shadow: var(--shadow-lg); }
.hub-hero::after { position: absolute; inset: 0; background: radial-gradient(circle at 1px 1px, rgba(255, 255, 255, 0.08) 1px, transparent 0) 0 0 / 20px 20px; content: ''; pointer-events: none; mask-image: linear-gradient(90deg, transparent, #000); }
.hub-hero-copy { position: relative; z-index: 1; max-width: 620px; }
.hub-date { display: inline-block; padding: 4px 10px; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 99px; color: #d6d8f5; font-size: 12px; background: rgba(255, 255, 255, 0.08); }
.hub-hero h2 { margin: 14px 0 8px; font-size: 30px; font-weight: 750; letter-spacing: -0.02em; }
.hub-hero p { margin: 0; color: #c9cbee; font-size: 15px; line-height: 1.7; }
.hub-hero p b { color: #fff; }
.hub-hero-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 22px; }
.hub-hero .button-primary { color: var(--ink); background: #fff; box-shadow: 0 12px 30px -10px rgba(0, 0, 0, 0.5); }
.hub-hero .button-primary:hover { background: #f1f1ff; }
.hub-ghost { border-color: rgba(255, 255, 255, 0.22) !important; color: #fff !important; background: rgba(255, 255, 255, 0.08) !important; }
.hub-ghost:hover { background: rgba(255, 255, 255, 0.16) !important; }
.hub-score { position: relative; z-index: 1; display: grid; grid-template-columns: auto 220px; gap: 6px 22px; align-items: center; padding: 18px 20px; border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 18px; background: rgba(255, 255, 255, 0.07); backdrop-filter: blur(10px); }
.hub-ring { --p: 0; display: grid; place-content: center; width: 104px; height: 104px; border-radius: 50%; text-align: center; background: radial-gradient(closest-side, #22244a 79%, transparent 80% 100%), conic-gradient(#7ee0ea calc(var(--p) * 1%), rgba(255, 255, 255, 0.14) 0); }
.hub-ring strong { font-size: 30px; line-height: 1; }
.hub-ring small { color: #b9bce6; font-size: 11px; }
.hub-score ul { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.hub-score li { display: grid; grid-template-columns: 76px 1fr 24px; gap: 8px; align-items: center; color: #d6d8f5; font-size: 12px; }
.hub-score li i { height: 5px; overflow: hidden; border-radius: 99px; background: rgba(255, 255, 255, 0.14); }
.hub-score li b { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #a5a8ff, #7ee0ea); }
.hub-score li em { color: #fff; font-style: normal; text-align: right; }
.hub-guard { display: inline-flex; grid-column: 1 / -1; gap: 5px; align-items: center; color: #9ef0d8; font-size: 12px; }
.hub-orb { position: relative; z-index: 1; display: grid; flex: none; place-items: center; width: 140px; height: 140px; border-radius: 50%; color: #fff; background: radial-gradient(circle at 30% 30%, rgba(255, 255, 255, 0.35), rgba(124, 77, 255, 0.4) 40%, rgba(14, 165, 183, 0.25) 70%); box-shadow: 0 0 80px rgba(124, 131, 251, 0.6); animation: float 6s ease-in-out infinite; }
@keyframes float { 50% { transform: translateY(-8px); } }

.hub-stats { display: grid; grid-template-columns: repeat(4, 1fr) 1.4fr; gap: 14px; }
.hub-stats article { display: flex; gap: 12px; align-items: center; padding: 16px; border: 1px solid var(--line); border-radius: 16px; background: #fff; box-shadow: var(--shadow-xs); }
.hub-stats strong { display: block; font-size: 22px; font-weight: 750; letter-spacing: -0.02em; }
.hub-stats small { color: var(--muted); font-size: 12.5px; }
.stat-icon { display: grid; flex: none; place-items: center; width: 38px; height: 38px; border-radius: 11px; }
.violet { --tone: #7c4dff; --tone-bg: #f1ecff; }
.blue { --tone: var(--brand-500); --tone-bg: var(--brand-50); }
.green { --tone: #10a98f; --tone-bg: #e5f7f2; }
.orange { --tone: #f08a3c; --tone-bg: #fff1e6; }
.stat-icon { color: var(--tone); background: var(--tone-bg); }
.hub-stats .usage { flex-direction: column; align-items: stretch; justify-content: center; gap: 10px; }
.usage-head { display: flex; justify-content: space-between; align-items: baseline; }
.usage-head b { font-size: 15px; }
.hub-stats .usage i { height: 8px; overflow: hidden; border-radius: 99px; background: #eef0f6; }
.hub-stats .usage i b { display: block; height: 100%; border-radius: inherit; background: var(--gradient-brand); transition: width 0.8s var(--ease); }

.hub-grid { display: grid; grid-template-columns: 1fr 1.3fr; gap: 18px; }
.hub-panel { padding: 20px; border: 1px solid var(--line); border-radius: 18px; background: #fff; box-shadow: var(--shadow-xs); }
.hub-panel header { display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: 12px; }
.hub-panel h3, .hub-section-title h3 { margin: 0; font-size: 16px; font-weight: 700; }
.hub-panel header p, .hub-section-title p { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
.check-count { padding: 3px 10px; border-radius: 99px; color: var(--brand-600); font-size: 12.5px; font-weight: 700; background: var(--brand-50); }
.check-bar { height: 6px; margin-bottom: 10px; overflow: hidden; border-radius: 99px; background: #eef0f6; }
.check-bar i { display: block; height: 100%; border-radius: inherit; background: var(--gradient-brand); transition: width 0.6s var(--ease); }
.hub-checklist > button { display: flex; gap: 12px; align-items: center; width: 100%; padding: 11px 10px; border: 0; border-radius: 12px; text-align: left; background: none; cursor: pointer; transition: background 0.15s; }
.hub-checklist > button:hover { background: #f6f7fb; }
.check-dot { display: grid; flex: none; place-items: center; width: 26px; height: 26px; border: 1.5px solid var(--line-strong); border-radius: 50%; color: var(--muted); font-size: 12px; font-weight: 700; }
.done .check-dot { border-color: #10a98f; color: #fff; background: #10a98f; }
.check-text { display: flex; flex: 1; flex-direction: column; }
.check-text strong { color: var(--ink); font-size: 14px; font-weight: 600; }
.done .check-text strong { color: var(--subtle); text-decoration: line-through; }
.check-text small { color: var(--muted); font-size: 12.5px; }
.hub-checklist > button > svg { color: var(--brand-500); }
.hub-link { display: inline-flex; gap: 4px; align-items: center; padding: 0; border: 0; color: var(--brand-600); font-size: 13px; font-weight: 600; background: none; cursor: pointer; }
.recent-item { display: flex; gap: 12px; align-items: center; width: 100%; padding: 10px; border: 0; border-radius: 12px; text-align: left; background: none; cursor: pointer; transition: background 0.15s; }
.recent-item:hover { background: #f6f7fb; }
.recent-avatar { display: grid; flex: none; place-items: center; width: 36px; height: 36px; border: 1px solid var(--brand-100); border-radius: 10px; color: var(--brand-600); font-weight: 650; background: var(--brand-50); }
.recent-text { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.recent-text strong { overflow: hidden; font-size: 14px; white-space: nowrap; text-overflow: ellipsis; }
.recent-text small { display: inline-flex; gap: 4px; align-items: center; color: var(--muted); font-size: 12px; }
.recent-score { padding: 4px 10px; border-radius: 99px; color: #0f7a66; font-weight: 700; font-size: 13px; background: #e5f7f2; }
.recent-pending { color: var(--subtle); font-size: 12px; }
.hub-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 26px; color: var(--muted); }
.hub-empty p { margin: 0; }

.hub-section-title { margin-bottom: 14px; }
.hub-tools { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
.hub-tool { position: relative; display: flex; flex-direction: column; align-items: flex-start; padding: 20px; border: 1px solid var(--line); border-radius: 18px; text-align: left; background: #fff; box-shadow: var(--shadow-xs); cursor: pointer; transition: transform 0.22s var(--ease), box-shadow 0.22s var(--ease), border-color 0.22s; }
.hub-tool:hover { border-color: color-mix(in srgb, var(--tone) 35%, white); box-shadow: var(--shadow-md); transform: translateY(-3px); }
.hub-tool-icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 13px; color: var(--tone); background: var(--tone-bg); transition: transform 0.25s var(--ease); }
.hub-tool:hover .hub-tool-icon { transform: scale(1.06) rotate(-4deg); }
.hub-tool em { position: absolute; top: 18px; right: 18px; padding: 2px 8px; border-radius: 99px; color: #fff; font-size: 11px; font-style: normal; font-weight: 700; background: var(--gradient-brand); }
.hub-tool h4 { margin: 16px 0 6px; font-size: 15.5px; }
.hub-tool p { flex: 1; margin: 0 0 16px; color: var(--muted); font-size: 13px; line-height: 1.65; }
.hub-tool-go { display: inline-flex; gap: 4px; align-items: center; color: var(--tone); font-size: 13px; font-weight: 650; }
.hub-tool-go svg { transition: transform 0.2s; }
.hub-tool:hover .hub-tool-go svg { transform: translateX(3px); }

@media (max-width: 1180px) { .hub-stats { grid-template-columns: repeat(2, 1fr); } .hub-stats .usage { grid-column: 1 / -1; } .hub-tools { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 900px) { .hub { padding: 20px 16px 40px; } .hub-hero { flex-direction: column; align-items: flex-start; padding: 24px; } .hub-score { grid-template-columns: auto 1fr; width: 100%; } .hub-orb { display: none; } .hub-grid { grid-template-columns: 1fr; } }
@media (max-width: 560px) { .hub-tools { grid-template-columns: 1fr; } .hub-hero h2 { font-size: 24px; } .hub-score { grid-template-columns: 1fr; justify-items: center; } .hub-score ul { width: 100%; } }
</style>
