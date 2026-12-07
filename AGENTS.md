# BossOK 编码代理指南

本文件适用于整个仓库。BossOK 为多组独立的双人关系提供预算、记账和超支审批。
仓库使用 Node.js 24 和 npm workspaces。客户端为 uni-app、Vue 3、TypeScript，服务端为 Fastify、TypeScript、PostgreSQL。

## 项目结构

<!-- 路径、脚本或测试分发方式变化时同步更新本文。 -->

| 目录或文件 | 职责 |
| --- | --- |
| `app/src/main.ts`、`app/src/App.vue` | 客户端入口、应用生命周期和全局样式 |
| `app/src/pages/`、`app/src/pages.json` | 首页 `home`、账本 `ledger`、审批 `approval`、月度汇总 `summary`、我的 `profile`，以及页面和 Tab 注册 |
| `app/src/components/`、`app/src/static/icons/` | 跨页面 Vue 组件和 SVG/PNG 图标，运行时用 `/static/icons/...` 引用 |
| `app/src/application.ts`、`app/src/features/` | 应用装配、会话入口，以及 `health`、`identity`、`spending`、`notifications` 功能客户端 |
| `app/src/shared/http/`、`app/src/platform/` | HTTP 传输接口与错误归一，`uni.request` 和原生推送适配 |
| `app/src/manifest.json`、`app/src/config.ts`、`app/vite.config.ts` | 平台配置、API 地址和 H5 开发代理 |
| `server/src/index.ts`、`server/src/app.ts`、`server/src/admin.ts` | 服务启动、Fastify 装配、受控账户管理命令 |
| `server/src/modules/`、`server/src/http/errors.ts` | `health`、`identity`、`spending`、`notifications` 的路由和实现，以及统一 HTTP 错误处理 |
| `server/src/config.ts`、`server/.env.example` | 服务端环境校验和配置模板 |
| `server/src/infrastructure/database/` | PostgreSQL 连接池、事务和启动迁移 |
| `server/migrations/postgres/`、`server/postgres/init.sql` | 现用 PostgreSQL 迁移和容器初始化 SQL，`server/migrations/` 顶层 SQL 为旧 SQLite 历史 |
| `server/unicloud/bossok-push/` | 推送云函数和回执 Schema |
| `packages/contracts/src/index.ts` | `@bossok/contracts` 的共享 DTO、JSON Schema、类型守卫 |
| `server/tests/`、`tsconfig.test.json` | 本地 Vitest 测试、测试夹具和独立类型配置，均被 Git 忽略 |
| `tsconfig.base.json` | 各工作区共用的 TypeScript 基础配置 |
| `Dockerfile`、`compose.yaml`、`compose.public.yaml` | 服务镜像、数据库和对外 HTTPS 部署配置 |
| `docs/`、`README.md` | 产品决策、功能规格、架构、验收证据和运行部署说明 |

## 修改入口

- 改界面或交互，从 `app/src/pages/<页面>/index.vue` 入手，优先复用 `App.vue` 的样式和 `components/` 的组件。
- 改请求、会话或网络错误，从 `app/src/application.ts`、相应 `features/*/index.ts` 和 `createHttpClient` 入手。
- 改权限、会话、邀请码或绑定，从 `server/src/modules/identity/index.ts` 的 `createIdentity` 入手。
- 改预算、账本、审批或汇总，从 `server/src/modules/spending/index.ts` 的 `registerSpending` 入手，实现分布在 `budget.ts`、`ledger.ts`、`approval.ts`。
- 改提醒和推送，先看 `server/src/modules/notifications/index.ts`、`gateway.ts` 与 `app/src/platform/push.ts`，真机验证参照 `docs/T08推送联调.md`。
- 改数据库连接或迁移机制，从 `server/src/infrastructure/database/index.ts` 的 `openDatabase` 入手。
- 改应用装配或回归测试，使用 `server/src/app.ts` 的 `buildApp`。监听端口和进程退出归 `server/src/index.ts`。

## 安装、构建与检查

以下命令默认从仓库根目录运行。使用 `.nvmrc` 指定的 Node.js 24，先运行 `nvm use`（如已安装 nvm）和 `npm ci`。
根目录统一维护 `package-lock.json`。根级构建、开发、类型检查和测试脚本会先构建契约，直接调用工作区脚本前须已有契约产物。

