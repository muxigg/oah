# 林地 · Windows 桌面版与 Agent 配置方案

实现入口：[`windows/`](../../windows/README.md)。本稿描述完整目标，当前已完成桌面壳第一里程碑（内置引擎、便携版与桌面会话令牌），并落地 Agent 命名配置、同事绑定和模型解析，配置版本历史与回滚，配置模板导出与停用草稿导入，任务与群聊的不可变运行快照和权限审计，Electron 主进程 safeStorage 凭据桥接与旧 DPAPI 密文迁移，HTTP API Key 与 CLI/ACP 加密环境变量，外部适配器自动发现，以及 cli-stdio / http-chat 两个通用适配器；acp-stdio 已实现文本、文件读写与权限请求核心能力，仍缺少终端能力。

设计稿 · 基于 `f546b56` · 首个交付目标为 Windows x64 个人版

**建议先让当前服务能完整恢复、独立启动，再把 Agent 接入改成可配置，最后封装成桌面程序。** 保留群聊、协调者、内审、返工复验、Git 集成分支与用户最终验收。先交付可直接双击的 `Woodland-Portable.exe`，后续按需要再发安装版。本文及原型描述拟开发功能。

[打开可交互的配置原型](agent-profiles.html)　·　[当前导出模板格式](agent-profile-template.md)　·　[目标模板 schema（设计稿）](profile-template.schema.json)　·　[适配器插件开发](adapter-plugins.md)　·　[协调者示例](examples/dsh-coordinator.json)　·　[开发者示例](examples/dsh-worker.json)　·　[本地模型示例](examples/http-chat.json)　·　[命令行示例](examples/cli-stdio.json)

## 1　用户拿到什么

