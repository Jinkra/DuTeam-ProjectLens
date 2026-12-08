<script setup lang="ts">
/**
 * Agent 执行轨迹面板：把后端 SSE 推送的事件实时渲染为
 * 阶段进度 → 评审计划 → 工具调用时间线 → 思考流 → 护栏告警 → 可溯源结果。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { AlertTriangle, BrainCircuit, CheckCircle2, ChevronDown, Database, FileSearch, Github, Globe, Image, ListChecks, Loader2, PenLine, ShieldCheck, Sparkles, X } from 'lucide-vue-next'
import type { StageName } from '../lib/sse'
import type { TraceState } from '../lib/trace'

const props = defineProps<{ state: TraceState; running: boolean }>()
defineEmits<{ close: [] }>()

const stageMeta: Array<{ key: StageName; label: string }> = [
  { key: 'index', label: '知识库' },
  { key: 'plan', label: '规划' },
  { key: 'act', label: '工具' },
  { key: 'synthesize', label: '生成' },
  { key: 'verify', label: '校验' },
]
const toolMeta: Record<string, { label: string; icon: unknown }> = {
  search_materials: { label: '检索项目材料', icon: FileSearch },
  inspect_github_repo: { label: '核查 GitHub 仓库', icon: Github },
  check_demo_site: { label: '访问在线演示', icon: Globe },
  analyze_tech_signals: { label: '技术信号分析', icon: BrainCircuit },
  review_screenshots: { label: '多模态截图评审', icon: Image },
  record_dimension_score: { label: '记录维度评分', icon: PenLine },
}
const dimensionLabel: Record<string, string> = { aiDepth: 'AI技术深度', innovation: '创新性', engineering: '前端工程', practicality: '实用性', experience: '用户体验', value: '社会价值' }

const thoughtsOpen = ref(true)
const expanded = ref<string | null>(null)
const timelineRef = ref<HTMLElement | null>(null)

const guard = computed(() => props.state.review?.guard)
const verifiedRatio = computed(() => (guard.value && guard.value.evidenceTotal ? guard.value.evidenceVerified / guard.value.evidenceTotal : 0))
const ringStyle = computed(() => ({ '--score': `${(props.state.review?.total || 0) * 3.6}deg` }))

function argSummary(call: TraceState['calls'][number]) {
  const args = call.args || {}
  if (args.query) return `“${args.query}”${args.dimension ? ` · ${dimensionLabel[String(args.dimension)] || args.dimension}` : ''}`
  if (args.url) return String(args.url)
  if (args.dimension) return `${dimensionLabel[String(args.dimension)] || args.dimension} → ${args.score} 分`
  return ''
}

watch(() => props.state.calls.length + props.state.thoughts.length, async () => {
  await nextTick()
  timelineRef.value?.scrollTo({ top: timelineRef.value.scrollHeight, behavior: 'smooth' })
})

</script>


<template>
  <section class="lens-trace" aria-live="polite">
    <header class="trace-header">
      <div class="trace-title">
        <span class="trace-badge" :class="{ live: running }"><Sparkles :size="15" /></span>
        <div>
          <strong>Agent 执行轨迹</strong>
          <small v-if="state.review?.agent">{{ state.review.agent.mode === 'agent' ? '自主工具调用' : state.review.agent.mode === 'workflow' ? '固定工作流' : '兜底模式' }} · {{ ((state.review.agent.durationMs || 0) / 1000).toFixed(1) }}s · {{ state.review.agent.model }}</small>
          <small v-else>{{ running ? '实时推送中…' : '等待运行' }}</small>
        </div>
      </div>
      <button class="trace-close" aria-label="关闭轨迹面板" @click="$emit('close')"><X :size="16" /></button>
    </header>

    <ol class="trace-stages">
      <li v-for="stage in stageMeta" :key="stage.key" :class="state.stages[stage.key]?.status || 'idle'" :title="state.stages[stage.key]?.detail">
        <CheckCircle2 v-if="state.stages[stage.key]?.status === 'done'" :size="14" />
        <Loader2 v-else-if="state.stages[stage.key]?.status === 'running'" :size="14" class="spin" />
        <i v-else></i>
        <span>{{ stage.label }}</span>
        <small v-if="state.stages[stage.key]?.detail">{{ state.stages[stage.key]?.detail }}</small>
      </li>
    </ol>

    <div ref="timelineRef" class="trace-body">
      <div v-if="state.plan.length" class="trace-block">
        <h4><ListChecks :size="14" />评审计划</h4>
        <ol class="trace-plan">
          <li v-for="(step, i) in state.plan" :key="i">{{ step.goal }}<em v-if="step.tools?.length">{{ step.tools.join(' · ') }}</em></li>
        </ol>
      </div>

      <TransitionGroup v-if="state.calls.length" name="trace-item" tag="ul" class="trace-calls">
        <li v-for="call in state.calls" :key="call.id" :class="{ pending: !call.summary, failed: call.summary?.startsWith('失败') }">
          <button class="trace-call" :disabled="!call.hits?.length" @click="expanded = expanded === call.id ? null : call.id">
            <span class="trace-call-icon"><component :is="toolMeta[call.name]?.icon || Database" :size="14" /></span>
            <span class="trace-call-main">
              <b>{{ toolMeta[call.name]?.label || call.name }}</b>
              <small>{{ argSummary(call) }}</small>
              <em v-if="call.summary">{{ call.summary }}</em>
              <em v-else class="shimmer">执行中…</em>
            </span>
            <time v-if="call.ms !== undefined">{{ call.ms }}ms</time>
            <ChevronDown v-if="call.hits?.length" :size="14" :class="{ open: expanded === call.id }" />
          </button>
          <div v-if="expanded === call.id && call.hits" class="trace-hits">
            <div v-for="hit in call.hits" :key="hit.id">
              <b>{{ hit.id }}</b><span>{{ hit.source }}{{ hit.heading ? ` · ${hit.heading}` : '' }}</span><em>RRF {{ hit.score }}</em>
              <p v-if="hit.text">{{ hit.text.slice(0, 160) }}…</p>
            </div>
          </div>
        </li>
      </TransitionGroup>

      <div v-if="state.thoughts" class="trace-block trace-thoughts">
        <button @click="thoughtsOpen = !thoughtsOpen"><BrainCircuit :size="14" />模型思考过程<ChevronDown :size="14" :class="{ open: thoughtsOpen }" /></button>
        <pre v-show="thoughtsOpen">{{ state.thoughts }}<i v-if="running && !state.review" class="caret"></i></pre>
      </div>

      <div v-if="state.draftChars && !state.review" class="trace-drafting">
        <Loader2 :size="14" class="spin" />正在流式生成结构化评审 · 已接收 {{ state.draftChars }} 字符
      </div>

      <div v-for="(alert, i) in state.alerts" :key="i" class="trace-alert" :class="alert.level">
        <AlertTriangle v-if="alert.level === 'warning'" :size="14" /><ShieldCheck v-else :size="14" />{{ alert.message }}
      </div>
      <div v-if="state.error" class="trace-alert error"><AlertTriangle :size="14" />{{ state.error }}</div>

      <div v-if="state.review" class="trace-result">
        <div class="trace-score">
          <div class="score-ring" :style="ringStyle"><span>{{ state.review.total }}</span><small>综合分</small></div>
          <div class="trace-guard">
            <strong><ShieldCheck :size="15" />可信度护栏</strong>
            <div class="guard-bar"><i :style="{ width: `${verifiedRatio * 100}%` }"></i></div>
            <small>引用核验 {{ guard?.evidenceVerified }}/{{ guard?.evidenceTotal }} 条通过原文回溯{{ guard?.reflected ? ' · 已自动反思修正' : '' }}</small>
            <small v-if="guard?.lowConfidenceDimensions?.length" class="muted">证据不足：{{ guard.lowConfidenceDimensions.join('、') }}</small>
          </div>
        </div>
        <ul class="trace-dims">
          <li v-for="dim in state.review.dimensions" :key="dim.key">
            <span>{{ dim.label }}<small>{{ dim.weight }}%</small></span>
            <div class="dim-bar"><i :style="{ width: `${dim.score}%` }" :class="dim.confidence"></i></div>
            <b>{{ dim.score }}</b>
          </li>
        </ul>
        <h4>证据链</h4>
        <ul class="trace-evidence">
          <li v-for="(item, i) in state.review.evidence" :key="i" :class="{ unverified: !item.verified }">
            <CheckCircle2 v-if="item.verified" :size="14" /><AlertTriangle v-else :size="14" />
            <div><q>{{ item.quote }}</q><small>{{ dimensionLabel[item.dimension] || item.dimension }} · {{ item.source }} · 重合度 {{ Math.round(item.support * 100) }}%</small></div>
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lens-trace { position: absolute; top: 64px; right: 14px; bottom: 14px; z-index: 30; display: flex; flex-direction: column; width: min(400px, calc(100% - 28px)); overflow: hidden; border: 1px solid var(--line, #e3e7ee); border-radius: 18px; background: rgba(255, 255, 255, 0.92); backdrop-filter: blur(18px) saturate(1.4); box-shadow: 0 24px 60px -24px rgba(15, 23, 42, 0.35); animation: trace-in 0.32s cubic-bezier(0.2, 0.8, 0.2, 1); }
@keyframes trace-in { from { opacity: 0; transform: translateX(18px) scale(0.98); } }
.trace-header { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px 10px; }
.trace-title { display: flex; gap: 10px; align-items: center; }
.trace-title strong { display: block; font-size: 14px; color: #0f172a; }
.trace-title small { color: #64748b; font-size: 12px; }
.trace-badge { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 10px; color: #fff; background: linear-gradient(135deg, #6366f1, #06b6d4); }
.trace-badge.live { animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { box-shadow: 0 0 0 6px rgba(99, 102, 241, 0.16); } }
.trace-close { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 8px; color: #64748b; background: transparent; cursor: pointer; }
.trace-close:hover { background: #f1f5f9; }
.trace-stages { display: flex; gap: 4px; margin: 0; padding: 0 16px 12px; list-style: none; border-bottom: 1px solid #eef1f5; }
.trace-stages li { white-space: nowrap; position: relative; display: flex; flex: 1; flex-direction: column; gap: 4px; align-items: center; padding-top: 2px; color: #94a3b8; font-size: 11px; text-align: center; }
.trace-stages li i { width: 14px; height: 14px; border: 2px solid #cbd5e1; border-radius: 50%; }
.trace-stages li.running { color: #4f46e5; font-weight: 600; }
.trace-stages li.done { color: #059669; }
.trace-stages li small { display: none; }
.trace-body { flex: 1; overflow-y: auto; padding: 12px 16px 18px; scroll-behavior: smooth; }
.trace-block { margin-bottom: 12px; }
h4 { display: flex; gap: 6px; align-items: center; margin: 4px 0 8px; color: #334155; font-size: 12px; letter-spacing: 0.02em; }
.trace-plan { margin: 0; padding-left: 18px; color: #475569; font-size: 12.5px; line-height: 1.7; }
.trace-plan em { margin-left: 6px; color: #94a3b8; font-size: 11px; font-style: normal; }
.trace-calls { display: flex; flex-direction: column; gap: 6px; margin: 0 0 12px; padding: 0; list-style: none; }
.trace-call { display: flex; gap: 10px; align-items: flex-start; width: 100%; padding: 9px 10px; border: 1px solid #eef1f5; border-radius: 12px; text-align: left; background: #fff; cursor: pointer; transition: border-color 0.2s, box-shadow 0.2s; }
.trace-call:disabled { cursor: default; }
.trace-call:not(:disabled):hover { border-color: #c7d2fe; box-shadow: 0 4px 14px -8px rgba(79, 70, 229, 0.4); }
.trace-call-icon { display: grid; flex: none; place-items: center; width: 26px; height: 26px; border-radius: 8px; color: #4f46e5; background: #eef2ff; }
.pending .trace-call-icon { animation: pulse 1.2s infinite; }
.failed .trace-call-icon { color: #dc2626; background: #fef2f2; }
.trace-call-main { display: flex; flex: 1; flex-direction: column; min-width: 0; gap: 2px; }
.trace-call-main b { color: #0f172a; font-size: 12.5px; }
.trace-call-main small { overflow: hidden; color: #64748b; font-size: 11.5px; white-space: nowrap; text-overflow: ellipsis; }
.trace-call-main em { color: #059669; font-size: 11.5px; font-style: normal; }
.failed .trace-call-main em { color: #dc2626; }
.trace-call time { color: #94a3b8; font-size: 11px; font-variant-numeric: tabular-nums; }
.trace-call svg.open, .trace-thoughts svg.open { transform: rotate(180deg); }
.trace-hits { margin: 4px 0 2px 36px; padding: 8px 10px; border-radius: 10px; background: #f8fafc; font-size: 11.5px; }
.trace-hits div + div { margin-top: 6px; padding-top: 6px; border-top: 1px dashed #e2e8f0; }
.trace-hits b { margin-right: 6px; color: #4f46e5; }
.trace-hits em { float: right; color: #94a3b8; font-style: normal; }
.trace-hits p { margin: 3px 0 0; color: #475569; line-height: 1.5; }
.trace-thoughts button { display: flex; gap: 6px; align-items: center; padding: 0; border: 0; color: #334155; font-size: 12px; font-weight: 600; background: none; cursor: pointer; }
.trace-thoughts pre { max-height: 160px; margin: 8px 0 0; padding: 10px 12px; overflow: auto; border-left: 2px solid #c7d2fe; border-radius: 0 10px 10px 0; color: #64748b; font: 12px/1.65 inherit; white-space: pre-wrap; background: #f8fafc; }
.caret { display: inline-block; width: 6px; height: 13px; margin-left: 2px; vertical-align: -2px; background: #6366f1; animation: blink 1s steps(2) infinite; }
@keyframes blink { 50% { opacity: 0; } }
.trace-drafting { display: flex; gap: 8px; align-items: center; padding: 9px 12px; border-radius: 10px; color: #4f46e5; font-size: 12px; background: #eef2ff; }
.trace-alert { display: flex; gap: 8px; align-items: flex-start; margin-top: 8px; padding: 9px 12px; border-radius: 10px; font-size: 12px; line-height: 1.5; }
.trace-alert.warning { color: #92400e; background: #fffbeb; }
.trace-alert.info { color: #0369a1; background: #f0f9ff; }
.trace-alert.error { color: #b91c1c; background: #fef2f2; }
.trace-result { margin-top: 12px; animation: trace-in 0.4s ease; }
.trace-score { display: flex; gap: 14px; align-items: center; padding: 12px; border-radius: 14px; background: linear-gradient(135deg, #f5f7ff, #f0fdfa); }
.score-ring { --score: 0deg; position: relative; display: grid; flex: none; place-items: center; width: 76px; height: 76px; border-radius: 50%; background: conic-gradient(#6366f1 var(--score), #e2e8f0 0); transition: --score 1s; }
.score-ring::before { position: absolute; inset: 7px; border-radius: 50%; background: #fff; content: ''; }
.score-ring span, .score-ring small { position: relative; }
.score-ring span { margin-top: 8px; color: #0f172a; font-size: 22px; font-weight: 700; line-height: 1; }
.score-ring small { margin-top: -18px; color: #94a3b8; font-size: 10px; }
.trace-guard { display: flex; flex: 1; flex-direction: column; gap: 5px; font-size: 12px; }
.trace-guard strong { display: flex; gap: 5px; align-items: center; color: #047857; }
.trace-guard small { color: #475569; }
.trace-guard .muted { color: #b45309; }
.guard-bar, .dim-bar { height: 6px; overflow: hidden; border-radius: 99px; background: #e2e8f0; }
.guard-bar i, .dim-bar i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #10b981, #06b6d4); transition: width 0.8s cubic-bezier(0.2, 0.8, 0.2, 1); }
.trace-dims { display: flex; flex-direction: column; gap: 7px; margin: 12px 0; padding: 0; list-style: none; }
.trace-dims li { display: grid; grid-template-columns: 128px 1fr 28px; gap: 8px; align-items: center; font-size: 12px; color: #334155; }
.trace-dims small { margin-left: 4px; color: #94a3b8; }
.trace-dims b { text-align: right; font-variant-numeric: tabular-nums; }
.dim-bar i { background: linear-gradient(90deg, #6366f1, #8b5cf6); }
.dim-bar i.low { background: linear-gradient(90deg, #f59e0b, #fbbf24); }
.trace-evidence { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.trace-evidence li { display: flex; gap: 8px; color: #059669; font-size: 12px; }
.trace-evidence li.unverified { color: #d97706; }
.trace-evidence q { display: block; color: #1e293b; line-height: 1.55; }
.trace-evidence small { color: #94a3b8; }
.shimmer { background: linear-gradient(90deg, #94a3b8 30%, #e2e8f0 50%, #94a3b8 70%) 0 0 / 200% 100%; -webkit-background-clip: text; background-clip: text; color: transparent !important; animation: shimmer 1.4s linear infinite; }
@keyframes shimmer { to { background-position: -200% 0; } }
.spin { animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.trace-item-enter-active { transition: all 0.3s ease; }
.trace-item-enter-from { opacity: 0; transform: translateY(6px); }
@media (max-width: 760px) { .lens-trace { top: auto; left: 8px; right: 8px; bottom: 8px; width: auto; max-height: 70%; } }
@media (prefers-reduced-motion: reduce) { .lens-trace, .trace-result, .spin, .caret, .shimmer, .trace-badge.live { animation: none; } }
</style>