| 命令 | 用途 |
| --- | --- |
| `npm run dev:server` | 启动 Fastify 热重载服务，默认 `127.0.0.1:3000` |
| `npm run dev:app` | 启动 H5，默认 `127.0.0.1:5173`，`/api` 代理到本地服务 |
| `npm run build:contracts` | 编译契约到 `packages/contracts/dist/`，改契约后重跑并重启开发进程 |
| `npm run typecheck` | 检查各工作区的 TypeScript 和 Vue 类型 |
| `npm run build` | 构建契约、服务端 `server/dist/` 和 H5 `app/dist/build/h5/` |
| `npm run check` | 依次执行类型检查和默认构建 |
| `npm run build:app` | 编译 Android 打包所用资源到 `app/dist/build/app/` |
| `npm run build:app-harmony` | 编译原生鸿蒙资源到 `app/dist/build/app-harmony/` |
| `npm run start --workspace @bossok/server` | 运行已构建的服务，需要可用 PostgreSQL 和迁移文件 |

- 当前没有独立 `lint` 脚本、ESLint 或 Prettier 配置。使用 `npm run typecheck` 做静态检查，按相邻代码风格审阅格式。
- `npm run check` 不运行测试。测试单独执行 `npm test`。
- 本地开发库按 `README.md` 配置 Compose 和 `server/.env`，启动数据库用 `docker compose up -d --wait db`。
- 真机使用 `app/.env.local` 中可达的 `VITE_API_BASE_URL`。`VITE_` 变量会进入客户端产物，禁止放密钥。
- Android 和鸿蒙资源变更按目标平台构建。签名安装包和真机行为分别通过 HBuilderX 及对应设备验证，鸿蒙另需 DevEco Studio。

## 运行测试

`npm test` 先编译契约，再在 `@bossok/server` 工作区执行 `vitest run`。全新克隆通常没有本地测试文件，先确认 `server/tests/` 存在。
保留当前 `.gitignore` 约定。若需要把测试纳入版本控制，先确认分发策略，再调整忽略规则。

测试文件使用 `server/tests/*.test.ts`。`server/tests/database-fixture.ts` 管理测试数据库和 schema，`server/tests/fixtures.ts` 装配业务场景。

### 单个文件与单条用例

```bash
npm run build:contracts
# 单个文件，路径相对 server/
npm run test --workspace @bossok/server -- tests/config.test.ts
# 单条用例，-t 匹配测试名称
npm run test --workspace @bossok/server -- tests/config.test.ts -t '保留默认监听配置'
```

`config.test.ts` 不需要数据库。筛选参数直接传给服务端工作区的测试脚本。根级 `npm test` 是串联脚本，执行整套时使用它。
根级 `typecheck` 覆盖各工作区自身配置。修改本地测试后，额外运行测试类型检查。

```bash
npm exec -- tsc -p tsconfig.test.json
```

### PostgreSQL 集成测试

```bash
docker run --rm -d --name bossok-pg-test -p 127.0.0.1:35432:5432 \
  -e POSTGRES_DB=bossok_test -e POSTGRES_USER=bossok_test \
  -e POSTGRES_PASSWORD=bossok_test postgres:16
docker exec bossok-pg-test pg_isready -h 127.0.0.1 -U bossok_test -d bossok_test
# 等待 pg_isready 报告 accepting connections 再运行
export TEST_DATABASE_URL=postgresql://bossok_test:bossok_test@127.0.0.1:35432/bossok_test
npm test
# 如需单跑集成用例，在停止数据库前执行
npm run test --workspace @bossok/server -- tests/multigroup-budget.test.ts -t '重复保存预算'
docker stop bossok-pg-test
unset TEST_DATABASE_URL
```

- 集成测试必须使用指向专用 `/bossok_test` 库的 `TEST_DATABASE_URL`，夹具会为每条用例创建并删除独立 schema。
- 测试优先覆盖公开接口。后端使用 `buildApp` 与 Fastify `inject`，跨端契约用测试传输适配器把客户端请求接入 Fastify。
- 日期和会话过期用例优先向 `buildApp` 注入 `now`，使测试结果与实际运行时间无关。
- 涉及模块边界时运行 `tests/architecture.test.ts`。它检查静态导入、重导出和字面量动态导入。

## 代码风格与依赖

