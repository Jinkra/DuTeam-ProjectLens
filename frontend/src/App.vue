<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import PortalPage from './components/PortalPage.vue'
import AuthModal from './components/AuthModal.vue'
import AppShell from './components/AppShell.vue'
import PageSkeleton from './components/PageSkeleton.vue'
import CommandPalette from './components/CommandPalette.vue'
import { toast } from './lib/toast'
import ToastHost from './components/ToastHost.vue'
// 首屏只加载门户与外壳，其余页面按需加载（路由级代码分割），并在空闲时预取常用页面
const lazy = (loader) => defineAsyncComponent({ loader, loadingComponent: PageSkeleton, delay: 120 })
const pageLoaders = {
  tools: () => import('./components/ToolHub.vue'),
  workflow: () => import('./components/WorkflowStudio.vue'),
  review: () => import('./components/ReviewTool.vue'),
  pricing: () => import('./components/SubscriptionPage.vue'),
  admin: () => import('./components/AdminPage.vue'),
  library: () => import('./components/ProjectLibrary.vue'),
  analysis: () => import('./components/IterationAnalysis.vue'),
  coach: () => import('./components/DefenseCoach.vue'),
  assistant: () => import('./components/ProjectAssistant.vue'),
  projects: () => import('./components/WorkspaceProjects.vue'),
  integrations: () => import('./components/IntegrationsPage.vue'),
  membership: () => import('./components/AccountMembership.vue'),
}
const ToolHub = lazy(pageLoaders.tools)
const WorkflowStudio = lazy(pageLoaders.workflow)
const ReviewTool = lazy(pageLoaders.review)
const SubscriptionPage = lazy(pageLoaders.pricing)
const AdminPage = lazy(pageLoaders.admin)
const ProjectLibrary = lazy(pageLoaders.library)
const IterationAnalysis = lazy(pageLoaders.analysis)
const DefenseCoach = lazy(pageLoaders.coach)
const ProjectAssistant = lazy(pageLoaders.assistant)
const WorkspaceProjects = lazy(pageLoaders.projects)
const IntegrationsPage = lazy(pageLoaders.integrations)
const AccountMembership = lazy(pageLoaders.membership)
import { getActiveWorkspace, loadAccountProjects, refreshWorkspaceProjects, setActiveWorkspace } from './projectStorage'
import { ArrowUp } from 'lucide-vue-next'
import { initializeAliyunCaptcha } from './aliyunCaptcha'