- 双击 EXE 打开林地窗口，关闭窗口默认收进托盘，任务继续执行。托盘显示运行中、待确认、待验收的数量，可以暂停新派工、回到群聊或完全退出。首次关闭明确告知这一行为。完全退出后定时任务停止。
- 初次打开可选「新建本地数据」或「从旧版导入」。无 Git、无外部 Agent、未登录时，仍可浏览、设置、查看诊断。提供静态引导。创建示例仓库与真实项目执行前检查 Git，缺少时给出选择路径和安装指引。
- 桌面程序自带工作台所需的 Node 和前端资源，无须用户安装 pnpm、运行开发服务器或打开终端。外部 Agent CLI 需单独安装、登录，模型服务需本地可用或已配置凭据。目标仓库的测试环境随项目决定，内置 Node 只供林地服务和协作工具使用。
- 「运行方式」升级为「Agent 配置」。同一个 DSH 可配置“日常协调”和“开发”两个模型或账号。新增配置后可以直接招募、改派，或给协调者单独选一个交付摘要模型。改动前能看到受影响的成员和排队任务。
- 免安装指分发一个 EXE。便携启动器会展开运行文件，工作数据默认留在本机用户目录。移动 EXE 不会移动 Git 仓库、账号和历史。安装版可另做签名更新，便携版先手动替换。[electron-builder 分发目标](https://www.electron.build/docs/targets/) [便携启动器模板](https://github.com/electron-userland/electron-builder/blob/master/packages/app-builder-lib/templates/nsis/portable.nsi)

## 2　先修哪些问题

| 优先级 | 在现有代码中看到的情况 | 改动与验收 |
| --- | --- | --- |
| P0 · 备份一致性 | [backups.ts](../../server/backups.ts#L7) 创建整库快照，恢复仅复制 7 张表。[db.ts](../../server/db.ts#L33) 有 15 张业务表 | 先实现停写、完整恢复、版本迁移与失败回滚。验收要对比消息正文、委托状态、交付卡 ID 和计划次数 |
| P0 · 双开与退出 | [index.ts](../../server/index.ts#L75) 在模块加载时打开数据库和构造运行器，监听成功前就启动调度。[任务](../../server/runner.ts#L80)和[群聊](../../server/groupChatRunner.ts#L40)构造器会改写中断状态 | 先取得数据目录独占锁，再执行恢复。服务监听成功后才允许派工。关停要覆盖聊天、工具、备份、子进程和 SSE |
| P0 · 打包依赖 | [package.json](../../package.json#L10) 只构建前端，后端靠 tsx 启动。[prompt.ts](../../server/prompt.ts#L57) 依赖当前目录和系统 node | 编译后端，用绝对资源路径生成工具调用。从中文、带空格和只读目录启动，系统 PATH 无 Node 时仍可调用三个协作工具 |
| P0 · 本机接口 | [管理接口](../../server/index.ts#L101)与[Agent 工具接口](../../server/index.ts#L1416)共享服务，已有运行徽章仅用于后者 | 为桌面请求和工具请求设置独立权限。普通外部请求无法改配置、恢复库或确认交付 |
| P1 · 扩展成本 | [共享类型](../../shared/types.ts#L4)、[接口枚举](../../server/index.ts#L944)、[探测与执行](../../server/runtimes.ts#L39)、[权限提示](../../shared/policy.ts#L72)和[页面](../../src/pages/Runtimes.tsx#L9)分别判断运行方式 | 运行器注册表统一描述协议、字段和执行能力。新增同协议配置时不改源码 |
| P1 · 模型记录 | [续接判断](../../server/runner.ts#L273)主要比较 runtime 和会话 ID。[账本](../../server/index.ts#L641)将历史任务关联到同事当前模型 | 运行和群聊都留不可变配置快照。切换账号或模型后开启新会话，旧账单保持原归属 |
| P1 · 启动与刷新 | [bootstrap](../../server/index.ts#L184)等待[逐个同步探测](../../server/runtimes.ts#L91)。[App.tsx](../../src/App.tsx#L145) 收到事件后让所有查询失效。[群聊](../../server/groupChat.ts#L76)读全量消息，[任务摘要](../../server/db.ts#L646)加载整个项目的历次运行 | 首屏先返回上次探测状态，后台限并发刷新。按项目、任务和消息定向失效，消息用稳定游标分页，单独查询未处理卡片，任务只取计数与最近一轮 |

**已复现的恢复缺口。** 用临时空库建立一个项目、一份委托和一条消息，三个值都写成 `before`。调用现有 `createBackup` 后把三个值改为 `after`，再调用 `restoreBackup`。备份文件本身的三个值均为 `before`，恢复返回有效，实际只有项目名回到 `before`，委托和消息仍是 `after`。本次没有读取或更改业务数据库。漏掉的表为 `review_comments`、`schedules`、`schedule_occurrences`、`plan_drafts`、`work_orders`、`group_messages`、`confirmation_requests`、`chat_turns`。在该问题解决前，旧版的恢复按钮不能作为桌面迁移回滚方案。

## 3　桌面架构

选 **Electron + electron-builder + 独立 Node 后端**。现有代码大量使用 Node 子进程、Git、SQLite、文件工具与事件流，保留 Express 接口和 React 页面可以缩小迁移范围。代价是同时分发 Chromium 与一份独立 Node，需要维护两套运行时的补丁。首轮用真实打包样品记录体积、空闲内存、首屏耗时，再决定是否有必要精简。若分发体积是硬约束，可单独验证基于系统 WebView2 的外壳，以下服务与配置接口保持独立。

```mermaid
flowchart TB
  main["桌面主进程 · 单实例 / 托盘 / 凭据 / 退出"]
  ui["林地窗口 · 复用 React 页面"]
  api["本机 Node 服务 · 静态资源 / API / SSE"]
  queue["群聊队列与任务调度 · 预算 / 并发 / 取消"]
  registry["连接配置版本 → 适配器注册表 → 权限检查"]
  cli["DSH / Claude Code / Codex / 受信任 CLI"]
  remote["HTTP 对话服务 / 后续 ACP"]
  tools["协作工具 · 本轮授权"]
  state["SQLite / 备份 / 受管 Git 工作树"]
  main -->|创建窗口| ui
  main <-->|私有进程通道| api
  ui <-->|仅本次会话的本机请求| api
  api --> queue --> registry
  registry --> cli --> tools --> api
  registry --> remote
  api --> state
```

### 启动与退出顺序

1. 桌面主进程负责窗口、托盘、凭据、文件选择与更新。先拿应用单实例锁，重复双击聚焦原窗口。开发版、安装版和免安装版都要在服务入口按规范化数据目录另取跨进程独占锁，阻止两个后端打开同一数据目录并执行恢复。锁记录实例身份，异常退出后验证原进程已停止。单实例锁的作用域有限。[Electron 单实例说明](https://www.electronjs.org/docs/latest/api/app#apprequestsingleinstancelockadditionaldata)
2. 主进程用随包 Node 启动编译后的服务，使用私有父子进程消息通道传递启动参数和就绪状态。可通过 `fork` 指定 `execPath`，首个打包样品要验证 Electron 与选定 Node 的 IPC 兼容性。监听 `127.0.0.1:0`，成功后读取实际端口。开发模式保留 Vite 代理和 4317。[Node 子进程](https://nodejs.org/api/child_process.html#child_processforkmodulepath-args-options) [Node 端口分配](https://nodejs.org/api/net.html#serverlistenport-host-backlog-callback)
3. 把启动、迁移、恢复和调度从模块顶层拆成显式步骤。启动期间拒绝写入。监听成功、数据库校验和版本迁移完成后，设置 `controlUrl`，再恢复队列、启动备份和调度。现在的 [runner.ts](../../server/runner.ts#L373) 与 [groupChatRunner.ts](../../server/groupChatRunner.ts#L356) 都从配置读取端口，必须同时改用服务实际地址。启动失败则清理资源，显示可操作的诊断。
4. 收到就绪消息再加载同源窗口。保留 `/api`、`EventSource('/api/stream')` 和下载路径。随机端口改变页面来源，当前项目、主题和通知偏好要迁移到稳定的本机设置中。旧浏览器偏好无法直接读取时使用默认值并允许重选。
5. 退出时暂停新任务，若有在途任务则提供「留在托盘」「完成后退出」「停止并退出」。完成模式保留当前委托必要的问答和内审，遇到等待用户时提示。停止模式撤销本轮令牌、取消 Agent 进程树和 HTTP 请求、等待状态落库，最后关闭 SSE、数据库和服务并释放锁。父进程异常退出时服务也应停止。禁止启动第二个调度器来接管未退出的旧服务。

### 资源与数据分离

| 路径建议 | 内容与约束 |
| --- | --- |
| `resources/app.asar` | Electron 主进程、最小化 preload |
| `resources/engine/` | 固定并验证的 Node 24 补丁版本、编译的 ESM 服务、生产依赖、前端构建产物、`bin/oah-*.mjs`、ACL 脚本、WSL 脚本、示例模板及许可清单。只读 |
| `%LOCALAPPDATA%\Woodland\data\` | `oah.sqlite`、`backups`、`worktrees`、`runs`、示例仓库及本地配置。工作树允许指定更短的根目录 |
| `%LOCALAPPDATA%\Woodland\` 下的独立目录 | 窗口偏好、日志、缓存和由系统保护的凭据。日志按大小轮转，提示词全文归档可关闭并设置保留期 |
| 用户原有 Git 仓库 | 保持原位置。确认最新交付卡后才允许合入基础分支 |

桌面主进程从 `process.resourcesPath` 解析资源，后端注入 `AppPaths`。开发模式单独生成同样的路径对象。使用构建器的资源白名单，防止把真实 `data/`、截图、密钥、调试提示词和用户项目带入安装包。外部进程直接使用真实文件路径，脚本不依赖 ASAR 虚拟目录。[Electron 资源路径](https://www.electronjs.org/docs/latest/api/process#processresourcespath-readonly) [ASAR 限制](https://www.electronjs.org/docs/latest/tutorial/asar-archives) [electron-builder 资源选项](https://www.electron.build/docs/win/)

构建顺序建议为 `build:client → build:server → stage:engine → build:desktop → package:win → smoke:packaged`。显式处理 `createRequire('cross-spawn')` 和 `import.meta.url` 邻接资源，打包后不能依赖源码目录的 node_modules。工具命令按实际 shell 的引号规则生成，Windows PowerShell 下测试含空格、中文的可执行文件路径。外部 CLI 记录用户确认的真实路径，避免假设桌面进程能继承终端的 PATH。

## 4　如何新增 Agent

把用户说的“新增 Agent”拆成三种常见操作。**新增岗位和同事**继续使用现有岗位、招募功能。**新增模型、账号、兼容程序或服务地址**在配置页完成，不重新构建 EXE。**新增协议或特殊工具语义**需要接入适配器。首版随软件签入适配器，后续可用受信任的外部进程按标准协议扩展。

### 四个对象分别负责什么

| 对象 | 作用 | 例子 |
| --- | --- | --- |
| 岗位 Role | 使命、可做的工作、权限上限 | 大雁负责派工和内审，河狸在工作树修改文件 |
| 同事 Agent | 某项目内的具名成员，绑定岗位和默认连接，可覆盖指定轮次的连接 | 青岚负责协调，最终汇总可选另一个模型 |
| 连接配置 Profile | 一份可复用的账号、模型、可用场景、超时和并发设置，持有本机连接引用 | DSH 日常版、DSH 开发版、局域网摘要模型 |
| 适配器 Adapter | 实现协议探测、执行、事件解析、取消和权限声明 | dsh、claude、codex、demo、cli-stdio、http-chat、acp-stdio |

### 配置页与使用路径

1. 「运行方式 → 新增配置」，选择协议，填写显示名称、模型和超时。CLI 用文件选择器绑定本机程序，HTTP 绑定经用户确认的服务地址和凭据。已有配置可复制，复制件默认停用并重新确认本机绑定。
2. 「测试连接」分本机校验和模型试跑。先查路径、版本、登录或协议握手，明确告知会不会启动外部程序。付费试跑单独触发，使用固定无敏感内容的短消息，不发送源码。显示版本、可用能力、限制与最近错误。
3. 「绑定岗位」列出兼容性和原因。不能可靠限制写入的程序不能冒充只读沙箱。缺少派工或内审能力时，阻止绑定为自动协调者。纯文本模型可用于咨询、同事答复或最终汇总。
4. 「启用」后无需重启，运行中的任务继续使用已锁定的版本。停用时展示引用它的成员、在途轮次与排队任务。普通停用阻止新轮次，紧急撤销同时取消在途调用、失效凭据。删除采用归档，历史账本保留。
5. 「导出模板」仅输出[规范](profile-template.schema.json)中列出的可分享字段。新机器导入后生成新 ID，保持停用，用户补齐本地连接并验证再启用。模板名和模型名仍需预览，避免用户手工粘贴敏感信息。原型只演示这些交互，不读取本地环境，也不会执行命令。

**例如给同一个项目加一个便宜的摘要模型。** 在 [HTTP 模板](examples/http-chat.json) 上创建连接，填写本地地址，测试后把它绑定到「青岚 → 最终汇总」。派工、内审继续走[原协调者](examples/dsh-coordinator.json)，修复任务走[开发配置](examples/dsh-worker.json)。汇总服务不可用时保留已通过的子任务，提示重试或明确改选另一配置，只重新生成汇总。最终合并仍由用户决定。

### 协议支持范围

| 适配器 | 交付批次 | 能力与边界 |
| --- | --- | --- |
| dsh、claude、codex、demo | 首版 | 分别迁移当前启动参数、模型映射、事件和取消逻辑。DSH 可配置本机 profile/provider。保留彩排标记，不能充当真实审核。逐个验证工具权限，未验证时按不可用处理 |
| cli-stdio | 首版的扩展验证 | 对接支持标准输入的受信任本机程序。首版约定 UTF-8 文本输入，stdout 最终答复，stderr 诊断，非零退出失败。不提供仓库上下文、团队徽章和自动派工 |
| http-chat | 首版的扩展验证 | 内置一种明确的对话请求与响应格式，先支持文本、超时、取消、用量缺失。只有协议兼容的端点能直接添加。上传项目材料前展示发送范围，按项目授权 |
| acp-stdio | 第二批 | 握手协商协议版本和能力，客户端按岗位控制文件、终端和授权请求。未声明的能力按不可用处理。是否能执行林地派工还需单独验证工具桥。[ACP 初始化规范](https://agentclientprotocol.com/protocol/v1/initialization) |
| 新的专有协议 | 按实际需求 | 先用独立的受信任程序转换成已支持协议。需要新增原生协议时只在后端实现适配器、补模板校验和契约测试，统一注册后随版本发布。禁止配置中嵌入可执行脚本 |

### 运行器接口和权限

复用现有 [AgentRunContext 与 AgentRunHandle](../../server/runtimes.ts#L190)。把 [startAgentRun 的分支](../../server/runtimes.ts#L933) 改为注册表查找。任务、协调者、内审、求助和交付统一走同一入口。

```ts
interface RuntimeAdapter {
  readonly id: string
  describe(): AdapterDescriptor      // 表单字段、模型选项、实现的能力与已知限制
  validate(input: unknown): ValidatedSettings
  probe(binding: LocalBinding, signal: AbortSignal): Promise<ProbeResult>
  start(context: ScopedContext, profile: ResolvedProfile): AgentRunHandle
}
```

- 注册表返回数据化的字段描述。前端只渲染允许的文本、选择、路径、凭据引用和数值控件。服务端按适配器校验字段，未知 ID 拒绝执行。新协议不能从模板向 UI 注入代码。
- `allowedUses` 是申请的用途上限。实际许可还必须满足适配器实现、实测能力、项目策略、岗位与当前轮次。用途分为 `chat` 文本答复及汇总、`work` 执行任务、`coordination` 派工、`review` 内审。测试、写文件、联网、会话续接和沙箱能力单独校验。声明支持文本不表示进程已被操作系统隔离。
- 原有工具依赖 [shell 徽章](../../server/runner.ts#L367)。将派工、答复、验收等业务操作下沉为统一工具服务。现有 CLI 调用它，未来支持结构化工具的 API 也调用它。服务按项目、委托、任务、角色、轮次和被审提交检查，文字“我已通过”不改变状态。
- 连接选择顺序为同事的轮次覆盖、同事默认配置。失败时提示明确的替代项，不静默换账号、提高权限或向其他服务发送项目内容。协调者缺失时暂停相关委托，其他可用项目继续执行。
- 运行管理统一跟踪任务和群聊句柄，超时或退出均可取消。保留每群串行、同事并发、项目预算，并增加配置并发。并发为 1 时，等待求助的执行轮必须释放可调度名额，保留进程数量上限和超时。避免同一配置的答复永远排在提问者后面。
- 适配器输出归一为消息、工具事件、会话、用量、结果和错误。每轮只写一次终态，用量缺失显示未知。带副作用的派工、验收、合并不自动重放，重试按消息 ID、运行 ID 和版本检查是否已生效。

### 存储、版本与接口

| 数据 | 建议新增的结构 |
| --- | --- |
| 配置 | `runtime_profiles(id, name, adapter_id, current_revision, enabled, archived_at)`。与同事分开，多个同事可复用 |
| 版本 | `runtime_profile_versions(profile_id, revision, settings_json, binding_revision, created_at)`。联合主键，编辑采用乐观锁，产生新版本 |
| 本机绑定 | `runtime_bindings(profile_id, revision, executable_or_endpoint, options_json, secret_ref, trust_state)`。绑定到当前机器。备份视为敏感本机数据，迁入其他机器时清除信任，不能直接执行 |
| 成员 | `agents.default_profile_id` 和 `agent_profile_routes(agent_id, turn_kind, profile_id)`。轮次覆盖可选，首版先开放 delivery |
| 审计 | `runs` 和 `chat_turns` 增加 profile_id、revision、adapter_id、实际模型、权限摘要、账号标识和版本信息。保存可审计的脱敏快照，不记录认证值 |
| 迁移 | 使用 `PRAGMA user_version` 加顺序迁移脚本。旧库按原 runtime、模型、有效非敏感设置去重生成默认配置，保留原成员与任务 ID。旧版无法还原的历史模型标“未知”。回滚期保留旧字段 |

草拟接口均在 `/api` 下。接入 `GET /runtime-adapters`、`GET/POST /runtime-profiles`、`PATCH /runtime-profiles/:id`、`POST /runtime-profiles/:id/probe`、`POST /runtime-profiles/:id/disable` 和 `GET /runtime-profiles/:id/template`。成员编辑扩展现有 `PATCH /agents/:id`。导入先本地校验与预览，再走创建接口。保留旧 `GET /runtimes` 与 runtime 参数映射一个过渡版本，映射不唯一时要求选择。

排队时锁定配置版本，启动前重新审查启用状态和权限。仅当项目、成员、适配器、配置版本、账号、模型、工作树和权限范围均兼容且适配器允许时才续接会话。改配置后，旧运行仍可用原快照解释，新运行不会续入旧账号。历史工作树和提交可复用，模型会话可以重建。

## 5　数据迁移与安全边界

### 迁移前后的操作

1. **盘点与预检。** 首次启动由用户选旧数据目录。确认旧服务已停，检查库版本、可用空间、仓库路径、Git 分支、未提交修改、运行中任务和待验收委托。老版本没有共同的目录锁，导入时不能仅检查新锁。先展示迁移报告，无法确认时只允许预览。
2. **制作独立快照。** 通过 SQLite 备份接口或 `VACUUM INTO` 生成一致副本。保存旧数据目录、备份、必要的运行记录及路径清单。当前库启用了 WAL，不能在写入期间只复制主文件。保留源目录，所有升级先在临时副本执行。[SQLite 备份](https://www.sqlite.org/backup.html) [WAL 文件说明](https://www.sqlite.org/wal.html)
3. **核验及切换。** 校验来源库身份、版本、完整性、外键、各表记录数和关键关系。旧版本先迁移到受支持版本，高于当前支持范围的库只读拒绝升级。关闭所有数据库连接后切换到已校验的新目录，持久记录切换阶段。恢复也使用同一流程，失败切回原目录，避免新旧 WAL 混用。
4. **工作树单独处理。** 导入已有工作时优先保留原位置与分支，旧目录登记为受信任的历史工作树根。新任务使用新根。路径缺失、分支变化、工作树有未提交改动或权限不符时，暂停该项并提供重新定位入口。用户明确选择迁移工作树时逐个执行 Git 支持的移动或修复，核对 HEAD、分支与归属后更新路径。示例仓库另行定位。旧根有引用时不自动清理。[Git 工作树管理](https://git-scm.com/docs/git-worktree)
5. **初次启动保持暂停。** 先展示配置映射、待确认事项、恢复的队列和异常。确认后恢复调度，重新核对中断的内审和汇总。校验交付卡对应的集成提交。恢复数据库不能撤销 Git 已发生的合并，发现分歧必须人工确认。
6. **回退。** 验收前不对真实项目开始新工作。回退时退出新实例，保留故障现场，使用旧程序和未修改的旧目录。新版本已产生业务写入后须先导出差异并对账，禁止直接拿新版库喂给旧程序。

### 进程和凭据

- 每次启动生成仅本次有效的随机会话凭据，通过私有进程通道传给服务。独立桌面会话只给指定窗口、精确来源和端口的工作台请求附加请求头，覆盖 SSE、下载和 API。校验 Host、Origin 及权限，阻断跨来源导航和重定向泄露。工具徽章只允许访问受限工具路由，绝不能用于桌面管理或最终验收。开发模式使用单独的本地授权流程。[Electron 请求拦截](https://www.electronjs.org/docs/latest/api/web-request)
- 窗口启用上下文隔离与沙箱，关闭 Node 集成，开启内容安全策略。preload 只暴露选择目录、凭据保存等具名操作，检查 IPC 发起者。Agent 产出的 HTML 在与工作台隔离的预览环境打开，无法获得管理凭据。[Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security)
- Windows 主进程使用 Electron safeStorage 的受支持异步接口保护密钥，独立存储，配置只留引用。不可用时只允许运行期输入。它不能抵御同一用户权限下的任意程序。每次只把需要的凭据给指定适配器，禁止透传完整环境。日志、报错、启动参数、模板、提示词和备份不含明文密钥。[safeStorage 说明](https://www.electronjs.org/docs/latest/api/safe-storage)
- 用户新增 CLI 要先确认真实可执行文件和参数。采用独立参数数组，提示词放标准输入，禁止拼接 shell 字符串。对 Windows 的 cmd 脚本入口只允许专用适配器处理，重新定位程序或修改连接后重新确认。HTTP 默认要求 HTTPS，本机回环可显式选择 HTTP。禁止把认证信息转发到其他来源。
- [现有权限规则](../../shared/policy.ts#L72)对不同运行器有不同限制。桌面版迁移时逐一展示能否约束写文件和命令。对不能实现岗位硬限制的配置拒绝自动执行，提供兼容连接或人工路径。不要把新建的“仅聊天”CLI 当成可信隔离环境。对日志中提示词、工具返回和差异内容设置保留期和脱敏策略。

## 6　实施顺序与上线门槛

| 批次 | 主要改动 | 交付与验收 |
| --- | --- | --- |
| A · 数据可靠性 | `server/backups.ts`、`db.ts`、`index.ts` 以及新迁移目录 | 自动回归上述 15 表恢复、历史版本升级、重复升级、损坏备份拒绝、外键失败与断电回退。导入旧库不触发新任务 |
| B · 服务独立运行 | 增加 `server/paths.ts`、`server/lifecycle.ts`，改造 `runner`、`groupChatRunner`、`prompt`、`seed`、测试脚本与诊断 | 在源码树外用随包 Node 启动服务。4317 被占用、无系统 Node、无 Git、中文空格路径均可启动或准确提示。三个协作 CLI 调用正确的实例 |
| C · Agent 可配置 | `server/adapters/`、`server/profiles/`、`shared/types.ts`、`Runtimes.tsx`、`Dialogs.tsx` | 先迁移四个现有运行器，再支持文本 CLI 与一种 HTTP 协议。在同一构建中新增两个 DSH 配置和一个摘要配置，生效无需重启。改模型不串会话，禁用有反馈，旧账单不变 |
| D · 免安装 EXE | [`windows/main.cjs`](../../windows/main.cjs)、[`windows/preload.cjs`](../../windows/preload.cjs)、[`windows/scripts/`](../../windows/scripts)、桌面鉴权 | 真实 Windows 普通用户环境双击、托盘、重复打开、退出、异常重启与替换版本全部通过。产物清单无业务数据。对外发布前验证签名和依赖许可 |
| E · 可选增强 | ACP、安装包更新、消息分页和异步 Git 操作持续优化 | 以有真实需求的第二种外部 Agent 完成兼容演练。按启动耗时、内存、包体积和消息延迟数据安排后续工作 |

**贯穿各批次的业务回归**沿用 [群聊工作流测试](../../tests/chat-workflow.test.ts) 和 [浏览器走查](../../tests/ui-check.ts)，增加打包产物独立走查。给同一问题连续发送和重试，验证仅生成一份委托。测试不通过时修复并复验，角色求助时并发为 1 也能返回。关闭窗口后继续执行，真正退出后没有孤儿进程。交付模型只收到获准材料，旧卡不能验收新版本，基础分支只合入用户确认的提交。

首个里程碑建议用临时仓库与模拟执行器在桌面壳里走完上述路径，再由用户选定真实 Agent 做小额、可观察的验收。配置页演示和 JSON 校验不能证明外部 CLI、登录、沙箱或模型调用已在打包程序中跑通。