- 新增或改动的 TS/Vue 代码优先用两个空格缩进、单引号、分号和花括号内空格。长对象或回调适当换行，避免顺手格式化整个文件。
- 导入优先按 Node 内置模块、外部包、仓库内相对路径分组。同一来源合并导入，纯类型使用 `import type`，混合导入使用内联 `type`。
- 服务端是 NodeNext ESM，相对 TS 模块在导入中写运行时 `.js` 后缀。客户端由构建器解析，沿用相邻写法，跨功能模块明确经过 `index`。
- 函数、变量用 `camelCase`，类型及组件文件用 `PascalCase`（如 `ExpenseRow.vue`）。目录用现有小写语义名，多词文件用 `kebab-case`（如 `uni-request.ts`）。
- 功能和业务模块优先命名导出。跨模块使用对方 `index.ts` 公开接口，模块内部实现和 SQL 保留在所属模块。
- `app` 与 `server` 禁止互相导入业务源码。共享协议从 `@bossok/contracts` 包名导入，禁止跨工作区直连 `src` 或 `dist`，以免构建时绕过包导出。
- 契约包只保留纯类型、Schema 和校验。外部数据先按 `unknown` 处理并收窄，保持 DTO、Fastify Schema 和客户端类型守卫同步，避免用 `any` 或断言跳过校验。
- 页面维护交互和展示状态，请求走 `application.ts` 装配的功能客户端。功能层依赖 HTTP 接口，平台 API 及环境读取留在现有适配或装配层。
- `spending` 通过公开入口调用 `identity` 和 `notifications`。消息摘要由调用方传入，避免通知模块反向依赖消费模块。
- 后端基础设施不反向依赖业务模块。保留模块化单体与参数化 SQL，按实际需求拆分，避免引入平行的通用仓储或状态管理层。
- 调整 Tab 时同步 `pages.json` 的页面路径、默认态与选中态图标。Tab 图标在配置中使用 `static/icons/...` 相对路径。
- 不给 `input`、`textarea` 或命中它们的样式规则新增 `box-sizing: border-box`，以免 uni-app H5 失去焦点或无法输入。

## 错误与业务不变量

- 服务端预期业务失败用 `HttpError` 与对应 4xx，统一返回 `{ code, message, requestId }`。内部异常由统一处理器记录并返回通用消息，避免泄露 SQL、路径或堆栈。
- 客户端沿用 `RequestError`，保留合法接口错误的 `code`、`statusCode`、`requestId`，区分配置、网络、HTTP 和响应格式问题。页面提供可见反馈并恢复忙碌状态。
- 关系内读写使用 `identity.member` 从可信会话获取 `relationshipId`，按操作核验角色。SQL 必须按关系隔离，避免跨组读取或写入。
- 金额按整数分传输和计算，业务日以 `Asia/Shanghai` 为准，操作时间使用时间戳。沿用消费模块的 `businessDate` 和已有统计口径。
- 实际支出和待消费承诺分别计算。余额读取保持同一快照，避免并发确认消费时漏计或重复计入。
- 依赖幂等的写操作在重试时复用原始 `requestId` 和内容，保留待确认草稿。区分写请求的幂等标识和错误响应中的追踪标识。
- 保持关系事务边界。确认消费、创建账目和写入应用内消息应原子提交，远程推送在提交后投递。差额补批不得重复记账。
- 改表结构在 `server/migrations/postgres/` 追加编号 SQL。已应用迁移保持原样，避免新旧数据库结构分叉。
- 授权头和 Cookie 沿用现有日志脱敏。禁止在日志或提交中暴露密码、令牌、完整财务明细和签名材料。

## 协作与维护

- 从 `docs/README.md` 追溯需求、决策、任务和验收场景。规范以 `docs/架构设计.md` 和已确认的需求决策为准，当前实现和命令以源码及脚本为准。
- 修改行为或公共契约时同步有关测试和文档。产品规则变化按文档约定更新需求池、规格和验收场景。
- 保留工作区已有变更，改动限于任务范围。环境文件、构建产物和签名材料按 `.gitignore` 处理。

### 交付核对

- 接口改动核对 DTO、Schema、客户端校验和错误码，并运行涉及的测试。
- 关系或账务改动验证组间隔离、角色限制和重复请求。页面改动核对失败反馈、忙碌状态恢复和手机尺寸布局。
- 交付时报告实际运行的命令和结果。缺少本地测试、数据库或目标设备时，明确记录未验证范围。

### 指南维护

- 更新本指南时重核路径与命令。优先记录会导致实际问题的约束，已由工具强制的细节仅在需要解释原因时保留。

<!-- last-verified: 2026-12-07 -->
