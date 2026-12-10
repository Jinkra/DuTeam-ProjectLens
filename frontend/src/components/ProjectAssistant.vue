<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import {
  Copy,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  FileText,
  Gauge,
  PanelRight,
  Terminal,
  Workflow,
  Lightbulb,
  MessageSquareText,
  Mic,
  MicOff,
  Volume2,
  Paperclip,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from "lucide-vue-next";
import { streamPost } from "../lib/sse";
import { toast } from "../lib/toast";
import DOMPurify from "dompurify";
import { marked } from "marked";
import ProjectContextBar from "./ProjectContextBar.vue";

const props = defineProps({ user: Object, project: Object });
defineEmits(["navigate"]);

marked.setOptions({ gfm: true, breaks: true });
function renderMarkdown(content) {
  return DOMPurify.sanitize(marked.parse(String(content || "")));
}

const chatKey = computed(
  () =>
    `projectlens_${props.user?.id || props.user?.email || "anonymous"}_${props.project?.id || "default"}_assistant_chat`,
);
const initialMessage = {
  id: "welcome",
  role: "assistant",
  content: `我是Duts项目助手。我已经连接「${props.project?.name || "当前项目"}」，可以基于项目简介、材料索引和工作流配置协助分析、改进与准备答辩。`,
  citations: [],
};
const messages = ref(loadMessages());
const input = ref("");
const sending = ref(false);
const thinkingOpen = ref(true);
const chatBody = ref(null);
const fileInput = ref(null);
const error = ref("");
const attachments = ref([]);
const mode = ref("项目问答");
const effort = ref("快速响应");
const providerId = ref("deepseek");
const menu = ref("");
const contextOpen = ref(true);
const sourceList = computed(() => [
  { icon: FileText, title: "项目简介", detail: "名称、方向、状态和描述", ok: true },
  { icon: Paperclip, title: "项目材料", detail: projectContext.value.materials.length ? `${projectContext.value.materials.length} 个文件已索引` : "暂未上传材料", ok: projectContext.value.materials.length > 0 },
  { icon: Workflow, title: "工作流配置", detail: projectContext.value.workflowNodes.length ? `${projectContext.value.workflowNodes.length} 个节点` : "使用默认项目上下文", ok: projectContext.value.workflowNodes.length > 0 },
  { icon: Gauge, title: "评审报告", detail: projectContext.value.workflowReport ? `${projectContext.value.workflowReport.total} 分 · 已同步` : "运行工作流后自动同步", ok: Boolean(projectContext.value.workflowReport) },
]);
const elapsed = ref(0);
let requestController = null;
// 附件正文（文本类文件在浏览器端读取后参与 RAG 检索）
const attachedDocs = ref([]);
const retrievalHits = ref([]);
const streamingId = ref(null);
// 语音交互（Web Speech API）：语音输入 + 回答朗读
const SpeechRecognition = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);
const voiceSupported = Boolean(SpeechRecognition);
const listening = ref(false);
const speakingId = ref(null);
let recognition = null;
let elapsedTimer = null;

