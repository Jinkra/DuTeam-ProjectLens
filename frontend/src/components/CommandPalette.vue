<script setup lang="ts">
/**
 * 全局命令面板（⌘K / Ctrl+K）：页面跳转、切换项目、触发工作流动作，全键盘可达。
 * 动作通过 window 事件 `projectlens:command` 分发给当前页面（如工作流运行/保存）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowRight, Blocks, Bot, Crown, CornerDownLeft, FolderKanban, Home, LayoutGrid, LogOut, MessageCircleMore, PanelLeft, Play, Plug, Code2, Plus, Save, Search, TrendingUp, Workflow } from 'lucide-vue-next'
import { loadAccountProjects, setActiveWorkspace } from '../projectStorage'

interface Command { id: string; group: string; label: string; hint?: string; icon: unknown; keywords?: string; run: () => void }

const props = defineProps<{ user: Record<string, unknown> | null; page: string }>()
const emit = defineEmits<{ navigate: [target: unknown]; logout: [] }>()

const open = ref(false)
const query = ref('')
const cursor = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)
const listRef = ref<HTMLElement | null>(null)

const dispatch = (name: string) => window.dispatchEvent(new CustomEvent('projectlens:command', { detail: name }))

const commands = computed<Command[]>(() => {
  const go = (page: unknown) => () => emit('navigate', page)
  const list: Command[] = [
    { id: 'tools', group: '导航', label: '工具中心', icon: LayoutGrid, keywords: 'home gongju', run: go('tools') },
    { id: 'projects', group: '导航', label: '项目空间', icon: FolderKanban, keywords: 'xiangmu project', run: go('projects') },
    { id: 'workflow', group: '导航', label: '工作流工作台', icon: Workflow, keywords: 'gongzuoliu flow agent', run: go({ page: 'workflow', selectProject: true }) },
    { id: 'review', group: '导航', label: '项目智能评审', icon: Blocks, keywords: 'pingshen review', run: go({ page: 'review', selectProject: true }) },
    { id: 'analysis', group: '导航', label: '迭代效果分析', icon: TrendingUp, keywords: 'diedai analysis', run: go({ page: 'analysis', selectProject: true }) },
    { id: 'coach', group: '导航', label: 'AI 答辩教练', icon: Bot, keywords: 'dabian coach', run: go({ page: 'coach', selectProject: true }) },
    { id: 'assistant', group: '导航', label: 'Duts 项目助手', icon: MessageCircleMore, keywords: 'zhushou chat assistant', run: go({ page: 'assistant', selectProject: true }) },
    { id: 'mcp', group: '接口协议', label: 'MCP 开放集成', icon: Plug, keywords: 'mcp jicheng claude cursor', run: go('mcp') },
    { id: 'api', group: '接口协议', label: 'API 开放接口', icon: Code2, keywords: 'api jiekou rest kaifang', run: go('api') },
    { id: 'membership', group: '导航', label: '会员中心', icon: Crown, keywords: 'huiyuan plan', run: go('membership') },
    { id: 'portal', group: '导航', label: '返回首页', icon: Home, keywords: 'shouye portal', run: go('portal') },
    { id: 'new-project', group: '操作', label: '新建项目', hint: '进入项目空间', icon: Plus, keywords: 'xinjian create', run: () => { emit('navigate', 'projects'); setTimeout(() => dispatch('new-project'), 350) } },
    { id: 'toggle-sidebar', group: '操作', label: '折叠 / 展开侧边栏', hint: '⌘ B', icon: PanelLeft, keywords: 'cebianlan sidebar', run: () => dispatch('toggle-sidebar') },
    { id: 'logout', group: '操作', label: '退出登录', icon: LogOut, keywords: 'tuichu logout', run: () => emit('logout') },
  ]
  if (props.page === 'workflow') {
    list.unshift(
      { id: 'run-workflow', group: '当前页面', label: '运行工作流', hint: '⌘ ↵', icon: Play, keywords: 'yunxing run', run: () => dispatch('run-workflow') },
      { id: 'save-workflow', group: '当前页面', label: '保存工作流', hint: '⌘ S', icon: Save, keywords: 'baocun save', run: () => dispatch('save-workflow') },
    )
  }
  try {
    const projects = (loadAccountProjects('workspace', props.user) as Array<Record<string, string>>).slice(0, 8)
    for (const project of projects) {
      list.push({
        id: `project-${project.id}`,
        group: '切换项目',
        label: project.name,
        hint: project.category,
        icon: FolderKanban,
        keywords: `${project.description || ''}`,
        run: () => {
          setActiveWorkspace(props.user, project)
          window.dispatchEvent(new CustomEvent('projectlens:active-project-changed', { detail: project }))
          emit('navigate', 'workflow')
        },
      })
    }
  } catch { /* 未登录时没有项目 */ }
  return list
})

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return commands.value
  return commands.value.filter((item) => `${item.label} ${item.hint || ''} ${item.keywords || ''}`.toLowerCase().includes(q))
})
const groups = computed(() => {
  const map = new Map<string, Command[]>()
  for (const item of filtered.value) map.set(item.group, [...(map.get(item.group) || []), item])
  return [...map.entries()]
})