const token = ref(localStorage.getItem('projectlens_token'))
const user = ref(JSON.parse(localStorage.getItem('projectlens_user') || 'null'))
const requestedAdmin = window.location.pathname === '/admin'
const requestedPage = window.location.hash.replace(/^#/, '')
const publicPages = ['portal', 'pricing']

const authOpen = ref(false)
const authMode = ref('login')
const postAuthPage = ref('tools')
const requestedProjectTool = ref(null)
const consolePages = new Set(['tools', 'projects', 'membership', 'workflow-projects', 'review-projects', 'workflow', 'review', 'analysis', 'coach', 'assistant', 'mcp', 'api'])
const page = ref(requestedAdmin ? 'admin' : requestedPage === 'pricing' ? 'pricing' : token.value && consolePages.has(requestedPage) ? requestedPage : 'portal')
const activeProject = ref(user.value ? getActiveWorkspace(user.value) : null)
const showBackToTop = ref(false)
let revealObserver = null
const isConsolePage = computed(() => consolePages.has(page.value))
const consoleMeta = computed(() => ({
  tools: { active: 'tools', title: '工具中心', subtitle: '选择一个工具，开始处理你的项目。' },
  projects: { active: 'projects', title: '项目空间', subtitle: '一个项目，一套完整的竞赛改进工作区。' },
  membership: { active: 'membership', title: '会员中心', subtitle: '查看当前套餐、到期时间与账户用量。' },
  'workflow-projects': { active: 'workflow-projects', title: '工作流项目', subtitle: '管理自动化工作流并继续编排。' },
  'review-projects': { active: 'review-projects', title: '评审项目', subtitle: '管理参赛项目并继续评审。' },
  workflow: { active: 'workflow', title: '工作流工作台', subtitle: '竞赛项目自动评审与流程编排', full: true },
  review: { active: 'review', title: '项目智能评审', subtitle: '基于证据的六维项目分析与改进建议。' },
  analysis: { active: 'analysis', title: '迭代效果分析', subtitle: '对比评审版本，确认每次改进带来的真实变化。' },
  coach: { active: 'coach', title: 'AI答辩教练', subtitle: '模拟评委追问，训练清晰、可信、有证据的答辩表达。' },
  assistant: { active: 'assistant', title: 'Duts项目助手', subtitle: '基于当前项目资料进行连续对话与方案协作。' },
  mcp: { active: 'mcp', title: 'MCP 开放集成', subtitle: '让 Claude、Cursor 等 AI 客户端直接调用 ProjectLens 评审能力。' },
  api: { active: 'api', title: 'API 开放接口', subtitle: '通过 REST 与 SSE 接口把评审能力集成到你的系统。' },
}[page.value]))

function openAuth(mode = 'login') { authMode.value = mode; postAuthPage.value = page.value === 'pricing' ? 'pricing' : 'tools'; authOpen.value = true }
async function authenticated(data) {
  token.value = data.token; user.value = data.user
  localStorage.setItem('projectlens_token', data.token)
  localStorage.setItem('projectlens_user', JSON.stringify(data.user))
  try {
    const projects = await refreshWorkspaceProjects(data.user)
    activeProject.value = getActiveWorkspace(data.user) || projects[0] || null
    if (activeProject.value) setActiveWorkspace(data.user, activeProject.value)
  } catch { activeProject.value = getActiveWorkspace(data.user) }
  authOpen.value = false; page.value = requestedAdmin && data.user.role === 'admin' ? 'admin' : postAuthPage.value
}
async function adminAuthenticated(data) {
  await authenticated(data)
  page.value = 'admin'
  history.replaceState({}, '', '/admin')
}
function navigate(target) {
  const selectProject = typeof target === 'object' && target.selectProject
  target = typeof target === 'object' ? target.page : target
  if (!token.value && !['portal', 'pricing', 'admin'].includes(target)) return openAuth('login')
  if (['workflow-projects', 'review-projects'].includes(target)) target = 'projects'
  if (selectProject && ['workflow', 'review', 'analysis', 'coach', 'assistant'].includes(target)) {
    requestedProjectTool.value = target
    if (!loadAccountProjects('workspace', user.value).length) toast.info('请先创建项目', '创建后即可使用该项目工具')
    target = 'projects'
  } else if (['workflow', 'review', 'analysis', 'coach', 'assistant'].includes(target) && !activeProject.value) {
    requestedProjectTool.value = target
    toast.info('请先创建项目', '创建后即可使用该项目工具')
    target = 'projects'
  } else if (target === 'projects') requestedProjectTool.value = null
  page.value = target
  history.replaceState({}, '', target === 'admin' ? '/admin' : target === 'portal' ? '/' : `/#${target}`)
  window.scrollTo({ top: 0, behavior: 'smooth' })
}
function logout() {
  const stayOnMembership = page.value === 'pricing'
  localStorage.removeItem('projectlens_token'); localStorage.removeItem('projectlens_user')
  token.value = null; user.value = null; activeProject.value = null; page.value = stayOnMembership ? 'pricing' : 'portal'
  history.replaceState({}, '', stayOnMembership ? '/#pricing' : '/')
}
function syncSession() {
  const storedToken = localStorage.getItem('projectlens_token')
  const storedUser = JSON.parse(localStorage.getItem('projectlens_user') || 'null')
  token.value = storedToken
  user.value = storedToken ? storedUser : null
  activeProject.value = storedToken ? getActiveWorkspace(storedUser) : null
  if (!storedToken && !publicPages.includes(page.value) && page.value !== 'admin') navigate('portal')
}
function syncVisibleSession() { if (document.visibilityState === 'visible') syncSession() }
function syncActiveProject(event) { activeProject.value = event?.detail || (user.value ? getActiveWorkspace(user.value) : null) }
function syncBackToTop() { showBackToTop.value = window.scrollY > 520 }
function backToTop() { window.scrollTo({ top: 0, behavior: 'smooth' }) }
function setupRevealAnimations() {
  revealObserver?.disconnect()
  revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return
      entry.target.classList.add('is-revealed')
      revealObserver?.unobserve(entry.target)
    })
  }, { threshold: 0.08, rootMargin: '0px 0px -36px' })
  document.querySelectorAll('.portal-nav, .portal-hero > *, .portal main > section, .console-header, .console-content-page > *, .pricing-main > *, .admin-login-page > *, .admin-console > *').forEach((element, index) => {
    element.classList.add('reveal-on-scroll')
    element.style.setProperty('--reveal-delay', `${Math.min(index % 4, 3) * 55}ms`)
    revealObserver.observe(element)
  })
}
watch(page, () => nextTick(() => window.setTimeout(setupRevealAnimations, 30)), { flush: 'post' })
onMounted(() => {
  if (!token.value && !requestedAdmin && page.value !== 'pricing') page.value = 'portal'
  window.addEventListener('storage', syncSession)
  window.addEventListener('pageshow', syncSession)
  document.addEventListener('visibilitychange', syncVisibleSession)
  window.addEventListener('projectlens:active-project-changed', syncActiveProject)
  window.addEventListener('scroll', syncBackToTop, { passive: true })
  syncBackToTop()
  initializeAliyunCaptcha().catch((error) => console.error(error))
  nextTick(setupRevealAnimations)
  // 登录用户在浏览器空闲时预取高频页面，兼顾首屏体积与切换速度
  if (token.value) (window.requestIdleCallback || ((fn) => setTimeout(fn, 1500)))(() => ['tools', 'projects', 'workflow', 'assistant'].forEach((key) => pageLoaders[key]()))
})
onBeforeUnmount(() => {
  window.removeEventListener('storage', syncSession)
  window.removeEventListener('pageshow', syncSession)
  document.removeEventListener('visibilitychange', syncVisibleSession)
  window.removeEventListener('projectlens:active-project-changed', syncActiveProject)
  window.removeEventListener('scroll', syncBackToTop)
  revealObserver?.disconnect()
})
</script>