const quickPrompts = [
  { icon: FileText, text: "总结最近一次工作流分析报告" },
  { icon: Lightbulb, text: "找出当前项目最需要改进的三点" },
  { icon: MessageSquareText, text: "模拟评委追问并组织回答" },
];
const modes = ["项目问答", "材料分析", "答辩准备"];
const efforts = [
  { name: "快速响应", multiplier: 1, description: "优先速度，适合简单问答" },
  { name: "标准推理", multiplier: 2, description: "平衡速度与分析深度" },
  { name: "深度分析", multiplier: 3, description: "完整核验材料与项目证据" },
];
const currentEffort = computed(
  () => efforts.find((item) => item.name === effort.value) || efforts[0],
);
const projectContext = computed(() => {
  try {
    const raw = localStorage.getItem(
      `projectlens_${props.user?.id || props.user?.email || "anonymous"}_${props.project?.id || "default"}_workflow`,
    );
    const workflow = raw ? JSON.parse(raw) : null;
    const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
    const materials = nodes.flatMap((node) => [
      ...(node.data?.config?.files || []),
      ...(node.data?.config?.folderFiles || []),
    ]);
    return {
      materials: [
        ...materials.map((item) => typeof item === "string" ? item : { name: item.name, content: item.content || "" }),
        ...attachments.value.map((name) => ({ name, content: attachedDocs.value.find((doc) => doc.name === name)?.content || "" })),
      ].filter((item, index, list) => list.findIndex((entry) => (typeof entry === 'string' ? entry : entry.name) === (typeof item === 'string' ? item : item.name)) === index),
      workflowNodes: nodes.map(
        (node) =>
          `${node.data?.label || node.id}：${node.data?.description || ""}`,
      ),
      workflowReport: workflow?.latestReport || null,
    };
  } catch {
    return {
      materials: [...attachments.value],
      workflowNodes: [],
      workflowReport: null,
    };
  }
});
const contextCount = computed(
  () =>
    1 +
    projectContext.value.materials.length +
    projectContext.value.workflowNodes.length +
    (projectContext.value.workflowReport ? 1 : 0),
);
const thinkingSteps = computed(() => retrievalHits.value.length ? [
  "读取项目概况与当前问题",
  `RAG混合检索命中${retrievalHits.value.length}个片段：${retrievalHits.value.slice(0, 3).map((hit) => `${hit.id}·${hit.source}`).join("、")}`,
  "基于检索片段流式生成回答",
] : [
  "读取项目概况与当前问题",
  projectContext.value.materials.length
    ? `检索${projectContext.value.materials.length}项材料索引`
    : "检查项目材料索引",
  projectContext.value.workflowReport
    ? "读取工作流分析报告与评分结论"
    : effort.value === "深度分析"
      ? "交叉核验工作流与评审证据"
      : "组织项目针对性回答",
]);

