/// <reference types="vite/client" />
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}
declare module '../api' {
  export const API_BASE: string
  export function api<T = unknown>(path: string, options?: RequestInit): Promise<T>
}
