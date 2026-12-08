<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { ArrowLeft, Check, ChevronDown, CreditCard, Crown, LogIn, Minus, Sparkles, Users, X } from 'lucide-vue-next'
import PixelCard from './PixelCard.vue'
import SiteFooter from './SiteFooter.vue'
import { api } from '../api'

const props = defineProps({ user: Object })
const emit = defineEmits(['navigate', 'logout', 'auth'])
const membership = ref(null)
const loading = ref(false)
const message = ref('')
const selectedPlan = ref(null)
const billing = ref('monthly')
const plans = [
  { id: 'free', name: 'Free', monthly: 0, yearly: 0, icon: Sparkles, note: '适合体验与轻量课程项目', limits: '5 / 15 / 100', colors: ['#dce9e8', '#b9d5d2', '#6fa9a4'], features: ['基础项目评审', '可视化工作流体验', 'PDF评审报告', '本地项目数据管理'] },
  { id: 'pro', name: 'Pro', monthly: 39, yearly: 29, icon: Crown, note: '适合高频参赛与个人创作', limits: '40 / 150 / 2,000', colors: ['#dfe4ff', '#b8c4ff', '#667be5'], featured: true, features: ['完整Agent工作流', '深度推理3x模式', '知识库与证据链', '高额度PDF报告导出'] },
  { id: 'team', name: 'Team', monthly: 99, yearly: 79, icon: Users, note: '适合团队、实验室与课程班', limits: '120 / 500 / 10,000', colors: ['#e6e0f5', '#cabde9', '#8875be'], features: ['团队共享工作空间', '成员与权限管理', '统一用量管理', '优先模型调用队列'] },
]
const compareRows = [
  { label: '4小时 / 24小时 / 周期额度', values: ['5 / 15 / 100', '40 / 150 / 2,000', '120 / 500 / 10,000'] },
  { label: '评审 Agent（工具调用 + 引用核验）', values: [true, true, true] },
  { label: '深度推理 3x 模式', values: [false, true, true] },
  { label: '多模态截图评审', values: [false, true, true] },
  { label: '知识库与证据链导出', values: ['基础', true, true] },
  { label: '团队共享空间与成员管理', values: [false, false, true] },
  { label: '优先模型调用队列', values: [false, false, true] },
]
const faqs = [
  { q: '用量是怎么计算的？', a: '每次 AI 评审、项目助手对话和工作流运行计 1 次，推理等级越高倍率越高（快速 1x、标准 2x、深度 3x）。4 小时、24 小时和周期三个窗口同时生效。' },
  { q: '额度用完了会怎样？', a: '达到任一窗口上限后，新的 AI 任务会暂停，已有数据不受影响；窗口滚动释放或升级套餐后即可继续使用。' },
  { q: '可以随时取消吗？', a: '可以。取消后当前周期内的权益保留到期末，之后自动回到 Free 方案，项目数据不会丢失。' },
  { q: '现在可以付款吗？', a: '支付功能尚未开放，点击购买不会产生任何扣款。如需体验更高额度，可联系管理员在后台调整。' },
]
const openFaq = ref(0)
const planName = computed(() => plans.find((plan) => plan.id === membership.value?.plan)?.name || 'Free')

async function loadMembership() {
  if (!props.user) { membership.value = null; return }
  loading.value = true
  try { membership.value = await api('/subscription') } finally { loading.value = false }
}
function choosePlan(plan) {
  message.value = ''
  if (!props.user) { emit('auth', 'login'); return }
  if (membership.value?.plan === plan.id) return
  selectedPlan.value = plan
}
function confirmPayment() {
  selectedPlan.value = null
  message.value = '会员支付功能暂未开放，当前不会产生任何扣款。'
}
const priceText = (plan) => plan[billing.value] === 0 ? '¥0' : `¥${plan[billing.value]}`
watch(() => props.user, loadMembership)
onMounted(loadMembership)
</script>