function loadMessages() {
  try {
    const saved = JSON.parse(localStorage.getItem(chatKey.value) || "[]");
    return Array.isArray(saved) && saved.length ? saved : [initialMessage];
  } catch {
    return [initialMessage];
  }
}
function persist() {
  localStorage.setItem(
    chatKey.value,
    JSON.stringify(messages.value.slice(-40)),
  );
}
async function scrollToBottom() {
  await nextTick();
  chatBody.value?.scrollTo({
    top: chatBody.value.scrollHeight,
    behavior: "smooth",
  });
}
function startTimer() {
  elapsed.value = 0;
  window.clearInterval(elapsedTimer);
  const startedAt = performance.now();
  elapsedTimer = window.setInterval(() => {
    elapsed.value = (performance.now() - startedAt) / 1000;
  }, 100);
}
function stopTimer() {
  window.clearInterval(elapsedTimer);
  elapsedTimer = null;
}
function formatElapsed(value) {
  return `${value.toFixed(1)}s`;
}
async function sendMessage(text = input.value) {
  const question = text.trim();
  if (!question || sending.value) return;
  error.value = "";
  messages.value.push({
    id: `user-${Date.now()}`,
    role: "user",
    content: question,
    attachments: [...attachments.value],
  });
  input.value = "";
  attachments.value = [];
  menu.value = "";
  persist();
  scrollToBottom();
  sending.value = true;
  thinkingOpen.value = true;
  startTimer();
  requestController = new AbortController();
  retrievalHits.value = [];
  const assistantMessage = { id: `assistant-${Date.now()}`, role: "assistant", content: "", citations: [], streaming: true };
  let added = false;
  try {
    await streamPost(
      "/assistant/stream",
      {
        project: props.project,
        question,
        messages: messages.value.slice(0, -1),
        context: projectContext.value,
        preferences: { mode: mode.value, effort: effort.value },
        providerId: providerId.value,
      },
      (event) => {
        if (event.type === "retrieval") retrievalHits.value = event.hits;
        else if (event.type === "draft_reset") {
          if (added) messages.value[messages.value.length - 1].content = "";
        }
        else if (event.type === "token") {
          if (!added) {
            messages.value.push(assistantMessage);
            added = true;
            streamingId.value = assistantMessage.id;
          }
          messages.value[messages.value.length - 1].content += event.text;
          scrollToBottom();
        } else if (event.type === "final") {
          const final = { ...assistantMessage, content: event.answer.content, citations: event.answer.citations || [], elapsed: elapsed.value, streaming: false };
          if (added) messages.value[messages.value.length - 1] = final;
          else messages.value.push(final);
          added = true;
        } else if (event.type === "error") error.value = event.message;
      },
      requestController.signal,
    );
    persist();
  } catch (requestError) {
    if (requestError.name !== "AbortError") error.value = requestError.message;
    if (added) {
      messages.value[messages.value.length - 1].streaming = false;
      persist();
    }
  } finally {
    sending.value = false;
    thinkingOpen.value = false;
    requestController = null;
    streamingId.value = null;
    stopTimer();
    scrollToBottom();
  }
}
function toggleVoice() {
  if (!voiceSupported) return;
  if (listening.value) {
    recognition?.stop();
    return;
  }
  recognition = new SpeechRecognition();
  recognition.lang = "zh-CN";
  recognition.interimResults = true;
  recognition.continuous = false;
  const base = input.value;
  recognition.onresult = (event) => {
    input.value = base + [...event.results].map((result) => result[0].transcript).join("");
  };
  recognition.onend = () => { listening.value = false; };
  recognition.onerror = (event) => {
    listening.value = false;
    if (event.error !== "aborted") error.value = event.error === "not-allowed" ? "麦克风权限被拒绝" : `语音识别失败：${event.error}`;
  };
  listening.value = true;
  recognition.start();
}
async function copyMessage(message) {
  try {
    await navigator.clipboard.writeText(message.content);
    toast.success("已复制回答");
  } catch {
    toast.error("复制失败", "浏览器不允许访问剪贴板");
  }
}
function speak(message) {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  if (speakingId.value === message.id) {
    speakingId.value = null;
    return;
  }
  const text = String(message.content).replace(/\[C\d+\]|[#*`>|-]/g, "");
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "zh-CN";
  utterance.rate = 1.05;
  utterance.onend = () => { speakingId.value = null; };
  speakingId.value = message.id;
  window.speechSynthesis.speak(utterance);
}
function stopResponse() {
  requestController?.abort();
}
async function readAttachment(file) {
  if (!/\.(txt|md|markdown|json|csv|js|ts|vue|py|html|css)$/i.test(file.name) || file.size > 2_000_000) return { name: file.name, content: "" };
  return { name: file.name, content: (await file.text()).slice(0, 60000) };
}
function handleFiles(event) {
  Promise.all([...event.target.files].map(readAttachment)).then((docs) => {
    attachedDocs.value = [...attachedDocs.value.filter((doc) => !docs.some((item) => item.name === doc.name)), ...docs].slice(-8);
  });
  attachments.value = [
    ...new Set([
      ...attachments.value,
      ...[...event.target.files].map((file) => file.name),
    ]),
  ].slice(0, 8);
  event.target.value = "";
  menu.value = "";
}
function resetChat() {
  if (!window.confirm("确定清空当前项目的对话记录吗？")) return;
  messages.value = [initialMessage];
  persist();
}
onBeforeUnmount(() => {
  stopTimer();
  recognition?.abort();
  window.speechSynthesis?.cancel();
});
</script>

<template>
  <div class="project-tool-view project-assistant-page dx-page">
    <ProjectContextBar :project="project" active="assistant" @navigate="$emit('navigate', $event)" />
    <div class="dx-shell" :class="{ 'no-context': !contextOpen }">
      <main class="dx-main">
        <header class="dx-topbar">
          <div class="dx-title">
            <span class="dx-logo"><Terminal :size="15" /></span>
            <strong>Duts</strong><em>项目助手</em>
            <span class="dx-sep">/</span>
            <span class="dx-project">{{ project?.name || "当前项目" }}</span>
            <span class="dx-status" :class="{ busy: sending }"><i></i>{{ sending ? "运行中" : "就绪" }}</span>
          </div>
          <div class="dx-actions">
            <button class="dx-ghost" title="清空对话" @click="resetChat"><RotateCcw :size="14" />新对话</button>
            <button class="dx-ghost" :class="{ on: contextOpen }" title="上下文面板" @click="contextOpen = !contextOpen"><PanelRight :size="15" /></button>
          </div>
        </header>

        <div ref="chatBody" class="dx-scroll">
          <div class="dx-column">
            <section v-if="messages.length === 1" class="dx-hero">
              <span class="dx-hero-mark"><Sparkles :size="20" /></span>
              <h1>今天想推进「{{ project?.name || "当前项目" }}」的哪一步？</h1>
              <p>Duts 会先在项目知识库中混合检索，再基于命中的原文片段回答，每个结论都带 <code>[C#]</code> 引用。</p>
              <div class="dx-prompts">
                <button v-for="prompt in quickPrompts" :key="prompt.text" @click="sendMessage(prompt.text)">
                  <component :is="prompt.icon" :size="15" /><span>{{ prompt.text }}</span><ArrowUp :size="13" class="dx-go" />
                </button>
              </div>
            </section>

            <template v-for="message in messages" :key="message.id">
              <div v-if="message.role === 'user'" class="dx-turn dx-user">
                <div class="dx-user-bubble">
                  <div v-if="message.attachments?.length" class="dx-files">
                    <span v-for="file in message.attachments" :key="file"><FileText :size="12" />{{ file }}</span>
                  </div>
                  <p>{{ message.content }}</p>
                </div>
              </div>
              <article v-else-if="message.id !== 'welcome' || messages.length > 1" class="dx-turn dx-assistant">
                <div class="dx-meta">
                  <span class="dx-avatar"><Bot :size="13" /></span><b>Duts</b>
                  <time v-if="message.elapsed">已处理 {{ formatElapsed(message.elapsed) }}</time>
                </div>
                <div class="message-markdown dx-md" :class="{ streaming: message.streaming }" v-html="renderMarkdown(message.content)"></div>
                <div v-if="message.citations?.length" class="dx-cites">
                  <span v-for="citation in message.citations" :key="`${citation.label}-${citation.detail}`"><b>{{ citation.label }}</b>{{ citation.detail }}</span>
                </div>
                <div v-if="!message.streaming && message.content" class="dx-tools">
                  <button title="复制回答" @click="copyMessage(message)"><Copy :size="13" />复制</button>
                  <button :class="{ active: speakingId === message.id }" @click="speak(message)"><Volume2 :size="13" />{{ speakingId === message.id ? "停止" : "朗读" }}</button>
                </div>
              </article>
            </template>

            <div v-if="sending && !streamingId" class="dx-activity">
              <button class="dx-activity-head" @click="thinkingOpen = !thinkingOpen">
                <span class="dx-spinner"></span><span class="thinking-shimmer">正在处理</span>
                <time>{{ formatElapsed(elapsed) }}</time><ChevronDown :size="13" :class="{ open: thinkingOpen }" />
              </button>
              <ol v-show="thinkingOpen">
                <li v-for="(step, index) in thinkingSteps" :key="step" :class="{ done: index < thinkingSteps.length - 1 }">
                  <Check v-if="index < thinkingSteps.length - 1" :size="12" /><i v-else></i><code>{{ step }}</code>
                </li>
              </ol>
            </div>
            <p v-if="error" class="dx-error">{{ error }}</p>
          </div>
        </div>

        <footer class="dx-composer-wrap">
          <div class="dx-composer" @click="menu = ''">
            <div v-if="menu" class="dx-menu" @click.stop>
              <template v-if="menu === 'add'">
                <button @click="fileInput?.click()"><Paperclip :size="15" /><span><strong>添加文件</strong><small>txt / md / 代码等文本会参与检索</small></span></button>
                <button @click="menu = ''"><FileText :size="15" /><span><strong>项目知识库</strong><small>已自动连接 {{ contextCount }} 项上下文</small></span><Check :size="14" /></button>
              </template>
              <template v-else-if="menu === 'mode'">
                <button v-for="item in modes" :key="item" @click="mode = item; menu = ''">
                  <span><strong>{{ item }}</strong><small>{{ item === "项目问答" ? "围绕项目上下文回答" : item === "材料分析" ? "重点检索材料与证据" : "以评委视角准备表达" }}</small></span><Check v-if="mode === item" :size="14" />
                </button>
              </template>
              <template v-else>
                <button v-for="item in efforts" :key="item.name" @click="effort = item.name; menu = ''">
                  <span><strong>{{ item.name }} <em>{{ item.multiplier }}x</em></strong><small>{{ item.description }}</small></span><Check v-if="effort === item.name" :size="14" />
                </button>
              </template>
            </div>
            <div v-if="attachments.length" class="dx-files dx-pending">
              <span v-for="file in attachments" :key="file"><FileText :size="12" />{{ file }}<button title="移除附件" @click.stop="attachments = attachments.filter((item) => item !== file)"><X :size="11" /></button></span>
            </div>
            <textarea v-model="input" rows="2" maxlength="2000" placeholder="向 Duts 提问：方案、技术路径、评审改进或答辩准备…" @keydown.enter.exact.prevent="sendMessage()"></textarea>
            <div class="dx-bar">
              <button class="dx-icon" title="添加文件和上下文" @click.stop="menu = menu === 'add' ? '' : 'add'"><Plus :size="16" /></button>
              <button class="dx-chip" @click.stop="menu = menu === 'mode' ? '' : 'mode'">{{ mode }}<ChevronDown :size="12" /></button>
              <button class="dx-chip" @click.stop="menu = menu === 'effort' ? '' : 'effort'"><Sparkles :size="12" />{{ effort }}<b>{{ currentEffort.multiplier }}x</b><ChevronDown :size="12" /></button>
              <span class="dx-flex"></span>
              <span class="dx-hint">Enter 发送 · Shift+Enter 换行</span>
              <button v-if="voiceSupported" class="dx-icon voice-button" :class="{ listening }" :title="listening ? '停止语音输入' : '语音输入'" @click.stop="toggleVoice"><MicOff v-if="listening" :size="15" /><Mic v-else :size="15" /></button>
              <button v-if="sending" class="dx-send on" title="停止生成" @click.stop="stopResponse"><Square :size="13" /></button>
              <button v-else class="dx-send" :class="{ on: input.trim() }" :disabled="!input.trim()" title="发送" @click.stop="sendMessage()"><ArrowUp :size="16" /></button>
            </div>
          </div>
          <p class="dx-foot">基于项目知识库检索作答，重要结论请以原文为准 · 本次计入 {{ currentEffort.multiplier }}x 用量</p>
          <input ref="fileInput" hidden type="file" multiple @change="handleFiles" />
        </footer>
      </main>

      <aside v-if="contextOpen" class="dx-context">
        <header><h3>上下文</h3><span>{{ contextCount }} 项</span></header>
        <section class="dx-ctx-project">
          <small>知识库</small>
          <strong>{{ project?.name }}</strong>
          <p>{{ project?.description || "暂无项目描述" }}</p>
          <span v-if="project?.category">{{ project.category }}</span>
        </section>
        <section>
          <h4>已连接来源</h4>
          <ul class="dx-sources">
            <li v-for="item in sourceList" :key="item.title">
              <span><component :is="item.icon" :size="14" /></span>
              <div><strong>{{ item.title }}</strong><small>{{ item.detail }}</small></div>
              <i :class="{ ok: item.ok }"></i>
            </li>
          </ul>
        </section>
        <section v-if="retrievalHits.length">
          <h4>最近检索命中</h4>
          <ul class="dx-hits">
            <li v-for="hit in retrievalHits.slice(0, 6)" :key="hit.id"><code>{{ hit.id }}</code><span>{{ hit.source }}</span></li>
          </ul>
        </section>
        <section>
          <h4>会话设置</h4>
          <dl class="dx-settings">
            <div><dt>模式</dt><dd>{{ mode }}</dd></div>
            <div><dt>推理等级</dt><dd>{{ effort }} · {{ currentEffort.multiplier }}x</dd></div>
            <div><dt>检索</dt><dd>BM25 + 向量 · RRF</dd></div>
          </dl>
        </section>
      </aside>
    </div>
  </div>
</template>

<style>
.message-markdown.streaming > :last-child::after { display: inline-block; width: 7px; height: 15px; margin-left: 3px; vertical-align: -2px; border-radius: 2px; background: #6366f1; content: ""; animation: caret-blink 1s steps(2) infinite; }
@keyframes caret-blink { 50% { opacity: 0; } }
.message-speak { display: inline-flex; gap: 4px; align-items: center; margin-left: 10px; padding: 2px 8px; border: 1px solid #e2e8f0; border-radius: 99px; color: #64748b; font-size: 12px; background: #fff; cursor: pointer; transition: all 0.2s; }
.message-speak:hover, .message-speak.active { border-color: #c7d2fe; color: #4f46e5; background: #eef2ff; }
.voice-button.listening { color: #fff !important; background: #ef4444 !important; animation: voice-pulse 1.2s ease-in-out infinite; }
@keyframes voice-pulse { 50% { box-shadow: 0 0 0 6px rgba(239, 68, 68, 0.18); } }
@media (prefers-reduced-motion: reduce) { .message-markdown.streaming > :last-child::after, .voice-button.listening { animation: none; } }
/* ===== Duts 控制台式界面 ===== */
.dx-page { background: #fff !important; }
.dx-shell { display: grid; flex: 1; grid-template-columns: minmax(0, 1fr) 300px; min-height: 0; background: #fff; }
.dx-shell.no-context { grid-template-columns: minmax(0, 1fr); }
.dx-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.dx-topbar { display: flex; flex: none; align-items: center; justify-content: space-between; height: 52px; padding: 0 20px; border-bottom: 1px solid #eceef3; }
.dx-title { display: flex; gap: 8px; align-items: center; min-width: 0; font-size: 13.5px; }
.dx-logo { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 7px; color: #fff; background: #0f1115; }
.dx-title strong { color: #0f1115; font-weight: 700; }
.dx-title em { color: #6b7280; font-style: normal; }
.dx-sep { color: #d1d5db; }
.dx-project { overflow: hidden; max-width: 260px; color: #374151; text-overflow: ellipsis; white-space: nowrap; }
.dx-status { display: inline-flex; gap: 6px; align-items: center; margin-left: 4px; padding: 2px 9px; border: 1px solid #e5e7eb; border-radius: 999px; color: #4b5563; font-size: 11.5px; }
.dx-status i { width: 6px; height: 6px; border-radius: 50%; background: #10b981; }
.dx-status.busy i { background: #6366f1; animation: dx-pulse 1s ease-in-out infinite; }
@keyframes dx-pulse { 50% { opacity: .3; } }
.dx-actions { display: flex; gap: 6px; }
.dx-ghost { display: inline-flex; gap: 6px; align-items: center; height: 30px; padding: 0 10px; border: 1px solid transparent; border-radius: 8px; color: #4b5563; font-size: 12.5px; background: none; cursor: pointer; }
.dx-ghost:hover, .dx-ghost.on { border-color: #e5e7eb; color: #111827; background: #f6f7f9; }
.dx-scroll { flex: 1; overflow-y: auto; min-height: 0; }
.dx-column { display: grid; gap: 22px; max-width: 780px; margin: 0 auto; padding: 32px 28px 24px; }
.dx-hero { padding: 7vh 0 8px; text-align: left; }
.dx-hero-mark { display: grid; place-items: center; width: 40px; height: 40px; margin-bottom: 18px; border-radius: 11px; color: #fff; background: linear-gradient(135deg, #111827, #4f46e5); box-shadow: 0 10px 24px rgba(79,70,229,.25); }
.dx-hero h1 { margin: 0 0 10px; color: #0f1115; font-size: 26px; font-weight: 700; letter-spacing: -.01em; }
.dx-hero p { margin: 0 0 22px; color: #6b7280; font-size: 14px; line-height: 1.7; }
.dx-hero code, .dx-md code { padding: 1px 5px; border-radius: 5px; color: #4338ca; font: 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #eef2ff; }
.dx-prompts { display: grid; gap: 8px; }
.dx-prompts button { display: flex; gap: 10px; align-items: center; padding: 12px 14px; border: 1px solid #e8eaef; border-radius: 12px; color: #1f2937; font-size: 13.5px; text-align: left; background: #fff; cursor: pointer; transition: all .18s ease; }
.dx-prompts button > svg:first-child { color: #6366f1; }
.dx-prompts button span { flex: 1; }
.dx-prompts .dx-go { color: #9ca3af; opacity: 0; transition: opacity .18s; }
.dx-prompts button:hover { border-color: #c7d2fe; background: #fafaff; }
.dx-prompts button:hover .dx-go { opacity: 1; }
.dx-turn { min-width: 0; }
.dx-user { display: flex; justify-content: flex-end; }
.dx-user-bubble { max-width: 82%; padding: 10px 14px; border: 1px solid #eceef3; border-radius: 14px 14px 4px 14px; background: #f6f7f9; }
.dx-user-bubble p { margin: 0; color: #111827; font-size: 14px; line-height: 1.7; white-space: pre-wrap; }
.dx-meta { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; color: #111827; font-size: 13px; }
.dx-avatar { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 6px; color: #fff; background: #0f1115; }
.dx-meta time { color: #9ca3af; font-size: 12px; }
.dx-md { color: #1f2937; font-size: 14.5px; line-height: 1.8; }
.dx-md p { margin: 0 0 10px; }
.dx-md h1, .dx-md h2, .dx-md h3 { margin: 16px 0 8px; color: #0f1115; font-size: 15.5px; }
.dx-md ul, .dx-md ol { margin: 6px 0 12px; padding-left: 22px; }
.dx-md pre { overflow-x: auto; padding: 12px 14px; border-radius: 10px; color: #e5e7eb; background: #0f1115; }
.dx-md pre code { padding: 0; color: inherit; background: none; }
.dx-md table { width: 100%; margin: 8px 0; border-collapse: collapse; font-size: 13px; }
.dx-md th, .dx-md td { padding: 6px 10px; border: 1px solid #e5e7eb; }
.dx-md th { background: #f9fafb; }
.dx-cites { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.dx-cites span { display: inline-flex; gap: 6px; align-items: center; max-width: 100%; padding: 3px 9px; border: 1px solid #e5e7eb; border-radius: 7px; color: #4b5563; font-size: 12px; background: #fafafa; }
.dx-cites b { color: #4338ca; font: 600 11.5px ui-monospace, Menlo, Consolas, monospace; }
.dx-tools { display: flex; gap: 4px; margin-top: 8px; }
.dx-tools button { display: inline-flex; gap: 5px; align-items: center; height: 26px; padding: 0 8px; border: 0; border-radius: 7px; color: #6b7280; font-size: 12px; background: none; cursor: pointer; }
.dx-tools button:hover, .dx-tools button.active { color: #111827; background: #f3f4f6; }
.dx-files { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
.dx-files span { display: inline-flex; gap: 5px; align-items: center; padding: 3px 8px; border: 1px solid #e5e7eb; border-radius: 7px; color: #374151; font-size: 12px; background: #fff; }
.dx-files button { display: grid; place-items: center; padding: 0; border: 0; color: #9ca3af; background: none; cursor: pointer; }
.dx-activity { border: 1px solid #eceef3; border-radius: 12px; background: #fbfbfc; }
.dx-activity-head { display: flex; gap: 9px; align-items: center; width: 100%; padding: 10px 14px; border: 0; color: #374151; font-size: 13px; background: none; cursor: pointer; }
.dx-activity-head time { margin-left: auto; color: #9ca3af; font: 12px ui-monospace, Menlo, Consolas, monospace; }
.dx-activity-head svg { color: #9ca3af; transition: transform .2s; }
.dx-activity-head svg.open { transform: rotate(180deg); }
.dx-spinner { width: 13px; height: 13px; border: 2px solid #e0e7ff; border-top-color: #6366f1; border-radius: 50%; animation: dx-spin .8s linear infinite; }
@keyframes dx-spin { to { transform: rotate(360deg); } }
.dx-activity ol { margin: 0; padding: 0 14px 12px 36px; list-style: none; border-top: 1px dashed #eceef3; }
.dx-activity li { display: flex; gap: 8px; align-items: center; padding-top: 8px; color: #6b7280; }
.dx-activity li svg { color: #10b981; }
.dx-activity li i { width: 7px; height: 7px; margin: 0 2px; border-radius: 50%; background: #6366f1; animation: dx-pulse 1s ease-in-out infinite; }
.dx-activity li code { font: 12px ui-monospace, Menlo, Consolas, monospace; white-space: normal; }
.dx-activity li.done code { color: #374151; }
.dx-error { margin: 0; padding: 10px 14px; border: 1px solid #fecaca; border-radius: 10px; color: #b91c1c; font-size: 13px; background: #fef2f2; }
.dx-composer-wrap { flex: none; width: 100%; max-width: 836px; margin: 0 auto; padding: 0 28px 14px; }
.dx-composer { position: relative; padding: 10px 10px 8px 14px; border: 1px solid #e3e5ea; border-radius: 18px; background: #fff; box-shadow: 0 10px 30px rgba(15,17,21,.07), 0 1px 2px rgba(15,17,21,.04); transition: border-color .2s, box-shadow .2s; }
.dx-composer:focus-within { border-color: #c7d2fe; box-shadow: 0 0 0 4px rgba(99,102,241,.08), 0 10px 30px rgba(15,17,21,.07); }
.dx-composer textarea { display: block; width: 100%; min-height: 46px; max-height: 200px; padding: 4px 2px; border: 0; outline: 0; resize: none; color: #111827; font: inherit; font-size: 14.5px; line-height: 1.6; background: none; box-shadow: none; }
.dx-bar { display: flex; gap: 6px; align-items: center; }
.dx-flex { flex: 1; }
.dx-icon { display: grid; place-items: center; width: 30px; height: 30px; border: 1px solid #e5e7eb; border-radius: 9px; color: #4b5563; background: #fff; cursor: pointer; }
.dx-icon:hover { color: #111827; background: #f6f7f9; }
.dx-chip { display: inline-flex; gap: 5px; align-items: center; height: 30px; padding: 0 10px; border: 1px solid #e5e7eb; border-radius: 9px; color: #374151; font-size: 12.5px; background: #fff; cursor: pointer; }
.dx-chip:hover { background: #f6f7f9; }
.dx-chip b { padding: 0 5px; border-radius: 5px; color: #4338ca; font: 600 11px ui-monospace, Menlo, Consolas, monospace; background: #eef2ff; }
.dx-hint { margin-right: 4px; color: #9ca3af; font-size: 11.5px; }
.dx-send { display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 10px; color: #fff; background: #d1d5db; cursor: not-allowed; transition: background .18s; }
.dx-send.on { background: #0f1115; cursor: pointer; }
.dx-send.on:hover { background: #4f46e5; }
.dx-menu { position: absolute; bottom: calc(100% + 8px); left: 0; z-index: 10; display: grid; gap: 2px; width: 300px; padding: 6px; border: 1px solid #e5e7eb; border-radius: 12px; background: #fff; box-shadow: 0 18px 40px rgba(15,17,21,.12); }
.dx-menu button { display: flex; gap: 10px; align-items: center; padding: 9px 10px; border: 0; border-radius: 8px; color: #374151; text-align: left; background: none; cursor: pointer; }
.dx-menu button:hover { background: #f6f7f9; }
.dx-menu button span { display: grid; flex: 1; gap: 2px; }
.dx-menu strong { color: #111827; font-size: 13px; }
.dx-menu strong em { color: #4338ca; font-style: normal; font-size: 11.5px; }
.dx-menu small { color: #6b7280; font-size: 11.5px; }
.dx-menu > button > svg:last-child { color: #4f46e5; }
.dx-pending { margin: 2px 0 4px; }
.dx-foot { margin: 8px 0 0; color: #9ca3af; font-size: 11.5px; text-align: center; }
.dx-context { display: flex; flex-direction: column; gap: 18px; overflow-y: auto; padding: 16px 18px; border-left: 1px solid #eceef3; background: #fbfbfc; }
.dx-context header { display: flex; align-items: center; justify-content: space-between; }
.dx-context h3 { margin: 0; color: #111827; font-size: 13.5px; }
.dx-context header span { color: #9ca3af; font-size: 12px; }
.dx-context h4 { margin: 0 0 8px; color: #6b7280; font-size: 11.5px; font-weight: 600; letter-spacing: .04em; }
.dx-ctx-project { padding: 12px; border: 1px solid #eceef3; border-radius: 12px; background: #fff; }
.dx-ctx-project small { color: #9ca3af; font-size: 11px; }
.dx-ctx-project strong { display: block; margin: 2px 0 6px; color: #111827; font-size: 14px; }
.dx-ctx-project p { display: -webkit-box; overflow: hidden; margin: 0 0 8px; color: #6b7280; font-size: 12.5px; line-height: 1.6; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
.dx-ctx-project > span { display: inline-block; padding: 1px 8px; border-radius: 6px; color: #4338ca; font-size: 11.5px; background: #eef2ff; }
.dx-sources, .dx-hits { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.dx-sources li { display: flex; gap: 10px; align-items: center; padding: 8px 10px; border: 1px solid #eceef3; border-radius: 10px; background: #fff; }
.dx-sources li > span { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 7px; color: #4b5563; background: #f3f4f6; }
.dx-sources li div { display: grid; flex: 1; min-width: 0; }
.dx-sources strong { color: #111827; font-size: 12.5px; }
.dx-sources small { overflow: hidden; color: #6b7280; font-size: 11.5px; text-overflow: ellipsis; white-space: nowrap; }
.dx-sources i { width: 7px; height: 7px; border-radius: 50%; background: #d1d5db; }
.dx-sources i.ok { background: #10b981; }
.dx-hits li { display: flex; gap: 8px; align-items: center; color: #4b5563; font-size: 12px; }
.dx-hits code { padding: 1px 6px; border-radius: 5px; color: #4338ca; font: 600 11px ui-monospace, Menlo, Consolas, monospace; background: #eef2ff; }
.dx-hits span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dx-settings { display: grid; gap: 6px; margin: 0; }
.dx-settings div { display: flex; justify-content: space-between; font-size: 12.5px; }
.dx-settings dt { color: #6b7280; }
.dx-settings dd { margin: 0; color: #111827; }
@media (max-width: 1100px) { .dx-shell { grid-template-columns: minmax(0, 1fr); } .dx-context { display: none; } }
@media (max-width: 640px) { .dx-column, .dx-composer-wrap { padding-inline: 14px; } .dx-hint, .dx-project, .dx-sep { display: none; } .dx-hero h1 { font-size: 21px; } }
</style>
