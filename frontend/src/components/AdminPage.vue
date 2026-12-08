<script setup>
import { computed, onMounted, ref, watch } from "vue";
import {
  Activity,
  ArrowLeft,
  Crown,
  KeyRound,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  Search,
  ServerCog,
  ShieldCheck,
  Trash2,
  UserRoundCheck,
  Users,
  X,
} from "lucide-vue-next";
import SiteFooter from "./SiteFooter.vue";
import { api } from "../api";
import { captchaRequestHeaders, refreshAliyunCaptcha, verifyWithAliyunCaptcha } from "../aliyunCaptcha";

const props = defineProps({ user: Object });
const emit = defineEmits(["navigate", "logout", "authenticated"]);
const overview = ref(null);
const query = ref("");
const error = ref("");
const saving = ref("");
const pendingChanges = ref({});
const saveMessage = ref("");
const username = ref("admin");
const password = ref("");
const loggingIn = ref(false);
const localAdmin = ref(null);
const passwordUser = ref(null);
const newPassword = ref("");
const confirmPassword = ref("");
const createOpen = ref(false);
const createForm = ref({
  name: "",
  email: "",
  password: "",
  role: "user",
  plan: "free",
});
const aiProviders = ref([]);
const providerBusy = ref("");
const providerMessages = ref({});
const adminView = ref("overview");
const admin = computed(() =>
  props.user?.role === "admin" ? props.user : localAdmin.value,
);
const userFilter = ref("all");
const userFilters = [
  { id: "all", label: "全部" },
  { id: "free", label: "Free" },
  { id: "pro", label: "Pro" },
  { id: "team", label: "Team" },
  { id: "admin", label: "管理员" },
  { id: "suspended", label: "已暂停" },
];
function matchesFilter(user, id = userFilter.value) {
  if (id === "all") return true;
  if (id === "admin") return user.role === "admin";
  if (id === "suspended") return user.status === "suspended";
  return user.plan === id;
}
const filterCount = (id) => (overview.value?.users || []).filter((user) => matchesFilter(user, id)).length;
const planMix = computed(() => {
  const users = overview.value?.users || [];
  const total = users.length || 1;
  const tones = { free: "#c5caff", pro: "#5b5cf0", team: "#0ea5b7" };
  let offset = 0;
  return ["free", "pro", "team"].map((plan) => {
    const count = users.filter((user) => user.plan === plan).length;
    const share = (count / total) * 100;
    const item = { plan, count, share, color: tones[plan], offset };
    offset += share;
    return item;
  });
});
const planGradient = computed(() =>
  `conic-gradient(${planMix.value.map((item) => `${item.color} ${item.offset}% ${item.offset + item.share}%`).join(", ")})`,
);
const topUsage = computed(() =>
  [...(overview.value?.users || [])]
    .map((user) => ({
      id: user.id,
      name: user.name,
      used: user.usage?.used?.total || 0,
      limit: user.usage?.limits?.total || 1,
    }))
    .sort((a, b) => b.used / b.limit - a.used / a.limit)
    .slice(0, 5),
);
const usagePercent = (item) => Math.min(100, Math.round((item.used / (item.limit || 1)) * 100));
const filteredUsers = computed(() =>
  (overview.value?.users || []).filter((user) => matchesFilter(user)).filter((user) =>
    `${user.name}${user.email}${user.id}`
      .toLowerCase()
      .includes(query.value.toLowerCase()),
  ),
);
const dateText = (value) =>
  value ? new Date(value).toLocaleDateString("zh-CN") : "长期有效";

