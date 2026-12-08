<script setup lang="ts">
/** 门户页「AI 引擎」板块：展示评审 Agent 的执行流水线与六项核心 AI 能力 */
import { BrainCircuit, Database, Image, Mic, Plug, ShieldCheck } from 'lucide-vue-next'

const pipeline = [
  { step: '01', title: '构建知识库', text: '结构感知切块，BM25 + 向量双路索引' },
  { step: '02', title: 'Agent 规划', text: '模型先产出结构化评审计划' },
  { step: '03', title: '自主调用工具', text: '检索材料、核查仓库、访问演示、看截图' },
  { step: '04', title: '流式生成', text: '逐字推送，结构化 JSON 评审' },
  { step: '05', title: '护栏校验', text: '引用回溯原文，幻觉过高自动反思' },
]

const abilities = [
  { icon: BrainCircuit, title: 'ReAct 评审 Agent', text: 'Function Calling 驱动多轮工具调用，最多 10 轮自主决策；模型不支持工具时自动降级为固定工作流。' },
  { icon: Database, title: '混合检索 RAG', text: '中英混排分词 + BM25 + 稠密向量，RRF 融合排序，并按评分维度扩展查询，每条证据带片段编号。' },
  { icon: ShieldCheck, title: '可信度护栏', text: '提示词注入检测与数据隔离、引用原文回溯核验、分数服务端重算、敏感信息脱敏。' },
  { icon: Image, title: '多模态评审', text: '上传界面截图，视觉模型评价视觉层次与交互可用性，作为用户体验维度的证据。' },
  { icon: Mic, title: '语音交互', text: '项目助手支持语音提问与回答朗读，基于 Web Speech API 在浏览器端完成。' },
  { icon: Plug, title: 'MCP 开放集成', text: '评审能力以 MCP Server 暴露，Claude、Cursor 等 AI 客户端可直接调用评审与检索。' },
]
</script>

<template>
  <section id="ai-engine" class="ai-engine">
    <div class="shell-width">
      <div class="section-heading">
        <div>
          <p class="kicker">AI ENGINE</p>
          <h2>每一个分数，都能追溯到原文</h2>
        </div>
        <p>ProjectLens 的评审由一个会规划、会用工具、会自我校验的 Agent 完成，而不是一次性把材料丢给大模型。</p>
      </div>
      <ol class="engine-pipeline" aria-label="评审 Agent 执行流水线">
        <li v-for="item in pipeline" :key="item.step">
          <b>{{ item.step }}</b>
          <strong>{{ item.title }}</strong>
          <span>{{ item.text }}</span>
        </li>
      </ol>
      <div class="engine-grid">
        <article v-for="item in abilities" :key="item.title">
          <i><component :is="item.icon" :size="20" /></i>
          <h3>{{ item.title }}</h3>
          <p>{{ item.text }}</p>
        </article>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ai-engine { padding: 96px 0; background: radial-gradient(1200px 400px at 80% 0%, rgba(79, 107, 255, 0.08), transparent 70%), #fbfcff; border-block: 1px solid var(--line); }
.engine-pipeline { position: relative; display: grid; grid-template-columns: repeat(5, 1fr); gap: 14px; margin: 40px 0 28px; padding: 0; list-style: none; counter-reset: step; }
.engine-pipeline::before { position: absolute; top: 22px; left: 6%; right: 6%; height: 2px; background: linear-gradient(90deg, var(--blue), var(--teal)); opacity: 0.35; content: ''; }
.engine-pipeline li { position: relative; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; padding: 0 4px; }
.engine-pipeline b { display: grid; place-items: center; width: 44px; height: 44px; margin-bottom: 8px; border: 1px solid #dfe5ff; border-radius: 14px; color: var(--blue); font: 700 13px/1 Consolas, monospace; background: #fff; box-shadow: 0 8px 20px -12px rgba(79, 107, 255, 0.6); transition: transform 0.25s; }
.engine-pipeline li:hover b { transform: translateY(-3px); }
.engine-pipeline strong { color: var(--ink); font-size: 15px; }
.engine-pipeline span { color: var(--muted); font-size: 13px; line-height: 1.6; }
.engine-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
.engine-grid article { padding: 22px; border: 1px solid var(--line); border-radius: 14px; background: #fff; transition: transform 0.25s, box-shadow 0.25s, border-color 0.25s; }
.engine-grid article:hover { border-color: #cdd6ff; box-shadow: 0 18px 40px -24px rgba(30, 39, 65, 0.35); transform: translateY(-2px); }
.engine-grid i { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 11px; color: var(--blue); background: #eef1ff; }
.engine-grid article:nth-child(3n + 2) i { color: var(--teal); background: #e7f7f4; }
.engine-grid article:nth-child(3n) i { color: var(--violet); background: #f1edfd; }
.engine-grid h3 { margin: 16px 0 8px; color: var(--ink); font-size: 16px; }
.engine-grid p { margin: 0; color: var(--muted); font-size: 13.5px; line-height: 1.75; }
@media (max-width: 960px) {
  .engine-pipeline { grid-template-columns: 1fr; gap: 18px; }
  .engine-pipeline::before { top: 0; bottom: 0; left: 21px; right: auto; width: 2px; height: auto; background: linear-gradient(180deg, var(--blue), var(--teal)); }
  .engine-pipeline li { display: grid; grid-template-columns: 44px 1fr; column-gap: 14px; }
  .engine-pipeline b { grid-row: span 2; margin: 0; }
  .engine-grid { grid-template-columns: 1fr; }
  .ai-engine { padding: 64px 0; }
}
@media (prefers-reduced-motion: reduce) { .engine-grid article, .engine-pipeline b { transition: none; } }
</style>
