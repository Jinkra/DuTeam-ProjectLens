/**
 * 基于 fetch + ReadableStream 的 SSE 客户端。
 * 原生 EventSource 只支持 GET 且无法携带 Authorization 头，因此这里手动解析 `data:` 帧。
 */
import { API_BASE } from '../api'

export type StageName = 'index' | 'plan' | 'act' | 'synthesize' | 'verify' | 'reflect'

export interface EvidenceItem {
  dimension: string
  quote: string
  source: string
  chunkId: string | null
  support: number
  verified: boolean
}

export interface ReviewResult {
  total: number
  summary: string
  dimensions: Array<{ key: string; label: string; weight: number; score: number; rationale?: string; confidence?: 'high' | 'medium' | 'low' }>
  findings: Array<{ level: string; title: string; evidence: string; action: string }>
  evidence: EvidenceItem[]
  nextSteps: string[]
  mode: string
  guard?: { evidenceTotal: number; evidenceVerified: number; hallucinationRate: number; injectionHits: string[]; reflected?: boolean; lowConfidenceDimensions: string[] }
  agent?: { mode: string; plan: Array<{ goal: string; tools?: string[] }>; toolCalls: Array<{ tool: string; summary: string }>; knowledge?: { chunks: number; sources: string[]; vectorMode: string }; durationMs?: number; model?: string }
}

export type AgentEvent =
  | { type: 'stage'; stage: StageName; status: 'running' | 'done'; detail?: string }
  | { type: 'plan'; steps: Array<{ goal: string; tools?: string[] }> }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; summary: string; ms: number; data?: unknown }
  | { type: 'thought' | 'draft' | 'token'; text: string }
  | { type: 'draft_reset' }
  | { type: 'guard'; level: 'info' | 'warning'; message: string }
  | { type: 'retrieval'; hits: Array<{ id: string; source: string; heading?: string; score: number }> }
  | { type: 'review'; review: ReviewResult }
  | { type: 'final'; answer: Record<string, unknown> }
  | { type: 'project'; project: Record<string, unknown> }
  | { type: 'error'; message: string }
  | { type: 'done' }

export async function streamPost(
  path: string,
  body: unknown,
  onEvent: (event: AgentEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const token = localStorage.getItem('projectlens_token')
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.message || `请求失败（${response.status}）`)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const frames = buffer.split('\n\n')
    buffer = frames.pop() ?? ''
    for (const frame of frames) {
      const data = frame.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
      if (!data) continue
      try {
        onEvent(JSON.parse(data) as AgentEvent)
      } catch {
        /* 忽略不完整帧 */
      }
    }
  }
}
