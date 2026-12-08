<script setup>
/**
 * 控制台外壳：可折叠侧边栏（⌘B）、当前项目切换器、全局搜索入口（⌘K）、会员状态。
 * 保留 console-shell / console-main / console-header 类名，兼容各页面既有的全屏布局样式。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Blocks, Bot, Check, ChevronsUpDown, Crown, FolderKanban, Home, LayoutGrid, LogOut, MessageCircleMore, PanelLeftClose, PanelLeftOpen, Plug, Plus, Search, Sparkles, Code2, TrendingUp, Workflow } from 'lucide-vue-next'
import { api } from '../api'
import { getActiveWorkspace, loadAccountProjects, setActiveWorkspace } from '../projectStorage'
import SiteFooter from './SiteFooter.vue'

const props = defineProps({ user: Object, active: String, title: String, subtitle: String, full: Boolean })
const emit = defineEmits(['navigate', 'logout'])

const COLLAPSE_KEY = 'projectlens_sidebar_collapsed'
const collapsed = ref(readCollapsed())
const switcherOpen = ref(false)
const currentPlan = ref(props.user?.plan || 'free')
const activeProject = ref(props.user ? getActiveWorkspace(props.user) : null)
const projects = ref([])
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const mainNav = [
  { key: 'tools', label: '工具中心', icon: LayoutGrid, target: 'tools' },
  { key: 'projects', label: '项目空间', icon: FolderKanban, target: 'projects' },
  { key: 'assistant', label: 'Duts 项目助手', icon: MessageCircleMore, target: { page: 'assistant', selectProject: true } },
]
const toolNav = [
  { key: 'workflow', label: '工作流', icon: Workflow, target: { page: 'workflow', selectProject: true }, match: ['workflow', 'workflow-projects'] },
  { key: 'review', label: '项目评审', icon: Blocks, target: { page: 'review', selectProject: true }, match: ['review', 'review-projects'] },
  { key: 'analysis', label: '迭代分析', icon: TrendingUp, target: { page: 'analysis', selectProject: true } },
  { key: 'coach', label: 'AI 答辩教练', icon: Bot, target: { page: 'coach', selectProject: true } },
]
const protocolNav = [
  { key: 'mcp', label: 'MCP 开放集成', icon: Plug, target: 'mcp' },
  { key: 'api', label: 'API 开放接口', icon: Code2, target: 'api' },
]
const planMeta = computed(() => ({ free: { label: 'Free', text: '升级获得更多 Agent 用量' }, pro: { label: 'Pro', text: '专业版 · 高频评审' }, team: { label: 'Team', text: '团队版 · 无忧协作' } }[currentPlan.value] || { label: 'Free', text: '' }))
const projectTool = computed(() => ['review', 'analysis', 'coach', 'assistant'].includes(props.active))
const initials = computed(() => String(props.user?.name || 'U').slice(0, 1).toUpperCase())

function readCollapsed() {
  try { return localStorage.getItem(COLLAPSE_KEY) === '1' } catch { return false }
}
function toggleCollapsed() {
  collapsed.value = !collapsed.value
  switcherOpen.value = false
  try { localStorage.setItem(COLLAPSE_KEY, collapsed.value ? '1' : '0') } catch { /* 无痕模式下忽略 */ }
}
function isActive(item) {
  return (item.match || [item.key]).includes(props.active)
}
function openSwitcher() {
  projects.value = props.user ? loadAccountProjects('workspace', props.user).slice(0, 8) : []
  switcherOpen.value = !switcherOpen.value
}
function chooseProject(project) {
  setActiveWorkspace(props.user, project)
  activeProject.value = project
  switcherOpen.value = false
  window.dispatchEvent(new CustomEvent('projectlens:active-project-changed', { detail: project }))
  if (!['workflow', 'review', 'analysis', 'coach', 'assistant'].includes(props.active)) emit('navigate', 'workflow')
}
function openPalette() {
  window.dispatchEvent(new CustomEvent('projectlens:open-palette'))
}
function onCommand(event) {
  if (event.detail === 'toggle-sidebar') toggleCollapsed()
}
function onProjectChanged(event) {
  activeProject.value = event?.detail || getActiveWorkspace(props.user)
}
function closeSwitcher(event) {
  if (!event.target.closest?.('.lens-switcher')) switcherOpen.value = false
}

