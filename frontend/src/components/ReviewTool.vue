<script setup>
// 工具名与维度 key 的中文映射，用于展示 Agent 真实执行路径
const toolLabels = { search_materials: '检索项目材料', inspect_github_repo: '核查GitHub仓库', check_demo_site: '访问在线演示', analyze_tech_signals: '技术信号分析', review_screenshots: '多模态截图评审', record_dimension_score: '记录维度评分' }
const dimensionLabels = { aiDepth: 'AI技术深度', innovation: '创新性', engineering: '前端工程质量', practicality: '实用性', experience: '用户体验', value: '社会价值与商业潜力' }
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { ArrowRight, Check, ChevronRight, FileText, LoaderCircle, Plus, ScanSearch, ShieldCheck, Sparkles, Upload, X } from 'lucide-vue-next'
import { api } from '../api'
import AppShell from './AppShell.vue'
import ProjectContextBar from './ProjectContextBar.vue'
import AgentTrace from './AgentTrace.vue'
import { streamPost } from '../lib/sse'
import { createTraceState, reduceTrace } from '../lib/trace'
import { toast } from '../lib/toast'

const props = defineProps({ user: Object, embedded: Boolean, project: Object }); defineEmits(['navigate', 'logout'])
const projects = ref([]); const selected = ref(null); const showCreate = ref(false); const loading = ref(false); const error = ref('')
const reviewing = ref(false)
const reviewProgress = ref(0)
const reviewStage = ref('准备评审')
const reviewNotice = ref('')
let reviewTimer
const form = reactive({ name: props.project?.name || 'ProjectLens', category: props.project?.category || 'AI教育与学习平台', description: props.project?.description || '面向大学生竞赛与课程项目的证据驱动型AI评审与改进Agent。', material: props.project?.description || '请在这里补充项目材料，或从工作流的材料输入节点上传文件。' })
const review = computed(() => selected.value?.review)
const scoreTone = (score) => score >= 80 ? 'great' : score >= 70 ? 'good' : 'warn'
async function loadProjects() {
  projects.value = await api('/projects')
  if (props.project) {
    selected.value = projects.value.find((item) => item.name === props.project.name)
    if (!selected.value) {
      selected.value = await api('/projects', { method: 'POST', body: JSON.stringify(form) })
      projects.value.unshift(selected.value)
    }
    return
  }
  if (!selected.value && projects.value.length) selected.value = projects.value[0]
  if (!projects.value.length) showCreate.value = true
}
async function createProject() { error.value = ''; loading.value = true; try { const project = await api('/projects', { method: 'POST', body: JSON.stringify(form) }); projects.value.unshift(project); selected.value = project; showCreate.value = false } catch (e) { error.value = e.message } finally { loading.value = false } }
const reviewStages = [{ at: 8, key: 'index', text: '正在建立材料索引' }, { at: 22, key: 'plan', text: '正在制定评审计划' }, { at: 40, key: 'act', text: '正在调用工具收集证据' }, { at: 70, key: 'synthesize', text: '正在生成六维评分' }, { at: 88, key: 'verify', text: '正在核验引用与分数' }]
const trace = reactive(createTraceState())
let controller
function onAgentEvent(event) {
  reduceTrace(trace, event)
  if (event.type === 'stage' && event.status === 'running') {
    const stage = reviewStages.find((item) => item.key === event.stage)
    if (stage) { reviewProgress.value = Math.max(reviewProgress.value, stage.at); reviewStage.value = stage.text }
    if (event.stage === 'reflect') reviewStage.value = '引用核验未达标，正在反思修正'
  }
  if (event.type === 'tool_call') reviewProgress.value = Math.min(68, reviewProgress.value + 4)
  if (event.type === 'project') streamedProject = event.project
}
let streamedProject = null
async function finishReviewProgress(text) {
  clearInterval(reviewTimer); reviewStage.value = text; reviewProgress.value = 100
  await new Promise((resolve) => setTimeout(resolve, 380))
}
async function runReview() {
  reviewing.value = true; error.value = ''; reviewNotice.value = ''
  Object.assign(trace, createTraceState()); streamedProject = null
  reviewProgress.value = 3; reviewStage.value = '正在连接评审 Agent'
  controller = new AbortController()
  try {
    await streamPost(`/projects/${selected.value.id}/review`, { stream: true }, onAgentEvent, controller.signal)
    if (trace.error) throw new Error(trace.error.replace(/^AI评审失败：/, ''))
    const project = streamedProject
    if (!project) throw new Error('没有收到评审结果')
    selected.value = project; projects.value = projects.value.map((item) => item.id === project.id ? project : item)
    reviewNotice.value = `本次评审已保存为${project.review?.label || '新版本'}，可前往迭代分析与历史版本对比。`
    await finishReviewProgress(project.review?.mode === 'ai' ? '模型评审完成' : '规则辅助评审完成')
    toast.success(`评审完成 · ${project.review?.total ?? '-'} 分`, `已保存为 ${project.review?.label || '新版本'}`)
  } catch (e) {
    if (e.name === 'AbortError') { toast.info('已停止评审'); await finishReviewProgress('已停止') }
    else { error.value = e.message; toast.error('评审失败', e.message); await finishReviewProgress('评审未完成') }
  } finally { reviewing.value = false }
}
async function importMaterial(event) {
  const file = event.target.files?.[0]
  if (!file) return
  error.value = ''
  const extension = file.name.split('.').pop()?.toLowerCase()
  try {
    if (['txt', 'md', 'markdown'].includes(extension)) form.material = await file.text()
    else if (extension === 'docx') {
      const { default: mammoth } = await import('mammoth')
      form.material = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value
    }
    else if (['xls', 'xlsx'].includes(extension)) {
      const XLSX = await import('xlsx')
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' })
      form.material = workbook.SheetNames.map((name) => `【工作表：${name}】\n${XLSX.utils.sheet_to_csv(workbook.Sheets[name], { blankrows: false })}`).join('\n\n')
    } else throw new Error('仅支持DOCX、XLS/XLSX、Markdown和TXT文件。')
    if (!form.material.trim()) throw new Error('没有从文件中提取到可供AI读取的文字内容。')
    form.material = `【文件：${file.name}】\n${form.material}`
  } catch (e) { error.value = `材料读取失败：${e.message}` } finally { event.target.value = '' }
}
onMounted(() => loadProjects().catch((e) => { error.value = e.message }))
onBeforeUnmount(() => { clearInterval(reviewTimer); controller?.abort() })
</script>