async function load() {
  if (!admin.value) return;
  error.value = "";
  try {
    const [overviewResult, providerResult] = await Promise.all([
      api("/admin/overview"),
      api("/admin/ai-providers"),
    ]);
    overview.value = overviewResult;
    aiProviders.value = providerResult.map((item) => ({
      ...item,
      apiKey: "",
      models: [],
    }));
  } catch (e) {
    error.value = e.message;
  }
}
async function saveProvider(provider) {
  providerBusy.value = `${provider.id}-save`;
  error.value = "";
  try {
    const updated = await api(`/admin/ai-providers/${provider.id}`, {
      method: "PUT",
      body: JSON.stringify({
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        model: provider.model,
        visionModel: provider.visionModel,
        embeddingModel: provider.embeddingModel,
        enabled: provider.enabled,
      }),
    });
    Object.assign(provider, updated, { apiKey: "" });
    providerMessages.value = {
      ...providerMessages.value,
      [provider.id]: "配置已保存",
    };
  } catch (e) {
    error.value = e.message;
  } finally {
    providerBusy.value = "";
  }
}
async function fetchModels(provider) {
  providerBusy.value = `${provider.id}-models`;
  error.value = "";
  try {
    const result = await api(`/admin/ai-providers/${provider.id}/models`, {
      method: "POST",
      body: JSON.stringify({
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
      }),
    });
    provider.models = [...new Set(result.models)];
    providerMessages.value = {
      ...providerMessages.value,
      [provider.id]: `获取到${result.models.length}个模型`,
    };
  } catch (e) {
    error.value = e.message;
  } finally {
    providerBusy.value = "";
  }
}
async function testProvider(provider) {
  providerBusy.value = `${provider.id}-test`;
  error.value = "";
  try {
    const result = await api(`/admin/ai-providers/${provider.id}/test`, {
      method: "POST",
      body: JSON.stringify({
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        model: provider.model,
      }),
    });
    providerMessages.value = {
      ...providerMessages.value,
      [provider.id]: `测试成功：${result.message}`,
    };
  } catch (e) {
    error.value = e.message;
  } finally {
    providerBusy.value = "";
  }
}
function providerModelOptions(provider) {
  return [
    ...new Set([provider.model, ...(provider.models || [])].filter(Boolean)),
  ];
}
async function loginAdmin() {
  loggingIn.value = true;
  error.value = "";
  try {
    const captchaVerifyParam = await verifyWithAliyunCaptcha();
    const result = await api("/auth/login", {
      method: "POST",
      headers: captchaRequestHeaders(captchaVerifyParam),
      body: JSON.stringify({ email: username.value, password: password.value }),
    });
    if (result.user.role !== "admin")
      throw new Error("该账号没有管理后台权限。");
    localAdmin.value = result.user;
    emit("authenticated", result);
    await load();
  } catch (e) {
    error.value = e.message;
  } finally {
    refreshAliyunCaptcha();
    loggingIn.value = false;
  }
}
async function updateUser(user, changes) {
  saving.value = user.id;
  error.value = "";
  try {
    const updated = await api(`/admin/users/${user.id}`, {
      method: "PATCH",
      body: JSON.stringify(changes),
    });
    overview.value.users = overview.value.users.map((item) =>
      item.id === user.id ? updated : item,
    );
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = "";
  }
}
function openPasswordDialog(user) {
  passwordUser.value = user;
  newPassword.value = "";
  confirmPassword.value = "";
  error.value = "";
}
function closePasswordDialog() {
  passwordUser.value = null;
}
async function changePassword() {
  if (newPassword.value.length < 6)
    return (error.value = "新密码不能少于6位。");
  if (newPassword.value !== confirmPassword.value)
    return (error.value = "两次输入的密码不一致。");
  await updateUser(passwordUser.value, { password: newPassword.value });
  if (!error.value) {
    saveMessage.value = `已修改${passwordUser.value.name}的密码。`;
    closePasswordDialog();
  }
}
async function deleteUser(user) {
  if (user.id === admin.value.id)
    return (error.value = "不能删除当前登录的管理员账号。");
  if (
    !window.confirm(
      `确定删除用户“${user.name}”吗？该用户的项目数据也会一并删除，此操作不可撤销。`,
    )
  )
    return;
  saving.value = user.id;
  error.value = "";
  saveMessage.value = "";
  try {
    await api(`/admin/users/${user.id}`, { method: "DELETE" });
    delete pendingChanges.value[user.id];
    await load();
    saveMessage.value = `已删除用户${user.name}。`;
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = "";
  }
}
function openCreateDialog() {
  createForm.value = {
    name: "",
    email: "",
    password: "",
    role: "user",
    plan: "free",
  };
  error.value = "";
  createOpen.value = true;
}
async function createUser() {
  saving.value = "create";
  error.value = "";
  saveMessage.value = "";
  try {
    const created = await api("/admin/users", {
      method: "POST",
      body: JSON.stringify(createForm.value),
    });
    createOpen.value = false;
    await load();
    saveMessage.value = `已创建用户${created.name}。`;
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = "";
  }
}
function stageUser(user, changes) {
  overview.value.users = overview.value.users.map((item) =>
    item.id === user.id ? { ...item, ...changes } : item,
  );
  pendingChanges.value = {
    ...pendingChanges.value,
    [user.id]: { ...(pendingChanges.value[user.id] || {}), ...changes },
  };
  saveMessage.value = "";
}
async function saveChanges() {
  const entries = Object.entries(pendingChanges.value);
  if (!entries.length) return;
  saving.value = "all";
  error.value = "";
  saveMessage.value = "";
  try {
    for (const [id, changes] of entries) {
      const updated = await api(`/admin/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify(changes),
      });
      overview.value.users = overview.value.users.map((item) =>
        item.id === id ? updated : item,
      );
    }
    pendingChanges.value = {};
    saveMessage.value = `已保存${entries.length}位用户的更改。`;
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = "";
  }
}
function leaveAdmin() {
  localAdmin.value = null;
  emit("logout");
}
watch(admin, load);
onMounted(load);
</script>

<template>
  <div v-if="!admin" class="admin-login-page">
    <button class="admin-home-button" @click="$emit('navigate', 'portal')">
      <ArrowLeft :size="16" />返回首页
    </button>
    <section class="admin-login-panel">
      <div class="admin-login-brand">
        <span><img src="/brand/brand-mark.png" alt="" /></span>
        <div><strong>ProjectLens Admin</strong><small>管理后台</small></div>
      </div>
      <span class="admin-login-icon"><LockKeyhole :size="24" /></span>
      <p class="kicker">ADMIN ACCESS</p>
      <h1>管理员登录</h1>
      <p>管理用户、会员订阅、账户状态与平台用量。</p>
      <form @submit.prevent="loginAdmin">
        <label
          >管理员用户名<input
            v-model="username"
            autocomplete="username"
            placeholder="admin" /></label
        ><label
          >密码<input
            v-model="password"
            type="password"
            autocomplete="current-password"
            placeholder="请输入管理员密码"
        /></label>
        <p v-if="error" class="error-message">{{ error }}</p>
        <button class="button button-primary button-wide" :disabled="loggingIn">
          {{ loggingIn ? "正在登录..." : "进入管理后台" }}
        </button>
      </form>
    </section>
    <SiteFooter />
  </div>

  <div v-else class="admin-shell">
    <aside class="admin-sidebar">
      <div class="admin-brand">
        <span><img src="/brand/brand-mark.png" alt="" /></span>
        <div><strong>ProjectLens</strong><small>ADMIN CONSOLE</small></div>
      </div>
      <nav>
        <button
          :class="{ active: adminView === 'overview' }"
          @click="adminView = 'overview'"
        >
          <LayoutDashboard :size="18" />控制台总览
        </button>
        <button
          :class="{ active: adminView === 'models' }"
          @click="adminView = 'models'"
        >
          <ServerCog :size="18" />模型API配置
        </button>
        <button @click="$emit('navigate', 'portal')">
          <ArrowLeft :size="18" />返回网站首页
        </button>
      </nav>
      <div class="admin-profile">
        <ShieldCheck :size="27" />
        <div>
          <strong>{{ admin.name }}</strong><small>{{
            admin.username || admin.email
          }}</small>
        </div>
        <button title="退出后台" @click="leaveAdmin">
          <LogOut :size="16" />
        </button>
      </div>
    </aside>
    <section class="admin-main">
      <header class="admin-header">
        <div>
          <p>DuTeam / ProjectLens</p>
          <h1>{{ adminView === "models" ? "模型API配置" : "管理后台" }}</h1>
        </div>
        <div class="admin-header-actions">
          <span v-if="saveMessage">{{ saveMessage }}</span><button
            class="button button-primary"
            :disabled="!Object.keys(pendingChanges).length || saving === 'all'"
            @click="saveChanges"
          >
            <Save :size="16" />{{
              saving === "all"
                ? "保存中..."
                : `保存更改${Object.keys(pendingChanges).length ? ` (${Object.keys(pendingChanges).length})` : ""}`
            }}</button
          ><button
            class="button button-ghost"
            @click="$emit('navigate', 'portal')"
          >
            <ArrowLeft :size="16" />返回首页
          </button>
        </div>
      </header>
      <main class="admin-page">
        <p v-if="error" class="error-banner">{{ error }}</p>
        <template v-if="overview && adminView === 'overview'"
          ><section class="admin-stats">
            <article>
              <span><Users :size="20" /></span>
              <div>
                <small>注册用户</small
                ><strong>{{ overview.stats.users }}</strong>
              </div>
            </article>
            <article>
              <span><Crown :size="20" /></span>
              <div>
                <small>付费会员</small
                ><strong>{{ overview.stats.paid }}</strong>
              </div>
            </article>
            <article>
              <span><Activity :size="20" /></span>
              <div>
                <small>评审项目</small
                ><strong>{{ overview.stats.projects }}</strong>
              </div>
            </article>
            <article>
              <span><ShieldCheck :size="20" /></span>
              <div>
                <small>暂停账号</small
                ><strong>{{ overview.stats.suspended }}</strong>
              </div>
            </article>
          </section>
          <section class="admin-insights">
            <article class="admin-insight">
              <header><h3>会员构成</h3><small>按当前用户统计</small></header>
              <div class="admin-donut-wrap">
                <div class="admin-donut" :style="{ background: planGradient }"><span><strong>{{ overview.users.length }}</strong><small>用户</small></span></div>
                <ul>
                  <li v-for="item in planMix" :key="item.plan"><i :style="{ background: item.color }"></i>{{ item.plan.toUpperCase() }}<b>{{ item.count }}</b><em>{{ Math.round(item.share) }}%</em></li>
                </ul>
              </div>
            </article>
            <article class="admin-insight">
              <header><h3>周期用量 Top 5</h3><small>按限额占用比例排序</small></header>
              <div class="admin-usage-list">
                <div v-for="item in topUsage" :key="item.id"><span>{{ item.name }}</span><i><b :class="{ hot: usagePercent(item) >= 80 }" :style="{ width: usagePercent(item) + '%' }"></b></i><em>{{ usagePercent(item) }}%</em></div>
                <p v-if="!topUsage.length">暂无用量数据</p>
              </div>
            </article>
          </section>
          <section class="admin-users">
            <div class="admin-table-head">
              <div><h2>用户与订阅</h2></div>
              <label
                ><Search :size="16" /><input
                  v-model="query"
                  placeholder="搜索姓名、邮箱或ID" /></label
              ><button
                class="button button-primary admin-create-button"
                @click="openCreateDialog"
              >
                <Plus :size="16" />创建用户</button
              ><button class="icon-button" title="刷新" @click="load">
                <RefreshCw :size="17" />
              </button>
            </div>
            <div class="admin-filter-chips">
              <button v-for="chip in userFilters" :key="chip.id" :class="{ active: userFilter === chip.id }" @click="userFilter = chip.id">{{ chip.label }}<b>{{ filterCount(chip.id) }}</b></button>
            </div>
            <div class="admin-table">
              <div class="admin-row admin-row-header">
                <span>用户</span><span>会员</span><span>到期时间</span
                ><span>周期用量</span><span>角色</span><span>状态</span
                ><span>操作</span>
              </div>
              <div
                v-for="item in filteredUsers"
                :key="item.id"
                class="admin-row"
                :class="{ pending: pendingChanges[item.id] }"
              >
                <span class="admin-person"
                  ><i>{{ item.name.slice(0, 1) }}</i
                  ><b
                    >{{ item.name }}<small>{{ item.email }}</small></b
                  ></span
                ><span
                  ><select
                    :value="item.plan"
                    @change="stageUser(item, { plan: $event.target.value })"
                  >
                    <option value="free">Free</option>
                    <option value="pro">Pro</option>
                    <option value="team">Team</option>
                  </select></span
                ><span>{{ dateText(item.expiresAt) }}</span
                ><span
                  ><b>{{ item.usage.used.total }}</b> /
                  {{ item.usage.limits.total }}</span
                ><span
                  ><select
                    :value="item.role"
                    @change="stageUser(item, { role: $event.target.value })"
                  >
                    <option value="user">用户</option>
                    <option value="admin">管理员</option>
                  </select></span
                ><span
                  ><select
                    :value="item.status"
                    @change="stageUser(item, { status: $event.target.value })"
                  >
                    <option value="active">正常</option>
                    <option value="suspended">暂停</option>
                  </select></span
                ><span class="admin-row-actions"
                  ><button
                    class="admin-action-button"
                    title="修改密码"
                    :disabled="saving === item.id"
                    @click="openPasswordDialog(item)"
                  >
                    <KeyRound :size="15" /></button
                  ><button
                    class="admin-action-button"
                    title="重置用量"
                    :disabled="saving === item.id"
                    @click="updateUser(item, { resetUsage: true })"
                  >
                    <UserRoundCheck :size="15" /></button
                  ><button
                    class="admin-action-button danger"
                    title="删除用户"
                    :disabled="saving === item.id || item.id === admin.id"
                    @click="deleteUser(item)"
                  >
                    <Trash2 :size="15" /></button
                ></span>
              </div>
            </div></section
        ></template>
        <section v-else-if="adminView === 'models'" class="admin-ai-config">
          <div class="admin-table-head">
            <div>
              <h2>模型API配置</h2>
              <p>密钥仅保存在后端本地数据文件中，浏览器不会读取完整密钥。</p>
            </div>
            <button class="icon-button" title="刷新配置" @click="load">
              <RefreshCw :size="17" />
            </button>
          </div>
          <div class="admin-provider-grid">
            <article v-for="provider in aiProviders" :key="provider.id">
              <header>
                <div>
                  <strong>{{ provider.label }}</strong><small
                    :class="{ configured: provider.configured }"
                    >{{ provider.configured ? "已配置" : "暂未开放" }}</small
                  >
                </div>
                <label class="config-toggle"
                  ><input v-model="provider.enabled" type="checkbox" /><span
                    >启用</span
                  ></label
                >
              </header>
              <label
                >API地址<input
                  v-model.trim="provider.baseUrl"
                  placeholder="https://.../v1"
              /></label>
              <label
                >API密钥<input
                  v-model.trim="provider.apiKey"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="provider.keyPreview || '输入API密钥'"
              /></label>
              <label
                >默认模型
                <div class="admin-model-row">
                  <select v-model="provider.model">
                    <option
                      v-for="model in providerModelOptions(provider)"
                      :key="model"
                      :value="model"
                    >
                      {{ model }}
                    </option></select
                  ><button
                    class="button button-ghost"
                    :disabled="providerBusy !== ''"
                    @click="fetchModels(provider)"
                  >
                    {{
                      providerBusy === `${provider.id}-models`
                        ? "获取中..."
                        : "获取模型"
                    }}
                  </button>
                </div>
                ></label
              >
              <label
                >视觉模型（多模态截图评审，留空则不启用）<input
                  v-model.trim="provider.visionModel"
                  placeholder="如 qwen-vl-max / gpt-4o-mini"
              /></label>
              <label
                >向量模型（RAG 稠密检索，留空使用本地向量）<input
                  v-model.trim="provider.embeddingModel"
                  placeholder="如 text-embedding-v3"
              /></label>
              <footer>
                <span>{{ providerMessages[provider.id] }}</span><button
                  class="button button-ghost"
                  :disabled="providerBusy !== ''"
                  @click="testProvider(provider)"
                >
                  {{
                    providerBusy === `${provider.id}-test`
                      ? "测试中..."
                      : "测试连接"
                  }}</button
                ><button
                  class="button button-primary"
                  :disabled="providerBusy !== ''"
                  @click="saveProvider(provider)"
                >
                  {{
                    providerBusy === `${provider.id}-save`
                      ? "保存中..."
                      : "保存配置"
                  }}
                </button>
              </footer>
            </article>
          </div>
        </section>
      </main>
      <SiteFooter />
    </section>
  </div>

  <div
    v-if="passwordUser"
    class="admin-dialog-backdrop"
    @click.self="closePasswordDialog"
  >
    <form class="admin-password-dialog" @submit.prevent="changePassword">
      <button
        type="button"
        class="icon-button dialog-close"
        title="关闭"
        @click="closePasswordDialog"
      >
        <X :size="17" /></button
      ><span class="admin-dialog-icon"><KeyRound :size="20" /></span>
      <h2>修改用户密码</h2>
      <p>为{{ passwordUser.name }}设置新的登录密码。</p>
      <label
        >新密码<input
          v-model="newPassword"
          type="password"
          autocomplete="new-password"
          placeholder="至少6位" /></label
      ><label
        >确认新密码<input
          v-model="confirmPassword"
          type="password"
          autocomplete="new-password"
          placeholder="再次输入新密码"
      /></label>
      <div class="admin-dialog-actions">
        <button
          type="button"
          class="button button-ghost"
          @click="closePasswordDialog"
        >
          取消</button
        ><button
          class="button button-primary"
          :disabled="saving === passwordUser.id"
        >
          {{ saving === passwordUser.id ? "保存中..." : "确认修改" }}
        </button>
      </div>
    </form>
  </div>
  <div
    v-if="createOpen"
    class="admin-dialog-backdrop"
    @click.self="createOpen = false"
  >
    <form
      class="admin-password-dialog admin-create-dialog"
      @submit.prevent="createUser"
    >
      <button
        type="button"
        class="icon-button dialog-close"
        title="关闭"
        @click="createOpen = false"
      >
        <X :size="17" /></button
      ><span class="admin-dialog-icon"><Plus :size="20" /></span>
      <h2>创建用户</h2>
      <p>创建可直接登录平台的新账号。</p>
      <div class="admin-create-grid">
        <label
          >姓名<input
            v-model="createForm.name"
            required
            placeholder="请输入用户姓名" /></label
        ><label
          >邮箱<input
            v-model="createForm.email"
            required
            type="email"
            autocomplete="off"
            placeholder="name@example.com" /></label
        ><label
          >初始密码<input
            v-model="createForm.password"
            required
            type="password"
            minlength="6"
            autocomplete="new-password"
            placeholder="至少6位" /></label
        ><label
          >用户角色<select v-model="createForm.role">
            <option value="user">普通用户</option>
            <option value="admin">管理员</option>
          </select></label
        ><label
          >会员套餐<select v-model="createForm.plan">
            <option value="free">Free</option>
            <option value="pro">Pro</option>
            <option value="team">Team</option>
          </select></label
        >
      </div>
      <div class="admin-dialog-actions">
        <button
          type="button"
          class="button button-ghost"
          @click="createOpen = false"
        >
          取消</button
        ><button class="button button-primary" :disabled="saving === 'create'">
          {{ saving === "create" ? "创建中..." : "创建用户" }}
        </button>
      </div>
    </form>
  </div>
</template>