onMounted(async () => {
  window.addEventListener('projectlens:command', onCommand)
  window.addEventListener('projectlens:active-project-changed', onProjectChanged)
  document.addEventListener('click', closeSwitcher)
  try { currentPlan.value = (await api('/subscription')).plan || currentPlan.value } catch { /* 保留登录时的套餐快照 */ }
})
onBeforeUnmount(() => {
  window.removeEventListener('projectlens:command', onCommand)
  window.removeEventListener('projectlens:active-project-changed', onProjectChanged)
  document.removeEventListener('click', closeSwitcher)
})
</script>

<template>
  <div class="console-shell lens-shell" :class="{ 'console-full': full, 'console-project-tool': projectTool, 'sidebar-collapsed': collapsed }">
    <aside class="lens-sidebar" :aria-label="'主导航'">
      <div class="lens-brand">
        <button class="lens-logo" title="工具中心" @click="$emit('navigate', 'tools')">
          <span><img src="/brand/brand-mark.png" alt="" /></span><strong>ProjectLens</strong><em class="brand-version">2.0</em>
        </button>
        <button class="lens-icon-button lens-collapse" :title="collapsed ? '展开侧边栏 (⌘B)' : '收起侧边栏 (⌘B)'" :aria-label="collapsed ? '展开侧边栏' : '收起侧边栏'" @click="toggleCollapsed">
          <PanelLeftOpen v-if="collapsed" :size="17" /><PanelLeftClose v-else :size="17" />
        </button>
      </div>

      <button class="lens-search" data-tip="搜索 ⌘K" @click="openPalette">
        <Search :size="16" /><span>搜索或跳转</span><kbd>{{ isMac ? '⌘' : 'Ctrl' }} K</kbd>
      </button>

      <div class="lens-switcher">
        <button class="lens-project" :data-tip="activeProject?.name || '选择项目'" @click.stop="openSwitcher">
          <span class="lens-project-avatar" :class="{ empty: !activeProject }" :style="activeProject ? { '--hue': [...activeProject.name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360 } : null"><template v-if="activeProject">{{ activeProject.name.slice(0, 1) }}</template><FolderKanban v-else :size="15" /></span>
          <span class="lens-project-text"><small>当前项目</small><strong>{{ activeProject?.name || '尚未选择项目' }}</strong></span>
          <ChevronsUpDown :size="15" />
        </button>
        <Transition name="pop">
          <div v-if="switcherOpen" class="lens-switcher-menu" role="menu">
            <p>切换项目</p>
            <button v-for="project in projects" :key="project.id" role="menuitem" @click="chooseProject(project)">
              <span class="lens-project-avatar small">{{ project.name.slice(0, 1) }}</span>
              <span>{{ project.name }}<small>{{ project.category }}</small></span>
              <Check v-if="project.id === activeProject?.id" :size="15" />
            </button>
            <div v-if="!projects.length" class="lens-switcher-empty">还没有项目</div>
            <button class="lens-switcher-new" @click="switcherOpen = false; $emit('navigate', 'projects')"><Plus :size="15" />新建或管理项目</button>
          </div>
        </Transition>
      </div>

      <nav class="lens-nav">
        <p>工作台</p>
        <button v-for="item in mainNav" :key="item.key" :class="{ active: isActive(item) }" :data-tip="item.label" @click="$emit('navigate', item.target)">
          <component :is="item.icon" :size="18" /><span>{{ item.label }}</span>
        </button>
        <p>项目工具</p>
        <button v-for="item in toolNav" :key="item.key" :class="{ active: isActive(item) }" :data-tip="item.label" @click="$emit('navigate', item.target)">
          <component :is="item.icon" :size="18" /><span>{{ item.label }}</span>
        </button>
        <p>接口协议</p>
        <button v-for="item in protocolNav" :key="item.key" :class="{ active: isActive(item) }" :data-tip="item.label" @click="$emit('navigate', item.target)">
          <component :is="item.icon" :size="18" /><span>{{ item.label }}</span>
        </button>
      </nav>

      <div class="lens-bottom">
        <button class="lens-plan" :class="`plan-${currentPlan}`" :data-tip="`${planMeta.label} 会员`" @click="$emit('navigate', 'membership')">
          <span class="lens-plan-icon"><Crown v-if="currentPlan !== 'free'" :size="16" /><Sparkles v-else :size="16" /></span>
          <span class="lens-plan-text"><strong>{{ planMeta.label }} 会员</strong><small>{{ planMeta.text }}</small></span>
        </button>
        <div class="lens-user">
          <span class="lens-avatar">{{ initials }}</span>
          <span class="lens-user-text"><strong>{{ user?.name }}</strong><small>{{ user?.email }}</small></span>
          <button class="lens-icon-button" title="返回首页" aria-label="返回首页" @click="$emit('navigate', 'portal')"><Home :size="16" /></button>
          <button class="lens-icon-button" title="退出登录" aria-label="退出登录" @click="$emit('logout')"><LogOut :size="16" /></button>
        </div>
      </div>
    </aside>

    <section class="console-main">
      <header class="console-header">
        <div><h1>{{ title }}</h1><p>{{ subtitle }}</p></div>
        <div class="console-header-actions">
          <button class="lens-header-search" @click="openPalette"><Search :size="15" />快速跳转<kbd>{{ isMac ? '⌘' : 'Ctrl' }} K</kbd></button>
        </div>
      </header>
      <slot />
      <SiteFooter />
    </section>
  </div>
