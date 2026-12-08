<script setup lang="ts">
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-vue-next'
import { dismiss, toasts } from '../lib/toast'
const icons = { success: CheckCircle2, error: AlertCircle, info: Info, loading: Loader2 }
</script>

<template>
  <div class="toast-host" role="region" aria-label="通知" aria-live="polite">
    <TransitionGroup name="toast">
      <div v-for="item in toasts" :key="item.id" class="toast" :class="item.kind">
        <component :is="icons[item.kind]" :size="18" :class="{ spin: item.kind === 'loading' }" />
        <div class="toast-body">
          <strong>{{ item.title }}</strong>
          <p v-if="item.detail">{{ item.detail }}</p>
        </div>
        <button v-if="item.action" class="toast-action" @click="item.action.run(); dismiss(item.id)">{{ item.action.label }}</button>
        <button class="toast-close" aria-label="关闭通知" @click="dismiss(item.id)"><X :size="14" /></button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-host { position: fixed; right: 20px; bottom: 20px; z-index: 1000; display: flex; flex-direction: column; gap: 10px; width: min(380px, calc(100vw - 32px)); pointer-events: none; }
.toast { display: flex; gap: 12px; align-items: flex-start; padding: 13px 14px; border: 1px solid var(--line); border-radius: 14px; color: var(--ink); background: rgba(255, 255, 255, 0.94); backdrop-filter: blur(16px); box-shadow: var(--shadow-lg); pointer-events: auto; }
.toast > svg { flex: none; margin-top: 1px; }
.toast.success > svg { color: #10a98f; }
.toast.error > svg { color: #e5484d; }
.toast.info > svg, .toast.loading > svg { color: var(--brand-500); }
.toast-body { flex: 1; min-width: 0; }
.toast-body strong { display: block; font-size: 14px; font-weight: 650; }
.toast-body p { margin: 3px 0 0; color: var(--muted); font-size: 12.5px; line-height: 1.5; overflow-wrap: anywhere; }
.toast-action { flex: none; padding: 4px 10px; border: 0; border-radius: 8px; color: var(--brand-600); font-size: 12.5px; font-weight: 650; background: var(--brand-50); cursor: pointer; }
.toast-close { display: grid; flex: none; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px; color: var(--subtle); background: none; cursor: pointer; }
.toast-close:hover { color: var(--ink); background: #f1f2f7; }
.spin { animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.toast-enter-active, .toast-leave-active { transition: all 0.32s var(--ease); }
.toast-enter-from { opacity: 0; transform: translateY(12px) scale(0.97); }
.toast-leave-to { opacity: 0; transform: translateX(24px); }
.toast-leave-active { position: absolute; width: 100%; }
</style>
