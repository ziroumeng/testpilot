# TestPilot · 测试专属 AI 工作台

<!-- 推送到 GitHub 后取消下面注释，并把 OWNER/REPO 换成你的仓库地址，即可显示 CI 状态徽章 -->
<!-- [![CI](https://github.com/OWNER/REPO/actions/workflows/ci.yml/badge.svg)](https://github.com/OWNER/REPO/actions) -->

面向软件测试工程师的个人质量工作平台：把 **测试用例、Bug / 日志 / SQL 分析、回归清单、测试报告、知识库** 串成一条完整链路，用大模型把零散的分析、造例、排查、报告工作自动化。

> 定位：个人单机工作台（本地运行，SQLite 存储），前后端分离的 TypeScript 全栈项目。

## 功能模块

| 模块 | 说明 |
| --- | --- |
| 01 工作台首页 | 6 项质量指标（待补充 / 待审核 / 执行中 / 阻塞 / 高风险 / 不可上线）、快捷入口、数据资产统计、最近任务 |
| 02 快捷任务 | 勾选一种或多种任务（生成用例 / Bug 分析 / 日志分析 / SQL 分析 / 生成回归清单），共享上下文、自动拆成父子任务，右侧实时提示缺失信息 |
| 03 用例库 | 按 项目 → 模块 → 子模块 的模块树组织；支持手工新增、智能生成、执行记录、状态流转、导出 XLSX。**执行记录**支持导入 Playwright HTML 报告（本机路径或上传，可指定报告目录 / 按 project 过滤）和视造 CSV 结果文件（预扣校验 / 实扣抽测 / 计费校验多表头），同名用例自动关联并同步状态，导入批次可查看与删除 |
| 04 Bug 分析 | 输入现象 / 复现步骤 / 预期结果，输出影响模块、证据链、可能原因、排查路径、回归范围、修复建议 |
| 05 日志分析 | 还原调用链与异常节点：异常摘要、关键时间线、错误片段、可能原因、排查建议 |
| 06 SQL 分析 | 正确性、性能风险、影响范围、优化建议、审核结论 |
| 07 回归测试 | 从 P0/P1 用例 + 已发布的历史 Bug / 回归规则生成回归清单，逐项标记 通过 / 失败 / 阻塞 / 未执行，带进度统计、复制清单、导出 XLSX；也可从 AI 生成的回归范围任务导入 |
| 08 测试报告 | 勾选用例、分析任务、回归清单、知识条目作为来源，由 AI 按统一模板汇总为 Markdown 测试报告并给出上线结论；支持导出 **Word（.docx）** 和 **Markdown（.md）** |
| 09 知识库 | 历史 Bug 库、SQL 经验库、日志规律库、回归规则库、业务规则库；带版本、审核（待审核 / 已发布 / 已撤销）；分析结论可一键「入库为经验」 |
| 10 全链路任务 | 父任务 / 子任务全链路视图：查看输入输出、补充上下文、审核、重新分析、入库、导入回归 |
| 11 配置中心 | 三级模块维护、大模型接口与按任务类型选择模型、输出模板说明 |

## 技术栈

- **前端**：React 19 + Vite 6 + TypeScript，手写 CSS（无 UI 库）
- **后端**：Node.js 24 + Express 5 + TypeScript（`tsx` 运行）
- **数据库**：SQLite + Prisma ORM 6（改 `DATABASE_URL` 即可切换 PostgreSQL）
- **校验**：Zod
- **鉴权**：JWT（`jsonwebtoken`）+ bcrypt 密码哈希
- **AI**：OpenAI 兼容协议 `/v1/chat/completions`（可在配置中心切换网关与模型）
- **测试**：Vitest + Supertest（44 个接口测试）、`docx`（报告导出 Word）、`jszip`（解析 Playwright HTML 报告内嵌 zip）

## 架构

```
web (React + Vite + TS)
  │  /api/*  (fetch + Bearer JWT)
  ▼
server (Express 5 + TS)
  ├── middleware/auth.ts      JWT 鉴权
  ├── routes/*.ts             REST 路由（auth / nodes / cases / tasks / knowledge / regressions / reports / config / home）
  ├── services/taskRunner.ts  AI 任务异步执行（执行中 → 待审核 / 失败 / 待补充）、父子任务状态汇总、生成用例落库
  ├── prompts.ts              6 类任务的系统提示词 + 输入完整度规则
  ├── ai.ts                   OpenAI 兼容调用 + 宽松 JSON 解析（兼容 ```json 代码块）
  └── helpers.ts              模块子树、配置读取、输出转文本等
  │
  ▼
Prisma ORM → SQLite (data/testpilot.db)
```

### 关键设计

- **输入完整度检查**：每类任务定义必填信息规则（如 Bug 分析要求「问题现象 + 复现步骤 + 预期结果」），完整度 < 60% 时任务进入「待补充」且**不会调用 AI**，避免模型编造缺失信息。
- **异步任务 + 轮询**：创建任务立即返回，AI 调用在后台执行，前端轮询任务状态；组合任务自动拆成子任务并汇总父任务状态（执行中 / 待补充 / 待审核 / 已完成 / 已退回 / 失败）。
- **结构化输出**：5 类分析任务要求模型输出固定字段的 JSON，服务端做宽松解析（去掉代码块、截取首尾括号）并做字段兜底；测试报告输出 Markdown。
- **数据联动**：生成用例 → 用例库；用例执行结果 → 执行记录；回归项状态变更 → 同步用例状态与执行记录；分析结论 → 知识库；多来源 → 统一测试报告。
- **执行结果导入**：Playwright HTML 报告的 `index.html` 内嵌 base64 zip，服务端解压后读取 `report.json` 的 `files[].tests[]`；`expected→通过 / unexpected→失败 / flaky→通过（重试后通过）/ skipped→跳过`。CSV 解析兼容带引号、BOM 的表头变体，按「结果」列映射状态（通过/一致→通过，失败/不一致→失败），`板块/模型/规格`（或 `模型/计费项/规格`）拼成标题，`运行次数`追加区分。导入记录写入 `case_runs`（`caseId` 可空，带来源、分组、详情、耗时、批次号），标题与本地用例完全一致的自动关联并同步用例状态。
- **报告导出**：`docx` 库把报告 Markdown 转成 Word 文档（标题层级、列表、粗体、行内代码），`format=md` 返回带元信息头（版本/上线结论/来源）的 Markdown。
- **按任务类型选模型**：配置中心可为每类任务分别指定模型（默认 `claude-sonnet-5-5`），未指定时回退默认模型。

## 目录结构

```
Testpilot/
├── prisma/schema.prisma       数据模型（User / Node / Case / CaseRun / Task / Knowledge / Regression / RegressionItem / Report / Config）
├── server/
│   ├── index.ts               入口：加载 .env、种子数据、启动监听
│   ├── app.ts                 createApp({ db, ai }) 工厂，便于测试注入假 AI
│   ├── routes/                各模块 REST 路由
│   ├── services/
│   │   ├── taskRunner.ts      AI 任务执行器
│   │   ├── imports.ts         执行记录导入（CSV 解析 / Playwright 报告解压 / 落库关联）
│   │   └── reportExport.ts    测试报告导出（docx / Markdown）
│   ├── prompts.ts             任务提示词与完整度规则
│   ├── ai.ts                  LLM 调用与 JSON 解析
│   └── helpers.ts
├── web/
│   └── src/
│       ├── App.tsx            hash 路由 + 侧边栏布局
│       ├── api.ts             fetch 封装、下载、401 处理
│       ├── components.tsx     NodeSelect / Badge / OutputView / Markdown / CompletenessPanel 等
│       └── pages/             Home / QuickTask / Cases / Analysis / Regression / Reports / Knowledge / Tasks / Config / Login
├── test/api.test.ts           Vitest + Supertest 接口测试
├── scripts/
│   ├── smoke-ai.mjs           真实 AI 端到端冒烟脚本
│   └── smoke-imports.mjs      真实文件导入 + 报告导出冒烟脚本（需先启动服务）
└── data/testpilot.db          本地 SQLite 数据（已 gitignore）
```

## 快速开始

环境要求：Node.js ≥ 22.5（推荐 24）、npm。

```bash
npm install
cp .env.example .env          # 按需修改 PORT / JWT_SECRET / ADMIN_PASSWORD / AI 配置
npm run db:push               # 建表（SQLite，首次生成 data/testpilot.db）
npm start                     # 构建前端并启动服务
```

打开 <http://localhost:5180>，默认账号 `admin / admin123`（在 `.env` 中修改）。

开发模式（两个终端，前端热更新）：

```bash
npm run dev:server            # 后端 :5180
npm run dev:web               # Vite :5173，代理 /api → :5180
```

### 环境变量（.env）

| 变量 | 说明 |
| --- | --- |
| `PORT` | 服务端口，默认 5180 |
| `DATABASE_URL` | Prisma 数据源，默认 `file:../data/testpilot.db` |
| `JWT_SECRET` | JWT 签名密钥 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 首次启动种子管理员账号 |
| `AI_BASE_URL` / `AI_API_KEY` | AI 网关地址与 Key（首次启动写入数据库，之后以页面「配置中心 → 大模型」为准） |
| `AI_MODEL_DEFAULT` / `AI_MODEL_CHECK` | 默认模型 / 轻量校验模型 |

## 测试

```bash
npm test                      # Vitest + Supertest：44 个接口测试（使用独立的 prisma/test.db）
npm run typecheck             # 前后端 TypeScript 类型检查
npm run smoke                 # 真实 AI 端到端冒烟（需先 npm start 启动服务）
npm run smoke:imports         # 真实文件导入 + 报告导出冒烟（默认导入视造工程的 Playwright 报告和一份 CSV）
```

接口测试覆盖：鉴权、模块树校验、完整度检查与待补充、AI 任务执行与 JSON 解析、父子任务拆解、用例生成落库与筛选、执行记录、XLSX 导出、知识库版本与发布、回归清单生成与联动、报告来源汇总、按任务类型选模型、首页看板统计、CSV / Playwright 报告导入（内容与路径两种方式、多表头、状态映射、用例关联、批次删除、错误输入）、报告导出 Markdown / Word。

## API 一览

| 分组 | 主要接口 |
| --- | --- |
| 鉴权 | `POST /api/auth/login`、`GET /api/auth/me` |
| 首页 | `GET /api/home` |
| 模块 | `GET/POST /api/nodes`、`PUT/DELETE /api/nodes/:id` |
| 用例 | `GET/POST /api/cases`、`PUT/DELETE /api/cases/:id`、`POST /api/cases/:id/runs`、`GET /api/cases/export`、`GET /api/case-runs` |
| 任务 | `POST /api/tasks/check`、`POST /api/tasks`、`POST /api/tasks/quick`、`GET /api/tasks`、`GET/PUT/DELETE /api/tasks/:id`、`POST /api/tasks/:id/run`、`POST /api/tasks/:id/review`、`POST /api/tasks/:id/to-knowledge` |
| 知识 | `GET/POST /api/knowledge`、`PUT/DELETE /api/knowledge/:id` |
| 回归 | `GET/POST /api/regressions`、`POST /api/regressions/generate`、`POST /api/regressions/from-task`、`PUT/DELETE /api/regressions/:id`、`PUT /api/regressions/items/:id`、`GET /api/regressions/:id/export` |
| 报告 | `GET/POST /api/reports`、`GET/DELETE /api/reports/:id`、`GET /api/reports/:id/export?format=docx\|md` |
| 导入 | `GET/POST /api/imports`、`DELETE /api/imports/:id`（`source: playwright\|csv`，`mode: path\|content`，可选 `nodeId`、`projectName`） |
| 配置 | `GET/PUT /api/config`、`GET /api/config/models` |

除 `/api/health`、`/api/auth/login` 外均需 `Authorization: Bearer <token>`。

## 持续集成（GitHub Actions）

`.github/workflows/ci.yml` 在每次 push / PR 时自动执行：

1. 安装依赖（`npm ci`）
2. 生成 Prisma Client（`npx prisma generate`）
3. 跑接口测试（`npm test`，使用独立的 `prisma/test.db`，不依赖本地数据库和 AI Key）
4. 前后端类型检查（`npm run typecheck`）
5. 构建前端（`npm run build`）

### 提交到 GitHub

```bash
git remote add origin https://github.com/<你的用户名>/testpilot.git
git push -u origin main
```

推送后打开仓库的 **Actions** 标签页即可看到 CI 运行结果；把 README 顶部注释掉的徽章行取消注释并替换 `OWNER/REPO`，就能在 README 显示 CI 状态。

> `.env`、`data/*.db`、`prisma/*.db` 已在 `.gitignore` 中忽略，API Key 和本地数据不会被提交。

## 后续可扩展

- 对接自动化测试结果（如 Playwright / pytest 的 CSV、JUnit XML），自动写入「执行记录」与「回归测试」
- 报告导出 docx / PDF
- 知识库批量导入、引用关系与检索
- Docker 部署、切换 PostgreSQL、GitHub Actions 跑测试与类型检查
