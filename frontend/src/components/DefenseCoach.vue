<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Bot, CheckCircle2, Lightbulb, Mic, MicOff, Timer, ChevronRight, FolderPlus, LoaderCircle, MessageSquareText, Play, RotateCcw, Send } from 'lucide-vue-next'
import { api } from '../api'
import AppShell from './AppShell.vue'
import ProjectContextBar from './ProjectContextBar.vue'

const props = defineProps({ user: Object, embedded: Boolean, project: Object })
defineEmits(['navigate', 'logout'])
const trainingMode = ref('综合答辩 · 3题')
const started = ref(false)
const current = ref(0)
const answer = ref('')
const feedback = ref(null)
const analyzing = ref(false)
const error = ref('')
const questionBank = {
  '综合答辩 · 3题': [
    { type: '技术追问', text: '你们的评审结果如何保证有证据支撑，而不是模型主观生成？', hint: '建议说明知识库检索、证据引用和评分规则之间的关系。' },
    { type: '产品价值', text: '与直接使用通用大模型相比，你们项目的不可替代性是什么？', hint: '从结构化工作流、竞赛标准和持续迭代三个角度回答。' },
    { type: '风险质询', text: '如果模型给出错误结论，系统如何发现并纠正？', hint: '说明人工复核、局部重评、日志与规则校验机制。' },
  ],
  '技术深挖 · 3题': [
    { type: '架构设计', text: '请介绍系统的整体架构，以及最关键的一个技术选型理由。', hint: '先画出数据流，再说明选型对比和取舍。' },
    { type: 'AI 能力', text: '你们的 RAG 或 Agent 方案与简单调用大模型 API 有什么本质区别？', hint: '提到检索、工具调用、校验闭环等可验证的机制。' },
    { type: '工程质量', text: '系统如何保证在高并发或模型故障时依然可用？', hint: '说明降级策略、超时重试、限流和监控。' },
  ],
  '商业价值 · 3题': [
    { type: '目标用户', text: '你们的核心用户是谁？他们现在是怎么解决这个问题的？', hint: '用具体人群、场景和现有替代方案的痛点来回答。' },
    { type: '商业模式', text: '项目如何实现可持续的收入？成本结构是怎样的？', hint: '说明定价、付费意愿依据以及模型调用成本控制。' },
    { type: '社会价值', text: '项目除了商业价值，还能带来什么社会价值？', hint: '结合教育公平、效率提升等可量化的影响。' },
  ],
}
const questions = computed(() => questionBank[trainingMode.value] || questionBank['综合答辩 · 3题'])
const question = computed(() => questions.value[current.value])
const showHint = ref(false)
const seconds = ref(0)
let clock
function startClock() { clearInterval(clock); seconds.value = 0; clock = setInterval(() => { seconds.value += 1 }, 1000) }
const clockText = computed(() => `${String(Math.floor(seconds.value / 60)).padStart(2, '0')}:${String(seconds.value % 60).padStart(2, '0')}`)
watch(started, (value) => { if (value) startClock(); else clearInterval(clock) })
const SpeechRecognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null
const listening = ref(false)
let recognition
function toggleVoice() {
  if (!SpeechRecognition) { error.value = '当前浏览器不支持语音输入，请使用 Chrome 或 Edge。'; return }
  if (listening.value) { recognition?.stop(); return }
  recognition = new SpeechRecognition()
  recognition.lang = 'zh-CN'; recognition.continuous = true; recognition.interimResults = false
  const prefix = answer.value
  let spoken = ''
  recognition.onresult = (event) => { for (let i = event.resultIndex; i < event.results.length; i++) if (event.results[i].isFinal) spoken += event.results[i][0].transcript; answer.value = prefix + spoken }
  recognition.onend = () => { listening.value = false }
  recognition.onerror = () => { listening.value = false }
  recognition.start(); listening.value = true
}
onBeforeUnmount(() => { clearInterval(clock); recognition?.stop() })
function workflowReport() {
  try {
    const key = `projectlens_${props.user?.id || props.user?.email || 'anonymous'}_${props.project?.id || 'default'}_workflow`
    return JSON.parse(localStorage.getItem(key) || 'null')?.latestReport || null
  } catch { return null }
}
async function submitAnswer() {
  if (!answer.value.trim()) return
  analyzing.value = true; error.value = ''; feedback.value = null
  try {
    feedback.value = await api(`/projects/${props.project.id}/defense/analyze`, {
      method: 'POST',
      body: JSON.stringify({ question: question.value.text, answer: answer.value, providerId: 'deepseek', workflowReport: workflowReport() }),
    })
  } catch (e) { error.value = e.message } finally { analyzing.value = false }
}
function nextQuestion() {
  showHint.value = false; startClock()
  if (current.value < questions.value.length - 1) current.value += 1
  else current.value = 0
  answer.value = ''; feedback.value = null; error.value = ''
}
function restart() { showHint.value = false; started.value = false; current.value = 0; answer.value = ''; feedback.value = null; error.value = '' }
</script>