function show() {
  if (!props.user) return
  open.value = true
  query.value = ''
  cursor.value = 0
  nextTick(() => inputRef.value?.focus())
}
function close() { open.value = false }
function execute(item?: Command) {
  if (!item) return
  close()
  item.run()
}
function move(delta: number) {
  const total = filtered.value.length
  if (!total) return
  cursor.value = (cursor.value + delta + total) % total
  nextTick(() => listRef.value?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }))
}
watch(query, () => { cursor.value = 0 })

function onKeydown(event: KeyboardEvent) {
  const mod = event.metaKey || event.ctrlKey
  if (mod && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    open.value ? close() : show()
  } else if (mod && event.key.toLowerCase() === 'b' && props.user) {
    event.preventDefault()
    dispatch('toggle-sidebar')
  } else if (open.value && event.key === 'Escape') close()
}
const openFromEvent = () => show()
onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('projectlens:open-palette', openFromEvent)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('projectlens:open-palette', openFromEvent)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="palette">
      <div v-if="open" class="palette-backdrop" @mousedown.self="close">
        <div class="palette" role="dialog" aria-modal="true" aria-label="命令面板">
          <label class="palette-search">
            <Search :size="18" />
            <input ref="inputRef" v-model="query" placeholder="搜索页面、项目或操作…" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="execute(filtered[cursor])" />
            <kbd>ESC</kbd>
          </label>
          <div ref="listRef" class="palette-list">
            <template v-for="[group, items] in groups" :key="group">
              <p>{{ group }}</p>
              <button v-for="item in items" :key="item.id" :class="{ active: filtered[cursor]?.id === item.id }" @mouseenter="cursor = filtered.indexOf(item)" @click="execute(item)">
                <span class="palette-icon"><component :is="item.icon" :size="16" /></span>
                <span class="palette-label">{{ item.label }}</span>
                <small v-if="item.hint">{{ item.hint }}</small>
                <ArrowRight class="palette-go" :size="14" />
              </button>
            </template>
            <div v-if="!filtered.length" class="palette-empty">没有匹配“{{ query }}”的结果</div>
          </div>
          <footer><span><kbd>↑</kbd><kbd>↓</kbd>选择</span><span><kbd><CornerDownLeft :size="11" /></kbd>执行</span><span><kbd>⌘</kbd><kbd>K</kbd>打开 / 关闭</span></footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.palette-backdrop { position: fixed; inset: 0; z-index: 900; display: flex; justify-content: center; padding: 12vh 16px 16px; background: rgba(12, 15, 29, 0.38); backdrop-filter: blur(4px); }
.palette { display: flex; flex-direction: column; width: min(620px, 100%); max-height: 70vh; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.6); border-radius: 18px; background: rgba(255, 255, 255, 0.97); box-shadow: 0 40px 100px -30px rgba(12, 15, 29, 0.55); }
.palette-search { display: flex; gap: 12px; align-items: center; padding: 16px 18px; border-bottom: 1px solid var(--line); color: var(--subtle); }
.palette-search input { flex: 1; min-width: 0; padding: 0; border: 0 !important; color: var(--ink); font-size: 16px; background: none; box-shadow: none !important; }
kbd { display: inline-grid; min-width: 20px; height: 20px; place-items: center; padding: 0 5px; border: 1px solid var(--line-strong); border-bottom-width: 2px; border-radius: 6px; color: var(--muted); font: 600 10.5px/1 ui-monospace, Menlo, monospace; background: #fafbfd; }
.palette-list { flex: 1; overflow-y: auto; padding: 8px; }
.palette-list p { margin: 10px 10px 6px; color: var(--subtle); font-size: 11.5px; font-weight: 650; letter-spacing: 0.04em; }
.palette-list button { display: flex; gap: 12px; align-items: center; width: 100%; padding: 9px 10px; border: 0; border-radius: 10px; color: var(--ink-2); text-align: left; background: none; cursor: pointer; }
.palette-list button.active { color: var(--ink); background: var(--brand-50); }
.palette-icon { display: grid; flex: none; place-items: center; width: 30px; height: 30px; border: 1px solid var(--line); border-radius: 9px; color: var(--muted); background: #fff; }
.active .palette-icon { border-color: var(--brand-200); color: var(--brand-500); }
.palette-label { flex: 1; font-size: 14px; font-weight: 550; }
.palette-list small { color: var(--subtle); font-size: 12px; }
.palette-go { color: var(--brand-500); opacity: 0; transform: translateX(-4px); transition: all 0.15s; }
.active .palette-go { opacity: 1; transform: none; }
.palette-empty { padding: 36px; color: var(--muted); text-align: center; font-size: 14px; }
footer { display: flex; gap: 18px; padding: 10px 18px; border-top: 1px solid var(--line); color: var(--subtle); font-size: 12px; background: #fbfbfd; }
footer span { display: inline-flex; gap: 4px; align-items: center; }
.palette-enter-active, .palette-leave-active { transition: opacity 0.2s; }
.palette-enter-active .palette, .palette-leave-active .palette { transition: transform 0.24s var(--ease), opacity 0.2s; }
.palette-enter-from, .palette-leave-to { opacity: 0; }
.palette-enter-from .palette, .palette-leave-to .palette { opacity: 0; transform: translateY(-10px) scale(0.98); }
@media (max-width: 640px) { footer { display: none; } .palette-backdrop { padding-top: 8vh; } }
</style>
