/** 轻量全局通知：任何组件调用 toast.success/error/info，由 ToastHost 统一渲染 */
import { reactive } from 'vue'

export type ToastKind = 'success' | 'error' | 'info' | 'loading'
export interface ToastItem { id: number; kind: ToastKind; title: string; detail?: string; action?: { label: string; run: () => void } }

export const toasts = reactive<ToastItem[]>([])
let seed = 0

function push(kind: ToastKind, title: string, detail?: string, options: { duration?: number; action?: ToastItem['action'] } = {}) {
  const id = ++seed
  toasts.push({ id, kind, title, detail, action: options.action })
  if (toasts.length > 4) toasts.shift()
  const duration = options.duration ?? (kind === 'error' ? 6000 : kind === 'loading' ? 0 : 3200)
  if (duration) setTimeout(() => dismiss(id), duration)
  return id
}

export function dismiss(id: number) {
  const index = toasts.findIndex((item) => item.id === id)
  if (index >= 0) toasts.splice(index, 1)
}

export const toast = {
  success: (title: string, detail?: string, options?: Parameters<typeof push>[3]) => push('success', title, detail, options),
  error: (title: string, detail?: string, options?: Parameters<typeof push>[3]) => push('error', title, detail, options),
  info: (title: string, detail?: string, options?: Parameters<typeof push>[3]) => push('info', title, detail, options),
  loading: (title: string, detail?: string) => push('loading', title, detail, { duration: 0 }),
  dismiss,
}