<template>
  <component :is="embedded ? 'div' : AppShell" class="project-tool-view" v-bind="embedded ? {} : { user, active: 'coach', title: 'AI答辩教练', subtitle: '模拟评委追问，训练清晰、可信、有证据的答辩表达。' }" @navigate="$emit('navigate', $event)" @logout="$emit('logout')">
    <ProjectContextBar :project="project" active="coach" @navigate="$emit('navigate', $event)" />
    <main class="coach-page">
      <section class="tool-steps"><span class="active"><b>1</b>选择项目与模式</span><i></i><span :class="{ active: started }"><b>2</b>回答模拟问题</span><i></i><span :class="{ active: feedback }"><b>3</b>查看教练反馈</span></section>
      <section v-if="!project" class="tool-empty"><FolderPlus :size="30" /><h2>先创建一个项目</h2><p>创建后即可在项目内进行答辩训练。</p><button class="button button-primary" @click="$emit('navigate', 'projects')">前往项目空间</button></section>
      <section v-else-if="!started" class="coach-start"><div class="coach-intro"><span><Bot :size="28" /></span><p class="kicker">DEFENSE SIMULATION</p><h2>为「{{ project.name }}」进行模拟答辩</h2><p>选择训练方向后，教练会逐题提问。你提交回答后会立即获得表达结构、证据充分度和改进建议。</p><div class="coach-flow-preview"><span><b>01</b>评委提问</span><ChevronRight :size="15" /><span><b>02</b>输入回答</span><ChevronRight :size="15" /><span><b>03</b>获得反馈</span></div></div><div class="coach-setup"><div class="setup-heading"><small>当前项目：{{ project.name }}</small><strong>本次训练约5分钟</strong></div><label>训练模式<select v-model="trainingMode"><option>综合答辩 · 3题</option><option>技术深挖 · 3题</option><option>商业价值 · 3题</option></select></label><div class="coach-notes"><MessageSquareText :size="18" /><p><strong>回答建议</strong>先给结论，再说明机制，最后用数据或案例证明。</p></div><button class="button button-primary button-wide" @click="started = true"><Play :size="16" />开始{{ trainingMode }}</button></div></section>
      <section v-else class="coach-session"><header><div><p class="kicker">QUESTION {{ current + 1 }} / {{ questions.length }}</p><h2>{{ question.type }}</h2></div><button class="button button-ghost" @click="restart"><RotateCcw :size="15" />重新开始</button></header><div class="coach-progress"><i :style="{ width: `${((current + 1) / questions.length) * 100}%` }"></i></div><article class="coach-question"><span><Bot :size="22" /></span><div><small>模拟评委 · <Timer :size="12" /> {{ clockText }}</small><h3>{{ question.text }}</h3><button class="coach-hint-toggle" @click="showHint = !showHint"><Lightbulb :size="14" />{{ showHint ? '收起提示' : '查看答题思路' }}</button><p v-if="showHint" class="coach-hint">{{ question.hint }}</p></div></article><label class="coach-answer">你的回答<textarea v-model="answer" rows="7" placeholder="输入或点击麦克风口述你的回答，建议包含结论、依据和案例。Ctrl/⌘+Enter 提交" @keydown.ctrl.enter.prevent="submitAnswer" @keydown.meta.enter.prevent="submitAnswer"></textarea><small>{{ answer.length }}字<span v-if="listening" class="coach-live"><i></i>正在聆听…</span></small></label><div class="coach-actions"><button class="button button-ghost" :class="{ 'coach-mic-on': listening }" @click="toggleVoice"><MicOff v-if="listening" :size="15" /><Mic v-else :size="15" />{{ listening ? '停止口述' : '语音作答' }}</button><button class="button button-primary" :disabled="!answer.trim() || analyzing" @click="submitAnswer"><LoaderCircle v-if="analyzing" class="spin" :size="15" /><Send v-else :size="15" />{{ analyzing ? 'AI正在分析...' : '提交回答' }}</button></div><p v-if="error" class="error-banner">{{ error }}</p><article v-if="feedback" class="coach-feedback"><CheckCircle2 :size="20" /><div><strong>AI教练分析</strong><p>{{ feedback.summary }}</p><div class="coach-feedback-scores"><span v-for="metric in [['表达结构', feedback.structure], ['证据充分度', feedback.evidence], ['可信度', feedback.credibility]]" :key="metric[0]"><i class="coach-ring" :style="{ '--p': Number(metric[1]) || 0 }"><b>{{ metric[1] ?? '-' }}</b></i>{{ metric[0] }}</span></div><ul><li v-for="item in feedback.suggestions" :key="item">{{ item }}</li></ul><small v-if="feedback.followUp">追问：{{ feedback.followUp }}</small></div><button class="button button-ghost" @click="nextQuestion">下一题<ChevronRight :size="15" /></button></article></section>
    </main>
  </component>