</template>

<style>
.console-shell.lens-shell { grid-template-columns: var(--sidebar-w, 252px) minmax(0, 1fr); }
.lens-shell.sidebar-collapsed { --sidebar-w: 72px; }

.lens-sidebar {
  position: fixed; inset: 0 auto 0 0; z-index: 40;
  display: flex; flex-direction: column; gap: 10px;
  width: var(--sidebar-w, 252px); padding: 16px 12px;
  color: #c9cde0;
  background: radial-gradient(600px 300px at -10% -10%, rgba(91, 92, 240, 0.28), transparent 60%), linear-gradient(180deg, #0f1326 0%, #0b0e1c 100%);
  border-right: 1px solid rgba(255, 255, 255, 0.04);
  transition: width 0.28s var(--ease), padding 0.28s var(--ease);
}
.lens-brand { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 40px; padding: 0 2px 4px; }
.lens-logo { display: flex; gap: 10px; align-items: center; min-width: 0; padding: 0; border: 0; color: #fff; background: none; cursor: pointer; }
.lens-logo span { display: grid; flex: none; place-items: center; width: 34px; height: 34px; overflow: hidden; border-radius: 10px; background: #fff; box-shadow: 0 6px 18px -6px rgba(91, 92, 240, 0.8); }
.lens-logo img { width: 100%; height: 100%; object-fit: cover; }
.lens-logo strong { font-size: 16px; font-weight: 700; letter-spacing: -0.01em; white-space: nowrap; }
.lens-icon-button { display: grid; flex: none; place-items: center; width: 30px; height: 30px; padding: 0; border: 0; border-radius: 8px; color: #8d93ad; background: none; cursor: pointer; transition: background 0.15s, color 0.15s; }
.lens-icon-button:hover { color: #fff; background: rgba(255, 255, 255, 0.08); }

.lens-search { display: flex; gap: 10px; align-items: center; height: 38px; padding: 0 10px; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 10px; color: #8d93ad; font-size: 13px; background: rgba(255, 255, 255, 0.04); cursor: pointer; transition: all 0.15s; }
.lens-search:hover { border-color: rgba(124, 131, 251, 0.5); color: #e4e6f3; background: rgba(255, 255, 255, 0.07); }
.lens-search span { flex: 1; text-align: left; white-space: nowrap; }
.lens-search kbd, .lens-header-search kbd { padding: 2px 6px; border-radius: 6px; font: 600 10.5px/1.4 ui-monospace, Menlo, monospace; }
.lens-search kbd { border: 1px solid rgba(255, 255, 255, 0.12); color: #a7acc4; background: rgba(255, 255, 255, 0.04); }

.lens-switcher { position: relative; }
.lens-project { display: flex; gap: 10px; align-items: center; width: 100%; padding: 8px; border: 1px solid rgba(255, 255, 255, 0.06); border-radius: 12px; color: #fff; text-align: left; background: rgba(255, 255, 255, 0.05); cursor: pointer; transition: background 0.15s; }
.lens-project:hover { background: rgba(255, 255, 255, 0.09); }
.lens-project > svg { flex: none; color: #8d93ad; }
.lens-project-avatar { --hue: 240; display: grid; flex: none; place-items: center; width: 32px; height: 32px; border: 1px solid hsla(var(--hue), 80%, 75%, 0.28); border-radius: 9px; color: hsl(var(--hue), 90%, 82%); font-size: 14px; font-weight: 650; background: hsla(var(--hue), 80%, 65%, 0.14); }
.lens-project-avatar.empty { border: 1px dashed rgba(255, 255, 255, 0.22); color: rgba(255, 255, 255, 0.5); background: transparent; }
.lens-project-avatar.small { width: 26px; height: 26px; border-radius: 7px; font-size: 12px; }
.lens-project-text { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.lens-project-text small { color: #8d93ad; font-size: 11px; }
.lens-project-text strong { overflow: hidden; font-size: 13.5px; font-weight: 600; white-space: nowrap; text-overflow: ellipsis; }
.lens-switcher-menu { position: absolute; top: calc(100% + 6px); left: 0; z-index: 50; width: 240px; padding: 6px; border: 1px solid var(--line); border-radius: 14px; color: var(--ink); background: #fff; box-shadow: var(--shadow-lg); }
.lens-switcher-menu p { margin: 6px 8px; color: var(--subtle); font-size: 11.5px; font-weight: 650; }
.lens-switcher-menu button { display: flex; gap: 10px; align-items: center; width: 100%; padding: 7px 8px; border: 0; border-radius: 9px; color: var(--ink-2); text-align: left; font-size: 13.5px; background: none; cursor: pointer; }
.lens-switcher-menu button:hover { background: var(--brand-50); }
.lens-switcher-menu button > span:not(.lens-project-avatar) { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.lens-switcher-menu button small { color: var(--subtle); font-size: 11.5px; }
.lens-switcher-menu button > svg { color: var(--brand-500); }
.lens-switcher-new { margin-top: 4px; border-top: 1px solid var(--line) !important; border-radius: 0 0 9px 9px !important; color: var(--brand-600) !important; font-weight: 600; }
.lens-switcher-empty { padding: 12px 8px; color: var(--muted); font-size: 13px; }

.lens-nav { display: flex; flex: 1; flex-direction: column; gap: 2px; margin-top: 6px; overflow-y: auto; overflow-x: hidden; }
.lens-nav p { margin: 14px 10px 6px; color: #5f6581; font-size: 11px; font-weight: 650; letter-spacing: 0.08em; white-space: nowrap; }
.lens-nav button { position: relative; display: flex; gap: 12px; align-items: center; height: 40px; padding: 0 11px; border: 0; border-radius: 10px; color: #a3a8c0; font-size: 14px; font-weight: 550; text-align: left; background: none; cursor: pointer; transition: background 0.15s, color 0.15s; }
.lens-nav button svg { flex: none; }
.lens-nav button span { white-space: nowrap; }
.lens-nav button:hover { color: #fff; background: rgba(255, 255, 255, 0.06); }
.lens-nav button.active { color: #fff; background: linear-gradient(90deg, rgba(91, 92, 240, 0.32), rgba(91, 92, 240, 0.08)); box-shadow: inset 0 0 0 1px rgba(124, 131, 251, 0.25); }
.lens-nav button.active::before { position: absolute; top: 10px; bottom: 10px; left: -12px; width: 3px; border-radius: 0 3px 3px 0; background: #8b8ffc; box-shadow: 0 0 12px #8b8ffc; content: ''; }

.lens-bottom { display: flex; flex-direction: column; gap: 10px; padding-top: 10px; border-top: 1px solid rgba(255, 255, 255, 0.06); }
.lens-plan { display: flex; gap: 10px; align-items: center; padding: 10px; border: 1px solid rgba(124, 131, 251, 0.25); border-radius: 12px; color: #fff; text-align: left; background: linear-gradient(135deg, rgba(91, 92, 240, 0.22), rgba(14, 165, 183, 0.12)); cursor: pointer; transition: transform 0.2s var(--ease), border-color 0.2s; }
.lens-plan:hover { border-color: rgba(124, 131, 251, 0.6); transform: translateY(-1px); }
.lens-plan-icon { display: grid; flex: none; place-items: center; width: 30px; height: 30px; border: 1px solid rgba(250, 204, 21, 0.25); border-radius: 9px; color: #fcd34d; background: rgba(250, 204, 21, 0.1); }
.lens-plan-text { display: flex; flex-direction: column; min-width: 0; }
.lens-plan-text strong { font-size: 13px; }
.lens-plan-text small { overflow: hidden; color: #a3a8c0; font-size: 11.5px; white-space: nowrap; text-overflow: ellipsis; }
.lens-user { display: flex; gap: 8px; align-items: center; padding: 2px; }
.lens-avatar { display: grid; flex: none; place-items: center; width: 34px; height: 34px; border-radius: 50%; color: #fff; font-weight: 700; background: linear-gradient(135deg, #3b3f5c, #22263a); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12); }
.lens-user-text { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.lens-user-text strong { overflow: hidden; color: #fff; font-size: 13px; white-space: nowrap; text-overflow: ellipsis; }
.lens-user-text small { overflow: hidden; color: #7d83a0; font-size: 11px; white-space: nowrap; text-overflow: ellipsis; }

/* 折叠态：只保留图标，悬停出现提示 */
.sidebar-collapsed .lens-sidebar { padding: 16px 12px; }
.sidebar-collapsed .lens-brand { flex-direction: column; gap: 10px; }
.sidebar-collapsed .lens-logo strong, .sidebar-collapsed .lens-logo .brand-version, .sidebar-collapsed .lens-search span, .sidebar-collapsed .lens-search kbd, .sidebar-collapsed .lens-project-text, .sidebar-collapsed .lens-project > svg,
.sidebar-collapsed .lens-nav span, .sidebar-collapsed .lens-plan-text, .sidebar-collapsed .lens-user-text, .sidebar-collapsed .lens-user .lens-icon-button:first-of-type { display: none; }
.sidebar-collapsed .lens-nav p { height: 1px; margin: 10px 8px; overflow: hidden; color: transparent; background: rgba(255, 255, 255, 0.08); }
.sidebar-collapsed .lens-search, .sidebar-collapsed .lens-nav button { justify-content: center; padding: 0; }
.sidebar-collapsed .lens-project, .sidebar-collapsed .lens-plan { justify-content: center; padding: 6px; }
.sidebar-collapsed .lens-user { flex-direction: column; }
.sidebar-collapsed [data-tip]:hover::after { position: absolute; left: calc(100% + 12px); top: 50%; z-index: 60; padding: 6px 10px; border-radius: 8px; color: #fff; font-size: 12.5px; font-weight: 550; white-space: nowrap; background: #1b1f33; box-shadow: var(--shadow-md); transform: translateY(-50%); content: attr(data-tip); pointer-events: none; }
.sidebar-collapsed .lens-search, .sidebar-collapsed .lens-project, .sidebar-collapsed .lens-plan { position: relative; }
.sidebar-collapsed .lens-switcher-menu { left: calc(100% + 10px); top: 0; }

.lens-header-search { display: inline-flex; gap: 8px; align-items: center; height: 36px; padding: 0 8px 0 12px; border: 1px solid var(--line); border-radius: 10px; color: var(--muted); font-size: 13px; background: #fff; box-shadow: var(--shadow-xs); cursor: pointer; transition: border-color 0.15s, color 0.15s; }
.lens-header-search:hover { border-color: var(--brand-200); color: var(--brand-600); }
.lens-header-search kbd { border: 1px solid var(--line); color: var(--subtle); background: #f7f8fb; }

.pop-enter-active, .pop-leave-active { transition: opacity 0.16s, transform 0.18s var(--ease); }
.pop-enter-from, .pop-leave-to { opacity: 0; transform: translateY(-6px) scale(0.98); }

@media (max-width: 900px) {
  .console-shell.lens-shell { --sidebar-w: 72px; }
  .lens-shell .lens-sidebar { width: 72px; }
  .lens-shell .lens-logo strong, .lens-shell .lens-search span, .lens-shell .lens-search kbd, .lens-shell .lens-project-text, .lens-shell .lens-project > svg, .lens-shell .lens-nav span, .lens-shell .lens-plan-text, .lens-shell .lens-user-text, .lens-shell .lens-collapse { display: none; }
  .lens-shell .lens-nav p { height: 1px; margin: 10px 8px; overflow: hidden; color: transparent; background: rgba(255, 255, 255, 0.08); }
  .lens-shell .lens-search, .lens-shell .lens-nav button { justify-content: center; padding: 0; }
  .lens-shell .lens-project, .lens-shell .lens-plan { justify-content: center; padding: 6px; }
  .lens-shell .lens-user { flex-direction: column; }
  .lens-header-search { display: none; }
}
@media (max-width: 560px) {
  .console-shell.lens-shell { --sidebar-w: 0px; padding-bottom: 64px; }
  .lens-shell .lens-sidebar { inset: auto 0 0 0; flex-direction: row; width: 100%; height: 64px; padding: 8px; border-top: 1px solid rgba(255, 255, 255, 0.06); }
  .lens-shell .lens-brand, .lens-shell .lens-search, .lens-shell .lens-switcher, .lens-shell .lens-bottom, .lens-shell .lens-nav p { display: none; }
  .lens-shell .lens-nav { flex-direction: row; justify-content: space-around; margin: 0; overflow: visible; }
  .lens-shell .lens-nav button { flex: 1; height: 48px; }
  .lens-shell .lens-nav button.active::before { display: none; }
}
</style>
