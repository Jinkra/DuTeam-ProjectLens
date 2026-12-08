/** Agent 轨迹状态与事件归并（纯函数，便于单元测试与多组件复用） */
import type { AgentEvent, ReviewResult, StageName } from './sse'

export interface TraceHit { id: string; source: string; heading?: string; score: number; text?: string }
export interface TraceCall { id: string; name: string; args: Record<string, unknown>; summary?: string; ms?: number; hits?: TraceHit[] }

export interface TraceState {
  stages: Partial<Record<StageName, { status: 'running' | 'done'; detail?: string }>>
  plan: Array<{ goal: string; tools?: string[] }>
  calls: TraceCall[]
  thoughts: string
  draftChars: number
  alerts: Array<{ level: string; message: string }>
  review: ReviewResult | null
  error: string
  startedAt: number
}

export function createTraceState(): TraceState {
  return { stages: {}, plan: [], calls: [], thoughts: '', draftChars: 0, alerts: [], review: null, error: '', startedAt: Date.now() }
}

export function reduceTrace(state: TraceState, event: AgentEvent): void {
  switch (event.type) {
    case 'stage': state.stages[event.stage] = { status: event.status, detail: event.detail }; break
    case 'plan': state.plan = event.steps; break
    case 'tool_call': state.calls.push({ id: event.id, name: event.name, args: event.args }); break
    case 'tool_result': {
      const call = state.calls.find((item) => item.id === event.id)
      if (call) Object.assign(call, { summary: event.summary, ms: event.ms, hits: event.data as TraceHit[] | undefined })
      break
    }
    case 'thought': state.thoughts = (state.thoughts + event.text).slice(-3000); break
    case 'draft': state.draftChars += event.text.length; break
    case 'draft_reset': state.draftChars = 0; break
    case 'guard': state.alerts.push({ level: event.level, message: event.message }); break
    case 'review': state.review = event.review; break
    case 'error': state.error = event.message; break
    default: break
  }
}
