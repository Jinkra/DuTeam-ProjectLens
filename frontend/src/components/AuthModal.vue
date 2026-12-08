<script setup>
import { reactive, ref, watch } from 'vue'
import { ArrowRight, Check, Eye, EyeOff, LoaderCircle, X } from 'lucide-vue-next'
import { api } from '../api'
import { captchaRequestHeaders, refreshAliyunCaptcha, verifyWithAliyunCaptcha } from '../aliyunCaptcha'
const props = defineProps({ initialMode: { type: String, default: 'login' } })
const emit = defineEmits(['close', 'authenticated'])
const mode = ref(props.initialMode)
const form = reactive({ name: '', email: '', password: '' })
const loading = ref(false); const error = ref(''); const showPassword = ref(false)
const perks = ['六维评分对齐竞赛标准', '每条证据可回溯原文', '工作流、评审、答辩一站完成']
function switchMode(next) { mode.value = next; error.value = '' }
watch(() => props.initialMode, (value) => { mode.value = value })
async function submit() {
  loading.value = true; error.value = ''
  try {
    const captchaVerifyParam = await verifyWithAliyunCaptcha()
    const data = await api(mode.value === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', headers: captchaRequestHeaders(captchaVerifyParam), body: JSON.stringify(form) })
    emit('authenticated', data)
  } catch (e) { error.value = e.message } finally { refreshAliyunCaptcha(); loading.value = false }
}
</script>
<template>
  <div class="modal-backdrop auth-backdrop" @click.self="$emit('close')">
    <div class="auth-split">
      <aside class="auth-side">
        <div class="auth-brand"><span><img src="/brand/brand-mark.png" alt="" /></span>ProjectLens</div>
        <h3>每一分，<br />都有证据可查。</h3>
        <ul><li v-for="perk in perks" :key="perk"><Check :size="14" />{{ perk }}</li></ul>
        <div class="auth-side-card"><small>本次评审</small><strong>83<em>/100</em></strong><span>引用核验 5/6 · 拦截 1 条编造引用</span></div>
      </aside>
      <form class="auth-dialog" @submit.prevent="submit">
        <button type="button" class="icon-button close-button" title="关闭" @click="$emit('close')"><X :size="20" /></button>
        <div class="auth-tabs" role="tablist"><button type="button" :class="{ active: mode === 'login' }" @click="switchMode('login')">登录</button><button type="button" :class="{ active: mode === 'register' }" @click="switchMode('register')">注册</button><i :class="mode"></i></div>
        <div class="auth-heading"><h2>{{ mode === 'login' ? '欢迎回来' : '创建你的项目空间' }}</h2><p>{{ mode === 'login' ? '继续管理项目评审与自动化流程。' : '免费创建账号，无需绑定支付方式。' }}</p></div>
        <label v-if="mode === 'register'">姓名<input v-model="form.name" required placeholder="你的姓名" autocomplete="name" /></label>
        <label v-if="mode === 'login'">用户名或邮箱<input v-model.trim="form.email" type="text" required autocomplete="username" placeholder="请输入用户名或邮箱" /></label>
        <label v-else>邮箱<input v-model.trim="form.email" type="email" required autocomplete="email" placeholder="name@example.com" /></label>
        <label>密码<span class="auth-password"><input v-model="form.password" :type="showPassword ? 'text' : 'password'" required minlength="6" placeholder="至少6位" :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" /><button type="button" :title="showPassword ? '隐藏密码' : '显示密码'" @click="showPassword = !showPassword"><EyeOff v-if="showPassword" :size="16" /><Eye v-else :size="16" /></button></span></label>
        <p v-if="error" class="error-message">{{ error }}</p>
        <button class="button button-primary button-wide auth-submit" :disabled="loading"><LoaderCircle v-if="loading" class="spin" :size="17" />{{ loading ? '处理中...' : mode === 'login' ? '登录' : '免费注册' }}<ArrowRight v-if="!loading" :size="17" /></button>
        <p class="auth-terms">{{ mode === 'login' ? '登录即表示同意服务条款与隐私政策' : '注册即表示同意服务条款与隐私政策' }}</p>
      </form>
    </div>
  </div>
</template>

<style scoped>
.auth-backdrop { backdrop-filter: blur(6px); background: rgba(12, 15, 29, 0.5) !important; }
.auth-split { display: grid; grid-template-columns: 340px 420px; overflow: hidden; border-radius: 24px; background: #fff; box-shadow: 0 40px 100px -30px rgba(12, 15, 29, 0.6); animation: auth-in 0.3s var(--ease); }
@keyframes auth-in { from { opacity: 0; transform: translateY(12px) scale(0.98); } }
.auth-side { position: relative; display: flex; flex-direction: column; gap: 18px; padding: 30px; color: #fff; background: radial-gradient(90% 60% at 100% 0%, rgba(14, 165, 183, 0.55), transparent 60%), linear-gradient(160deg, #1b1d4a, #3d37c2 70%, #5b5cf0); }
.auth-side .auth-brand { display: flex; gap: 9px; align-items: center; font-weight: 700; }
.auth-side .auth-brand span { display: grid; width: 32px; height: 32px; place-items: center; overflow: hidden; border-radius: 9px; background: rgba(255, 255, 255, 0.16); }
.auth-side .auth-brand img { width: 100%; }
.auth-side h3 { margin: 18px 0 0; font-size: 30px; line-height: 1.2; letter-spacing: -0.03em; }
.auth-side ul { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; color: rgba(255, 255, 255, 0.82); font-size: 13.5px; }
.auth-side li { display: flex; gap: 8px; align-items: center; }
.auth-side li svg { flex: none; padding: 2px; border-radius: 50%; color: #1b1d4a; background: #a7f3d0; }
.auth-side-card { display: grid; gap: 4px; margin-top: auto; padding: 16px; border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 16px; background: rgba(255, 255, 255, 0.08); backdrop-filter: blur(8px); }
.auth-side-card small { color: rgba(255, 255, 255, 0.6); font-size: 12px; }
.auth-side-card strong { font-size: 34px; font-weight: 800; }
.auth-side-card em { margin-left: 4px; color: rgba(255, 255, 255, 0.5); font-size: 14px; font-style: normal; }
.auth-side-card span { color: #a7f3d0; font-size: 12px; }
.auth-dialog { position: relative; display: grid; gap: 14px; align-content: start; width: auto !important; max-width: none !important; margin: 0 !important; padding: 30px !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; }
.auth-tabs { position: relative; display: grid; grid-template-columns: 1fr 1fr; width: 200px; padding: 4px; border-radius: 12px; background: var(--canvas); }
.auth-tabs button { position: relative; z-index: 1; padding: 7px 0; border: 0; color: var(--muted); font-weight: 650; background: none; cursor: pointer; transition: color 0.2s; }
.auth-tabs button.active { color: var(--ink); }
.auth-tabs i { position: absolute; top: 4px; bottom: 4px; left: 4px; width: calc(50% - 4px); border-radius: 9px; background: #fff; box-shadow: var(--shadow-sm); transition: transform 0.28s var(--ease); }
.auth-tabs i.register { transform: translateX(100%); }
.auth-heading h2 { margin: 6px 0 4px; font-size: 24px; letter-spacing: -0.02em; }
.auth-heading p { margin: 0; color: var(--muted); font-size: 13.5px; }
.auth-dialog label { display: grid; gap: 6px; color: var(--ink-2); font-size: 13px; font-weight: 600; }
.auth-dialog input { height: 44px; padding: 0 14px; border: 1px solid var(--line-strong); border-radius: 11px; font-size: 14px; background: #fff; }
.auth-password { position: relative; display: block; }
.auth-password input { width: 100%; padding-right: 44px; }
.auth-password button { position: absolute; top: 50%; right: 8px; display: grid; width: 30px; height: 30px; place-items: center; border: 0; border-radius: 8px; color: var(--subtle); background: none; transform: translateY(-50%); cursor: pointer; }
.auth-password button:hover { color: var(--ink); background: var(--canvas); }
.auth-submit { justify-content: center; height: 46px; margin-top: 4px; }
.auth-terms { margin: 0; color: var(--subtle); font-size: 12px; text-align: center; }
.close-button { position: absolute; top: 16px; right: 16px; }
@media (max-width: 820px) { .auth-split { grid-template-columns: min(420px, calc(100vw - 32px)); } .auth-side { display: none; } }
</style>
