<div align="center">

<img src="frontend/public/brand/brand-mark.png" width="72" alt="ProjectLens" />

# DuTeam ProjectLens

**证据驱动的 AI 项目评审 Agent**：每一分，都有证据可查。

面向大学生竞赛与课程项目。一个会规划、会调用工具、会核验自己引用的评审 Agent，<br/>
按竞赛评分标准给出六维评分，并把每条结论回溯到项目原文。

[在线演示](https://dtpl.slatt.cn) · [AI 技术方案](#ai-技术方案) · [快速开始](#快速开始) · [MCP 与开放 API](#接口协议mcp-与开放-api)

![Vue](https://img.shields.io/badge/Vue-3-42b883) ![Vite](https://img.shields.io/badge/Vite-7-646cff) ![Node](https://img.shields.io/badge/Node.js-22+-339933) ![MCP](https://img.shields.io/badge/MCP-2025--06--18-5b5cf0) ![License](https://img.shields.io/badge/License-MIT-blue)

</div>

---

## 目录

- [解决什么问题](#解决什么问题)
- [核心功能](#核心功能)
- [AI 技术方案](#ai-技术方案)
- [接口协议：MCP 与开放 API](#接口协议mcp-与开放-api)
- [前端工程与交互体验](#前端工程与交互体验)
- [技术栈](#技术栈)
- [快速开始](#快速开始)
- [测试](#测试)
- [项目结构](#项目结构)
- [部署说明](#部署说明)
- [团队信息](#团队信息)

## 解决什么问题

学生团队备赛时，常常不知道项目在评委眼中处于什么水平，也不知道应该先补哪一块。通用 AI 对话能给建议，但存在三个问题：

| 问题 | 表现 | ProjectLens 的做法 |
| --- | --- | --- |
| **无依据** | 评分凭感觉，看不出依据的是材料里的哪一句 | RAG 检索原文，每条证据带片段编号 |
| **会编造** | 模型可能引用材料中根本不存在的内容 | 引用回溯核验，幻觉率过高时自动反思修正 |
| **不可复现** | 同一份材料多次评审，结果差异很大 | 固定评分细则 + 服务端按权重重算总分 + 版本留存 |

评审、迭代对比、答辩训练和项目助手共享同一个项目上下文，材料只需要整理一次。

## 核心功能

| 模块 | 说明 |
| --- | --- |
| **工具中心** | 项目仪表盘：当前项目评分、24 小时用量、上手清单、最近项目，以及 **AI 能力面板**（展示本项目真实的工具调用、检索、核验与 MCP 接入数据） |
| **工作流工作台** | 节点式画布（XYFlow）。运行时节点状态由 Agent 的真实执行阶段驱动，右侧轨迹面板实时展示计划、工具调用、命中片段、护栏告警与证据核验。内置 3 套模板，支持 ⌘↵ 运行、⌘S 保存、⌘Z 撤回 |
| **项目智能评审** | SSE 流式评审，实时显示 Agent 轨迹；六维加权评分、优先改进项、证据链（逐条标注是否已在原文核验）；每次评审自动生成新版本 |
| **迭代效果分析** | 评分走势折线图，点击任意版本即可与上一代对比维度变化与问题关闭情况 |
| **AI 答辩教练** | 综合 / 技术深挖 / 商业价值三套题库；计时、答题思路提示、语音作答；从表达结构、证据充分度、可信度三方面给出反馈 |
| **Duts 项目助手** | RAG 检索 + 流式回答 + `[C#]` 引用溯源，支持语音输入、朗读与一键复制 |
| **接口协议** | MCP 开放集成（接入状态 + 客户端配置）与 API 开放接口（接口目录 + 在线调试） |
| **PDF 评审报告** | 带品牌抬头、评分图表、证据链与改进任务 |
| **会员与管理后台** | Free / Pro / Team 三档，4 小时、24 小时、周期三个滚动窗口限额；后台管理用户、订阅、用量与模型配置，提供会员构成与用量 Top 5 洞察 |

## AI 技术方案

```mermaid
flowchart LR
  A[项目材料<br/>文档 / 表格 / 截图] --> B[RAG 知识库<br/>结构感知切块<br/>BM25 + 向量 + RRF]
  B --> C[Agent 规划<br/>结构化评审计划]
  C --> D{ReAct 工具循环<br/>Function Calling}
  D -->|search_materials| B
  D -->|inspect_github_repo| E[GitHub API]
  D -->|check_demo_site| F[在线演示]
  D -->|review_screenshots| G[视觉模型]
  D -->|record_dimension_score| H[维度评分]
  D --> I[流式生成<br/>结构化 JSON]
  I --> J[护栏校验<br/>引用回溯 · 分数重算]
  J -->|幻觉率 > 34%| K[反思修正]
  K --> J
  J --> L[可溯源评审报告]
  D -. SSE 实时推送 .-> M[前端 Agent 轨迹面板]
```

| 能力 | 实现 | 代码位置 |
| --- | --- | --- |
| **评审 Agent** | ReAct 循环，模型通过 Function Calling 自主决定调用哪些工具、调用几次（最多 10 轮）；先规划后执行；模型不支持工具调用时自动降级为固定工作流 | `backend/src/ai/agent.js` |
| **混合检索 RAG** | 按 Markdown 标题与段落切块（600 字，100 字重叠）；中文二元组 + 英文单词分词；BM25 与稠密向量双路召回，RRF(k=60) 融合；按评分维度做查询扩展；向量优先调用 `/embeddings`，不可用时降级为本地哈希向量 | `backend/src/ai/rag.js` |
| **工具集** | 材料检索、GitHub 仓库工程信号、在线演示可用性与耗时、技术信号覆盖分析、多模态截图评审、维度评分记录 | `backend/src/ai/tools.js` |
| **AI 安全与可控** | 提示词注入检测并用标签隔离不可信材料；**引用原文回溯核验**（二元组重合度 ≥ 0.6 才算通过）；幻觉率过高时自动反思；总分由服务端按权重重算，不采信模型给出的 total；身份证号、手机号、API Key 脱敏；访问外部 URL 时防 SSRF | `backend/src/ai/guard.js` |
| **流式输出** | 后端 SSE 推送阶段、计划、工具调用、思考、草稿、护栏与结果；前端用 fetch + ReadableStream 解析（可携带鉴权头） | `backend/src/index.js` `frontend/src/lib/sse.ts` |
| **多模态** | 工作流支持上传界面截图（浏览器端压缩到 1280px）交给视觉模型评审；助手与答辩教练支持语音输入，助手支持朗读（Web Speech API） | `WorkflowStudio.vue` `ProjectAssistant.vue` `DefenseCoach.vue` |
| **MCP Server** | 远程 MCP（Streamable HTTP）+ 本地 stdio 双形态，个人访问密钥鉴权，记录客户端接入状态供 Web 端展示 | `backend/src/mcp-remote.js` `backend/src/mcp-server.js` |

### 为什么这样选型

- **OpenAI 兼容协议**：同时支持 DeepSeek、通义千问、OpenAI，管理员可在后台切换；视觉模型和向量模型可单独配置。
- **自研轻量 RAG，不依赖向量数据库**：竞赛项目材料在几十万字以内，内存索引足够，部署只需一个 Node 进程。BM25 对专有名词（如 “RAG”“SSE”）召回准，向量检索补足语义相似，两路融合比单路更稳。
- **护栏放在服务端**：所有校验在后端完成，前端无法绕过；分数重算保证“权重 × 维度分”与总分严格一致。

## 接口协议：MCP 与开放 API

控制台左侧“接口协议”栏目提供两个页面。

### MCP 开放集成

ProjectLens 提供**远程 MCP 服务**（Streamable HTTP，JSON-RPC 2.0，协议版本 2025-06-18）。用户无需下载源码，三步即可在自己的 AI 客户端里调用评审能力：

1. **生成访问密钥**：登录后进入「接口协议 → MCP 开放集成」，点击“生成密钥”。密钥以 `plk_` 开头，只显示一次，服务端仅保存其 SHA-256 摘要，可随时重新生成或撤销。
2. **添加到客户端**：页面会自动填好服务地址和密钥，复制对应客户端的配置即可。
3. **开始使用**：在对话中说“列出我在 ProjectLens 的项目，并评审第一个”。

客户端连接后，页面与工具中心的能力面板会显示“已接入”，以及客户端名称、最近活跃时间和工具调用次数。

Claude Code：

```bash
claude mcp add --transport http projectlens https://<域名>/mcp --header "Authorization: Bearer plk_xxx"
```

Cursor（`~/.cursor/mcp.json`）：

```json
{
  "mcpServers": {
    "projectlens": {
      "url": "https://<域名>/mcp",
      "headers": { "Authorization": "Bearer plk_xxx" }
    }
  }
}
```

VS Code 使用 `"type": "http"` 的同样配置；Claude Desktop 可通过 `npx -y mcp-remote https://<域名>/mcp --header Authorization:${AUTH}` 桥接。

| 工具 | 作用 | 参数 |
| --- | --- | --- |
| `list_projects` | 列出账号下的项目及最近评审分数 | — |
| `review_project` | 六维评审，返回加权总分、维度评分与经过核验的证据（计入用量） | `project_id?` `text?` `name?` |
| `search_project` | BM25 + 向量混合检索，返回带编号的原文片段 | `query` `project_id?` `text?` |
| `inspect_github_repo` | 仓库提交数、语言、README、测试与 CI 等工程信号 | `url` |
| `check_demo_site` | 在线演示可用性与响应耗时（内置 SSRF 防护） | `url` |

安全边界：远程服务只能访问当前账号自己的项目，不提供读取服务器文件的能力；账号被暂停后密钥立即失效。

> 开发者本地部署时，也可使用 stdio 版 `node backend/src/mcp-server.js`（额外支持 `path` 参数读取本地目录）。

### API 开放接口

所有接口使用 `Authorization: Bearer <令牌>` 鉴权，调用计入账户用量。页面内可查看并复制访问令牌，每个接口都附带 cURL 示例，只读接口支持在线调试。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/projects` | 列出项目及最新评审 |
| `POST` | `/api/projects` | 创建项目 |
| `PUT` / `DELETE` | `/api/projects/:id` | 更新 / 删除项目 |
| `POST` | `/api/projects/:id/review` | 运行评审 Agent 并保存新版本；`stream: true` 时以 SSE 推送过程 |
| `POST` | `/api/reviews/agent` | 直接提交材料运行评审 Agent（SSE，不落库） |
| `POST` | `/api/assistant/stream` | 项目助手：RAG 检索 + 流式回答（SSE） |
| `POST` | `/api/projects/:id/defense/analyze` | 答辩回答分析 |
| `GET` | `/api/subscription` | 当前套餐与用量 |
| `GET` | `/api/integrations` | MCP 接入状态与服务地址 |
| `POST` / `DELETE` | `/api/integrations/mcp-key` | 生成 / 撤销个人 MCP 访问密钥 |
| `POST` | `/mcp` | 远程 MCP 端点（访问密钥或登录令牌鉴权） |

SSE 事件类型：`stage` `plan` `tool_call` `tool_result` `thought` `draft` `guard` `review` `project` `error` `done`。

```bash
curl -N -X POST 'http://localhost:4100/api/projects/<id>/review' \
  -H 'Authorization: Bearer <令牌>' \
  -H 'Content-Type: application/json' \
  -d '{ "providerId": "deepseek", "stream": true }'
```

## 前端工程与交互体验

- **统一设计系统**：`styles/design.css` 定义品牌色、阴影、圆角、焦点环与动效令牌，所有页面共用；遵循 `prefers-reduced-motion`。
- **全键盘可达**：⌘K / Ctrl+K 命令面板（页面跳转、切换项目、新建项目、运行与保存工作流，支持拼音搜索）；⌘B 折叠侧栏。
- **即时反馈**：全局 Toast 替代原生 `alert`；评审、保存、复制等操作都有明确结果提示。
- **门户首页**：可交互的“评审 Agent 实况”演示、产品导览（左侧轮播界面截图，右侧功能说明）、滚动标签带与数字统计。
- **响应式**：侧栏在窄屏收起为图标栏，手机端变为底部标签栏；门户与各页面适配移动端。
- **性能**：首屏只加载门户与应用外壳，其余页面通过 `defineAsyncComponent` 按需加载并显示骨架屏；空闲时预取高频页面；第三方库按稳定性分块，PDF / Excel / Word 解析库按需动态加载。首屏 JS 由 545 KB 降到 184 KB（未压缩，`vite build` 实测），下降约 66%。
- **类型安全**：AI 交互层（SSE 解析、轨迹状态、Toast、能力面板、接口页）使用 TypeScript，`vue-tsc` 类型检查。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | Vue 3（Composition API）、Vite 7、TypeScript、XYFlow、Lucide、marked + DOMPurify |
| 后端 | Node.js 22+、Express 5、JWT、bcryptjs、SQLite（better-sqlite3） |
| AI | OpenAI 兼容 Chat Completions / Embeddings、Function Calling、SSE、MCP |
| 工程 | npm workspaces、`node:test`、`vue-tsc`、路由级代码分割 |

## 快速开始

需要 **Node.js 22 或更高版本**（`better-sqlite3@13` 的要求）。使用 nvm 时：

```bash
# macOS / Linux（nvm）
nvm install 22 && nvm alias default 22
# Windows（nvm-windows，或直接从 nodejs.org 安装 22 LTS）
nvm install 22 && nvm use 22
```

> 支持 Windows 10/11（x64）与 macOS（Apple Silicon / Intel），浏览器建议 Chrome、Edge、Safari 最新版。依赖中的原生模块（`better-sqlite3`、Rollup）均提供两个平台的预编译包；**请不要把一台电脑上的 `node_modules` 复制到另一台电脑**，换设备后删除 `node_modules` 并执行 `npm ci`。

```bash
git clone https://github.com/Jinkra/DuTeam-ProjectLens.git
cd DuTeam-ProjectLens
npm install
cp backend/.env.example backend/.env      # Windows: copy backend\.env.example backend\.env
cp frontend/.env.example frontend/.env
npm run dev
```

打开 `http://localhost:5173`，API 默认运行在 `http://localhost:4100`。首次启动会创建管理员账号 `admin / admin123`。登录 `http://localhost:5173/admin`，在“模型 API 配置”中填写 API 地址、密钥和模型即可开始评审。

### 环境变量

见 `backend/.env.example`。至少需要修改 `JWT_SECRET`；公开部署前必须修改 `ADMIN_PASSWORD`。

| 变量 | 说明 |
| --- | --- |
| `PORT` | API 端口，默认 4100 |
| `JWT_SECRET` | JWT 签名密钥 |
| `WEB_ORIGINS` | 允许跨域的前端地址，逗号分隔 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` / `ADMIN_EMAIL` | 默认管理员 |
| `JUDGE_NAME` / `JUDGE_EMAIL` / `JUDGE_PASSWORD` / `JUDGE_PLAN` | 评委测试账号（可选） |
| `GITHUB_TOKEN` | 可选，提高 Agent 读取 GitHub 仓库时的 API 限额 |
| `MCP_PROVIDER` | MCP Server 使用的模型（deepseek / chatgpt / qwen） |
| `VITE_API_BASE_URL` | 前端访问的 API 地址（`frontend/.env`） |

模型密钥保存在已被 Git 忽略的 `backend/data/database.db` 中，管理接口只返回脱敏预览，**不会出现在仓库里**。

## 测试

```bash
npm test -w backend            # AI 内核单元测试 + Agent 端到端测试（本地 Mock 模型，不消耗额度）
npm run typecheck -w frontend  # vue-tsc 类型检查
npm run build                  # 生产构建
```

测试覆盖：中英混排分词、结构化切块、混合检索召回、提示词注入检测、脱敏、编造引用识别、分数重算，以及完整的“规划 → 流式工具调用 → 汇总 → 护栏”Agent 链路（校验 SSE 事件完整性）。

## 项目结构

```text
backend/
  src/
    ai/
      agent.js         评审 Agent（规划、ReAct 工具循环、流式汇总、反思）
      rag.js           混合检索引擎
      tools.js         Function Calling 工具集
      guard.js         安全护栏与引用核验
      llm.js           OpenAI 兼容客户端（流式、工具调用、embeddings）
    mcp-remote.js      远程 MCP（Streamable HTTP）
    mcp-server.js      MCP Server（stdio）
    index.js           Express API 与 SSE 接口
    assistant.js       项目助手（RAG + 流式）
    store.js           SQLite 存储与集成状态
  test/                node:test 测试
frontend/
  src/
    styles/design.css  设计系统
    lib/               sse.ts / trace.ts / toast.ts
    components/
      PortalHero.vue          门户首屏与 Agent 实况演示
      AppShell.vue            控制台外壳（侧栏、项目切换）
      CommandPalette.vue      ⌘K 命令面板
      ToolHub.vue             工具中心
      AiCapabilityPanel.vue   AI 能力面板
      WorkflowStudio.vue      工作流工作台
      AgentTrace.vue          Agent 轨迹面板
      ReviewTool.vue          项目智能评审
      IterationAnalysis.vue   迭代效果分析
      DefenseCoach.vue        AI 答辩教练
      ProjectAssistant.vue    Duts 项目助手
      IntegrationsPage.vue    MCP 开放集成 / API 开放接口
      AdminPage.vue           管理后台
```

## 部署说明

- SQLite 适用于单实例部署。多实例或高并发场景建议迁移到 PostgreSQL，并配合向量数据库与异步任务队列。
- 反向代理需要关闭 SSE 接口（`/api/reviews/agent`、`/api/assistant/stream`、`/api/projects/:id/review`）的响应缓冲；接口已设置 `X-Accel-Buffering: no`。
- 反向代理需同时转发 `/api` 与 `/mcp` 到后端。
- MCP Server 与 API 共用同一个 SQLite 数据库；接入状态写入独立的 `integrations` 表，两个进程不会互相覆盖数据。

## 团队信息

| 成员 | 身份 |
| --- | --- |
| 杜邦郡 | 队长 |
| 王笛鸥 | 队员 |
| 于皓宇 | 队员 |

指导教师：曹文瑞

## License

[MIT](LICENSE)