</template>


<style scoped>
.coach-question small { display: inline-flex; gap: 4px; align-items: center; }
.coach-hint-toggle { display: inline-flex; gap: 5px; align-items: center; margin-top: 10px; padding: 5px 11px; border: 1px solid #fde68a; border-radius: 99px; color: #92400e; font-size: 12.5px; font-weight: 600; background: #fffbeb; cursor: pointer; }
.coach-hint { margin: 10px 0 0; padding: 10px 14px; border-left: 3px solid #f59e0b; border-radius: 8px; color: #78350f; font-size: 13.5px; background: #fffbeb; animation: hint-in 0.25s var(--ease); }
@keyframes hint-in { from { opacity: 0; transform: translateY(-4px); } }
.coach-actions { display: flex; gap: 10px; justify-content: flex-end; }
.coach-mic-on { border-color: #fecaca !important; color: #dc2626 !important; background: #fef2f2 !important; }
.coach-live { display: inline-flex; gap: 6px; align-items: center; margin-left: 10px; color: #dc2626; }
.coach-live i { width: 8px; height: 8px; border-radius: 50%; background: #ef4444; animation: live 1s infinite; }
@keyframes live { 50% { opacity: 0.25; } }
.coach-feedback-scores { display: flex !important; gap: 22px !important; }
.coach-feedback-scores span { display: grid !important; justify-items: center; gap: 6px; font-size: 12.5px; color: var(--muted); background: none !important; border: 0 !important; }
.coach-ring { --p: 0; position: relative; display: grid; place-items: center; width: 58px; height: 58px; border-radius: 50%; background: conic-gradient(var(--brand-500) calc(var(--p) * 1%), #eceef5 0); }
.coach-ring::before { content: ''; position: absolute; inset: 6px; border-radius: 50%; background: #fff; }
.coach-ring b { position: relative; color: var(--ink); font-size: 16px; font-style: normal; }
</style>