<template>
  <Transition name="page-transition" mode="out-in">
    <div :key="isConsolePage ? 'console' : page" class="app-page">
      <PortalPage v-if="page === 'portal'" :user="user" @auth="openAuth" @navigate="navigate" />
      <AppShell v-else-if="isConsolePage" :user="user" v-bind="consoleMeta" @navigate="navigate" @logout="logout">
        <Transition name="console-content" mode="out-in">
          <div :key="`${page}-${activeProject?.id || 'none'}`" class="console-content-page">
            <ToolHub v-if="page === 'tools'" embedded :user="user" @navigate="navigate" @logout="logout" />
            <WorkspaceProjects v-else-if="page === 'projects'" :user="user" :requested-tool="requestedProjectTool" @navigate="navigate" />
            <AccountMembership v-else-if="page === 'membership'" :user="user" @navigate="navigate" />
            <ProjectLibrary v-else-if="page === 'workflow-projects'" embedded :user="user" kind="workflow" @navigate="navigate" @logout="logout" />
            <ProjectLibrary v-else-if="page === 'review-projects'" embedded :user="user" kind="review" @navigate="navigate" @logout="logout" />
            <WorkflowStudio v-else-if="page === 'workflow'" embedded :user="user" :project="activeProject" @navigate="navigate" @logout="logout" />
            <ReviewTool v-else-if="page === 'review'" embedded :user="user" :project="activeProject" @navigate="navigate" @logout="logout" />
            <IterationAnalysis v-else-if="page === 'analysis'" embedded :user="user" :project="activeProject" @navigate="navigate" @logout="logout" />
            <DefenseCoach v-else-if="page === 'coach'" embedded :user="user" :project="activeProject" @navigate="navigate" @logout="logout" />
            <IntegrationsPage v-else-if="page === 'mcp' || page === 'api'" :view="page" :user="user" @navigate="navigate" />
            <ProjectAssistant v-else-if="page === 'assistant'" :user="user" :project="activeProject" @navigate="navigate" />
          </div>
        </Transition>
      </AppShell>
      <SubscriptionPage v-else-if="page === 'pricing'" :user="user" @navigate="navigate" @logout="logout" @auth="openAuth" />
      <AdminPage v-else-if="page === 'admin'" :user="user" @navigate="navigate" @logout="logout" @authenticated="adminAuthenticated" />
    </div>
  </Transition>
  <CommandPalette :user="token ? user : null" :page="page" @navigate="navigate" @logout="logout" />
  <ToastHost />
  <AuthModal v-if="authOpen" :initial-mode="authMode" @close="authOpen = false" @authenticated="authenticated" />
  <div id="aliyun-captcha-element" class="aliyun-captcha-element" aria-hidden="true"></div>
  <button id="aliyun-captcha-trigger" class="aliyun-captcha-trigger" type="button" tabindex="-1" aria-hidden="true"></button>
  <Transition name="back-to-top">
    <button v-if="showBackToTop" class="back-to-top-button" type="button" title="返回顶部" aria-label="返回页面顶部" @click="backToTop"><ArrowUp :size="19" /></button>
  </Transition>
</template>