<template>
  <component :is="embedded ? 'div' : AppShell" class="project-tool-view" v-bind="embedded ? {} : { user, active: 'review', title: '项目智能评审', subtitle: '基于证据的六维项目分析与改进建议。' }" @navigate="$emit('navigate', $event)" @logout="$emit('logout')">
    <ProjectContextBar :project="project" active="review" @navigate="$emit('navigate', $event)" />
    <div class="review-layout" :class="{ 'workspace-review': project }">
      <aside class="project-rail"><div class="rail-heading"><div><h3>评审项目</h3><p>{{ projects.length }}个项目</p></div><button class="icon-button" title="新建项目" @click="showCreate = true"><Plus :size="17" /></button></div><button v-for="project in projects" :key="project.id" class="rail-project" :class="{ active: selected?.id === project.id }" @click="selected = project"><span>{{ project.name.slice(0, 1) }}</span><div><strong>{{ project.name }}</strong><small>{{ project.review ? `${project.review.total}分 · 已完成` : '等待评审' }}</small></div></button><button class="new-project-dashed" @click="showCreate = true"><Plus :size="16" />新建评审项目</button></aside>
      <main class="review-workspace"><template v-if="selected"><div class="review-heading"><div><p class="kicker">{{ selected.category }}</p><h2>{{ selected.name }}</h2><p>{{ selected.description }}</p></div><button class="button button-primary" :disabled="reviewing" @click="runReview"><LoaderCircle v-if="reviewing" class="spin" :size="17" /><Sparkles v-else :size="17" />{{ reviewing ? '正在评审...' : review ? '生成下一评审版本' : '开始AI评审' }}</button></div><div v-if="reviewNotice" class="review-version-notice"><Check :size="16" /><span>{{ reviewNotice }}</span><button @click="$emit('navigate', 'analysis')">前往迭代分析<ArrowRight :size="14" /></button></div><section v-if="reviewing" class="analysis-progress review-progress"><div class="analysis-progress-head"><span><LoaderCircle class="spin" :size="17" /></span><div><strong>{{ reviewStage }}</strong><small>{{ trace.calls.length ? `已调用 ${trace.calls.length} 次工具 · 最近：${trace.calls.at(-1)?.name}` : '系统正在读取项目材料并形成可追溯的评分结论' }}</small></div><b>{{ reviewProgress }}%</b></div><div class="analysis-progress-track"><i :style="{ width: `${reviewProgress}%` }"></i></div><div class="analysis-progress-stages"><span v-for="stage in reviewStages" :key="stage.text" :class="{ active: reviewProgress >= stage.at }">{{ stage.text.replace('正在', '') }}</span></div><button class="button button-ghost review-stop" @click="controller?.abort()">停止评审</button></section><section v-if="reviewing || trace.calls.length" class="review-live-trace"><AgentTrace :state="trace" :running="reviewing" /></section><p v-if="error" class="error-banner">{{ error }}</p>
        <template v-if="review"><section class="review-overview"><article class="score-card"><div class="score-top"><div><span>综合评分</span><strong>{{ review.total }}</strong><small>/100</small></div><em>{{ review.mode === 'ai' ? 'AI智能评审' : '规则辅助评审' }}</em></div><p>{{ review.summary }}</p><div class="dimension-grid"><div v-for="item in review.dimensions" :key="item.key"><div><span>{{ item.label }} <small>{{ item.weight }}%</small></span><strong>{{ item.score }}</strong></div><div class="score-bar"><i :class="scoreTone(item.score)" :style="{ width: `${item.score}%` }"></i></div></div></div></article><article class="agent-trace"><div class="card-heading"><div><p class="kicker">AGENT TRACE</p><h3>评审执行路径</h3></div><ShieldCheck :size="22" /></div><ol v-if="review.agent?.toolCalls?.length"><li v-for="(call, index) in review.agent.toolCalls.slice(0, 6)" :key="index"><span><Check :size="13" /></span><div><strong>{{ toolLabels[call.tool] || call.tool }}</strong><small>{{ call.summary }}</small></div></li><li v-if="review.guard"><span><ShieldCheck :size="13" /></span><div><strong>护栏校验</strong><small>引用核验 {{ review.guard.evidenceVerified }}/{{ review.guard.evidenceTotal }} · {{ review.agent.toolCalls.length }} 次工具调用</small></div></li></ol><ol v-else><li><span><Check :size="13" /></span><div><strong>材料解析</strong><small>识别目标与技术关键词</small></div></li><li><span><Check :size="13" /></span><div><strong>证据检索</strong><small>定位评分原始依据</small></div></li><li><span><Check :size="13" /></span><div><strong>多维评分</strong><small>六项标准加权计算</small></div></li><li><span><Check :size="13" /></span><div><strong>风险核验</strong><small>检查材料缺口</small></div></li></ol></article></section>
          <section class="review-card"><div class="card-heading"><div><p class="kicker">PRIORITY FINDINGS</p><h3>优先改进项</h3></div><span>{{ review.findings.length }}项</span></div><div class="finding-list"><article v-for="(item, index) in review.findings" :key="item.title"><span class="finding-priority" :class="item.level">P{{ index + 1 }}</span><div><h4>{{ item.title }}</h4><p>{{ item.evidence }}</p><div><ChevronRight :size="15" />{{ item.action }}</div></div></article></div></section>
          <section class="review-card"><div class="card-heading"><div><p class="kicker">EVIDENCE CHAIN</p><h3>评分证据链</h3></div></div><div class="evidence-grid"><article v-for="item in review.evidence" :key="item.quote"><div><FileText :size="15" />{{ item.source }}</div><blockquote>“{{ item.quote }}”</blockquote><small>支撑维度：{{ dimensionLabels[item.dimension] || item.dimension }}<b v-if="item.verified !== undefined" class="evidence-badge" :class="{ unverified: !item.verified }">{{ item.verified ? '原文已核验' : '未找到原文' }}</b></small></article></div></section></template>
        <section v-else class="review-empty"><div><ScanSearch :size="32" /></div><h2>项目已就绪，等待首次评审</h2><p>AI Agent将读取材料、检索证据并生成六维评分与改进路线。</p><button class="button button-primary" @click="runReview"><Sparkles :size="17" />开始AI评审</button></section></template>
      </main>
    </div>
    <div v-if="showCreate" class="modal-backdrop" @click.self="showCreate = false"><form class="project-modal" @submit.prevent="createProject"><div class="modal-heading"><div><p class="kicker">NEW REVIEW</p><h2>创建评审项目</h2></div><button type="button" class="icon-button" @click="showCreate = false"><X :size="19" /></button></div><label>项目名称<input v-model="form.name" required /></label><label>项目方向<select v-model="form.category"><option>AI教育与学习平台</option><option>AI Agent智能助手</option><option>RAG知识问答系统</option><option>AI协同办公工具</option></select></label><label>项目简介<textarea v-model="form.description" rows="3" required></textarea></label><label>项目材料<textarea v-model="form.material" rows="7"></textarea></label><label class="file-import"><Upload :size="17" />导入DOCX、Excel、Markdown或TXT<input type="file" accept=".docx,.xls,.xlsx,.txt,.md,.markdown" @change="importMaterial" /></label><p v-if="error" class="error-message">{{ error }}</p><div class="modal-actions"><button type="button" class="button button-ghost" @click="showCreate = false">取消</button><button class="button button-primary" :disabled="loading">创建项目<ArrowRight :size="16" /></button></div></form></div>
  </component>
</template>

<style scoped>
.evidence-badge { margin-left: 8px; padding: 1px 7px; border-radius: 99px; color: #047857; font-size: 11px; background: #ecfdf5; }
.evidence-badge.unverified { color: #b45309; background: #fffbeb; }
.review-stop { margin-top: 12px; min-height: 32px; font-size: 13px; }
.review-live-trace { margin-top: 16px; overflow: hidden; border: 1px solid var(--line); border-radius: 18px; background: #fff; box-shadow: var(--shadow-sm); }
</style>