<template>
  <div class="membership-shell">
    <header class="membership-nav shell-width">
      <button class="portal-logo" @click="$emit('navigate', 'portal')"><span><img src="/brand/brand-mark.png" alt="" /></span><strong>ProjectLens</strong><small>会员中心</small></button>
      <div class="membership-nav-actions"><button class="button button-ghost" @click="$emit('navigate', 'portal')"><ArrowLeft :size="16" />返回首页</button><template v-if="!user"><button class="button button-primary" @click="$emit('auth', 'login')"><LogIn :size="16" />登录后购买</button></template><template v-else><span>{{ user.name }} · {{ planName }}</span><button class="button button-ghost" @click="$emit('logout')">退出登录</button></template></div>
    </header>

    <main class="membership-page">
      <section class="membership-intro"><p class="kicker">MEMBERSHIP</p><h1>选择与你的项目节奏匹配的额度</h1><p>所有注册用户默认使用Free会员。套餐额度同时受4小时、24小时与当前周期三档限制。</p></section>
      <section class="plan-section"><div class="section-title plan-title-row"><div><p class="kicker">AVAILABLE PLANS</p><h2>会员套餐</h2></div><div class="light-billing-toggle"><button :class="{ active: billing === 'monthly' }" @click="billing = 'monthly'">月付</button><button :class="{ active: billing === 'yearly' }" @click="billing = 'yearly'">年付<span>省24%</span></button></div></div><p v-if="message" class="member-message"><Check :size="16" />{{ message }}</p><div class="member-plan-grid premium-plan-grid"><PixelCard v-for="(plan, index) in plans" :key="plan.id" :colors="plan.colors" :glow-color="plan.colors[2]" :intro-delay="index * 120" :class="{ active: membership?.plan === plan.id, featured: plan.featured }"><div class="commercial-plan-card"><span v-if="plan.featured" class="plan-recommended">最受欢迎</span><div class="commercial-plan-head"><span><component :is="plan.icon" :size="21" /></span><div><h3>{{ plan.name }}</h3><p>{{ plan.note }}</p></div></div><div class="commercial-price"><strong>{{ priceText(plan) }}</strong><span v-if="plan.monthly">/月</span></div><p class="billing-caption">{{ billing === 'yearly' && plan.yearly ? '按年订阅，价格已折算为每月' : plan.id === 'free' ? '永久免费使用' : '按月订阅，随时取消' }}</p><div class="plan-limit"><small>4h / 24h / 周期额度</small><b>{{ plan.limits }}</b></div><ul><li v-for="feature in plan.features" :key="feature"><Check :size="15" />{{ feature }}</li></ul><button class="button button-wide" :class="membership?.plan === plan.id ? 'button-ghost' : 'button-primary'" :disabled="membership?.plan === plan.id" @click.stop="choosePlan(plan)">{{ membership?.plan === plan.id ? '当前套餐' : user ? `选择${plan.name}` : '登录后购买' }}</button></div></PixelCard></div></section>
      <section class="plan-compare"><div class="section-title"><p class="kicker">COMPARE</p><h2>方案权益对比</h2></div><div class="plan-compare-table" role="table"><div class="plan-compare-row head" role="row"><span>权益</span><span v-for="plan in plans" :key="plan.id" :class="{ featured: plan.featured }">{{ plan.name }}</span></div><div v-for="row in compareRows" :key="row.label" class="plan-compare-row" role="row"><span>{{ row.label }}</span><span v-for="(value, index) in row.values" :key="index" :class="{ featured: plans[index].featured }"><Check v-if="value === true" :size="16" class="yes" /><Minus v-else-if="value === false" :size="16" class="no" /><template v-else>{{ value }}</template></span></div></div></section>
      <section class="plan-faq"><div class="section-title"><p class="kicker">FAQ</p><h2>常见问题</h2></div><div class="plan-faq-list"><article v-for="(item, index) in faqs" :key="item.q" :class="{ open: openFaq === index }"><button :aria-expanded="openFaq === index" @click="openFaq = openFaq === index ? -1 : index">{{ item.q }}<ChevronDown :size="18" /></button><div><p>{{ item.a }}</p></div></article></div></section>
    </main>
    <SiteFooter />

    <div v-if="selectedPlan" class="modal-backdrop" @click.self="selectedPlan = null"><section class="payment-dialog"><button class="icon-button close-button" title="关闭" @click="selectedPlan = null"><X :size="17" /></button><span class="payment-icon"><CreditCard :size="24" /></span><p class="kicker">ORDER CONFIRMATION</p><h2>确认购买{{ selectedPlan.name }}</h2><div class="payment-summary"><span>套餐</span><strong>{{ selectedPlan.name }}</strong><span>计费周期</span><strong>{{ billing === 'yearly' ? '年付' : '月付' }}</strong><span>支付金额</span><strong>{{ priceText(selectedPlan) }}/月</strong></div><p>支付功能暂未开放，当前操作不会产生扣款。</p><button class="button button-primary button-wide" @click="confirmPayment">确认付款</button></section></div>
  </div>
</template>
