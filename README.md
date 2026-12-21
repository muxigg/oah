# 林地 · Woodland

一个自用、本地优先的多 Agent 团队工作台。它把 Agent 当成有岗位的同事：用林地动物区分角色天性，用名字区分个体，用独立 Git 工作树、交付物和验收流程把工作交出去、收回来。

![林地首页](docs/previews/overview.png)

更多预览：[任务板](docs/previews/task-board.png) · [岗位图鉴](docs/previews/role-guide.png) · [同事档案（DSH · DeepSeek-V4.1-Flash）](docs/previews/colleague-dsh.png) · [同事离职](docs/previews/agent-retired.png) · [带前置依赖的任务](docs/previews/task-dependencies.png) · [岗位工具白名单与文件沙箱](docs/previews/role-permissions.png) · [任务编辑](docs/previews/task-edit.png) · [归档架](docs/previews/archive.png) · [用量账本](docs/previews/usage.png) · [预算告警](docs/previews/usage-budget-alert.png) · [运行方式管理](docs/previews/runtimes.png)

> 当前是自用 MVP：单机、单人、本地运行。目标是先把「有角色、有边界、有交付」的最小闭环跑顺，不是复刻 Orca 的全部功能。

## 已经能用什么

- **林地**：内置 8 个岗位角色——大雁·协调者、河狸·开发工程师、园丁鸟·设计师、啄木鸟·测试工程师、猫头鹰·评审·架构、乌鸦·调研·探索、蜜蜂·交付·运维、松鼠·文档·知识。每个角色都有自己的使命、交付物、边界和工作手册。
- **招募与设定**：可以选一个角色，给它起名字，选择实际运行方式；岗位说明和图鉴里的自定义岗位都可以改，也可以借用任意物种新建岗位。
- **同事离职与重新邀请**：同事档案页可以点“让同事离职”。还有未完成任务或正在工作的同事会被拦住并列出任务编号，需先改派、完成或等正在跑的一轮结束；离职后从在岗名册和分配选择器隐藏，不能接受新任务或开工，但档案、历史任务、交付与用量保留，可以随时“重新邀请回林地”。
- **运行方式管理页**：侧边栏「运行方式」自动探测本机 DSH、Claude Code、Codex CLI 和彩排模式，显示版本、登录状态、能力与权限说明，可随时重新探测；已就绪的运行方式可以一键“用 Claude Code 招募同事”等，招募弹窗自动预选该运行方式，不需要改配置文件。
- **任务与独立工作树**：任务挂上任务板后，开工时自动创建 `oah/<任务号>-<短id>` 分支和独立 Git worktree。多个同事不会在同一棵树上写文件。
- **前置任务与任务链**：创建任务时可以选择「等哪些任务先完成」。前置任务未验收时，开工按钮会显示还在等什么，服务端也会拒绝开工；前置全部验收后才可以开始。依赖支持多前置，并拒绝自依赖和循环依赖。
- **验收后自动接力**：任务待验收时，如果存在已指派且前置全部满足的直接后继任务，会显示「验收后，自动让已就绪的后继任务开工」勾选项（默认关闭，会记住你的选择）。勾选后验收通过会立刻启动这些后继；验收与合并不受自动启动失败影响，失败原因会显示出来。可以同时启动多个不同同事的后继任务。
- **任务编辑**：在待办或卡住的任务详情里点「编辑任务」，可以修改标题、任务说明、验收标准、急缓、负责人和前置任务；保存前服务端仍会检查同事归属、自依赖和循环依赖。「开始工作」后暂时不能编辑；已有交付的任务不能再换负责人，以免改写验收依据。
- **归档与恢复**：不在进行中的任务可以归档。归档任务会从任务板和「在途」计数里收起，但仍保留交付说明、野外记录、diff 和 Git 分支，也不能被开工、编辑或验收；到「归档架」可以一键恢复。非完成状态的任务如果还被别的任务当作前置，会拒绝归档，避免任务链断掉。
- **用量账本**：按同事、模型汇总真实运行记录：运行次数、成功/失败/取消、完成率、累计耗时、累计回合、Token、费用，还有最近 15 轮运行；支持全部 / 近 7 天 / 近 30 天 / 本月 / 自定义日期区间筛选。DSH 0.3 的 `status.step_end.usage` 和 Claude Code 的 `usage` 已接入，token 入库并展示（输入、输出、缓存读、总 token）；Claude Code 的 `total_cost_usd` 也会进入费用统计。可以设置自然月预算（运行轮次、Token、费用 USD）：用到 80% 显示“接近预算”，达到或超过 100% 显示“超出预算”告警。DSH 不返回精确金额，界面不会伪造估算。
- **大雁的受控派工**：只有「大雁（协调者）」运行时会拿到一次性协作徽章，可以在 shell 里运行 `bin/oah-agent.mjs` 查看团队、查看任务详情、批量创建**已指派且带依赖的待办任务**。它不能替护林人验收、合并，也不能直接启动其他同事；徽章在本轮结束时失效。
- **岗位工具白名单与文件沙箱**：每个岗位可以勾选可用工具（查看文件、改文件、运行命令、受控测试、联网、委派与技能），并选择 DSH 文件沙箱（只读 / 仅工作区 / 完全权限）。DSH 启动时按岗位生成 overlay：未选工具不会注册，文件沙箱由 DSH 强制执行。内置默认：大雁只读＋读/命令；乌鸦只读＋读/联网；猫头鹰只读＋读/命令；园丁鸟、松鼠仅工作区写文件；河狸、啄木鸟、蜜蜂仅工作区＋读/写/命令/受控测试。**8 个内置岗位默认都不再使用完全权限。**
- **Windows 工作树权限自动修复**：在 Windows 上启动受 DSH 沙箱约束、且开了运行命令的岗位前，工作台会自动检查并给任务工作树补一条当前用户的 FullControl 允许项，解决新 worktree 缺少 `WRITE_OWNER` 导致沙箱启动失败的问题；不改文件内容、所有者或拒绝项。补权记录在 `data/acl-repair/worktree-acl-autofix.jsonl`，并在任务动态显示；失败会阻止开工并给出明确错误。
- **受控测试执行器（WSL 临时副本隔离）**：需要在工作区里运行 `npm test` 的岗位，可以通过一次性运行徽章调用工作台的固定测试入口，只运行 `package.json` 的 `test` 脚本。Windows 上若有可用的 WSL Ubuntu 和便携 Linux Node，会先把当前任务工作树复制到 `/tmp/oah-test-*`（不含 `.git` 和 `node_modules`），用 Linux Node 运行，结束后清理；不可用时退回本机工作树并在结果里标注。返回真实 stdout / stderr、退出码、耗时与隔离方式，同一任务不能同时跑两轮。命令是 `node bin/oah-test.mjs`。
- **真实 Agent 运行**：
  - **DeepSeek Harness（默认）**——通过全局 `dsh` 0.3 的 `headless` 模式执行，模型默认 **DeepSeek-V4.1-Flash**（模型 ID `deepseek-flash`，也可在招募时选 DeepSeek-V4-Pro）。支持 NDJSON 实时事件流、工具记录、用量状态、`--session-id` 会话续接；
  - **Claude Code**——本机 2.1.126 已登录时可用。工作台用非交互 `stream-json` 执行，支持实时事件流、会话续接、按岗位通过 `--tools` 限制工具，以及 `usage` token 与 `total_cost_usd` 统计。不提供 DSH 的文件沙箱，默认 `bypassPermissions`，请只用于可信仓库。演示里的同事「小柯」使用 Claude Code；
  - Codex CLI（已安装且已登录时可用；本机未登录，未实测）；
  - 彩排模式——不调用模型，用模拟步骤真实走通工作区、差异和验收，适合试界面或调试。
- **野外记录**：实时显示每一轮工作的文字、工具调用和状态；出错时保留原因，可从原工作区再试一次。
- **退回修改**：在任务下写修改意见，会带着上一轮上下文开始新一轮工作；DSH 与 Claude 都会续接原会话。
- **交付与验收**：查看任务分支相对基础提交的完整差异（含未跟踪的新文件），验收通过后提交并合入基础分支；合并冲突会安全中止并回到待办可见状态。
- **本地实时界面**：通过 SSE 自动刷新状态、日志、看板和同事卡片；所有数据保存在本机。

## 快速开始

环境要求：Node.js 24+、pnpm、Git。默认真实 Agent 需要本机有 0.3 以上的全局 `dsh`（当前为 `0.3.0-rc.4`）以及可用的 DeepSeek 登录凭据。Claude Code 也已接入：本机安装并登录 `claude` 后，到「运行方式」页点“重新探测”，再用“用 Claude Code 招募同事”即可。Codex CLI 需要先登录，当前尚未实测。不登录也可以用「彩排模式」完整体验。

```powershell
# 全局 DSH 已在本机升级到 0.3.0-rc.4；换机器时安装/升级：
npm install -g @deepseek-ai/dsh@latest
```

> 注意：DSH 0.3.0-rc.4 的 `engines` 声明是 Node `^24.22.3 || >=26.13.1`。本机目前是 Node `24.14.0`，npm 安装时会给出 EBADENGINE 警告，但 DSH 的模型调用、工具执行、测试和会话续接都已实测通过。后续建议把 Node 升到 24.22.3+。

WSL 隔离测试需要 WSL Ubuntu 和 Linux x64 的 Node 24.14.0。本机已把便携版装到 WSL 的 `~/.local/share/oah/node-v24.14.0-linux-x64`；换机器或重装时运行：

```powershell
wsl -d Ubuntu -- bash /mnt/d/AI/oah/scripts/setup-wsl-test-node.sh
```

```powershell
cd D:\AI\oah
pnpm install
pnpm build
pnpm start
```

打开 <http://127.0.0.1:4317>。

首次启动会在数据目录自动准备一个示例项目「林间便签」：一个真实的小型 Git 仓库、8 张岗位卡和一块空任务板。服务只监听 `127.0.0.1`。

当前工作区里已经有一份演示数据：7 位同事中 6 位使用 **DSH · `deepseek-flash`**，1 位「小柯」使用 **Claude Code**；18 项任务全部验收完成。T-001 至 T-010 收在「归档架」，任务板显示 T-011 至 T-018 已完成。用量账本里目前有 25 轮真实运行：24 成功、1 失败、283 个回合、31 分 56 秒、80,364 token（3 轮有 token 记录）、费用合计 $2.95（3 轮有费用数据）；演示预算为每月 30 轮、100,000 Token、$5.00，目前运行轮次 83%、Token 80%，两项都显示“接近预算”。

## 一次完整的工作流

1. 在首页或侧边栏点「招募一位同事」，从图鉴里选一个角色、起名、选运行方式。
2. 点「安排一项新任务」，写清要做什么、验收标准，并交给一位同事；有先后顺序的工作可以选上前置任务。
3. 打开任务页，点「交给 xxx 开工」。工作台会从基础分支创建这间任务专属的工作树，启动选中的 Agent，并把工作记录实时显示出来。
4. 工作完成后任务进入「待验收」。看左侧的交付说明、右侧的文件差异和过程记录：
   - 「退回修改」：写反馈，开始下一轮；
   - 「验收通过并合并」：提交工作树里的改动（含新文件），把任务分支合入基础分支；任务进入「已完成」。
   - 有已就绪的直接后继任务时，可以顺手勾上「验收后，自动让已就绪的后继任务开工」，验收后会立刻派发它们。
5. 失败或中止的任务可以「让 xxx 再试一次」；取消的一轮会回到待办并保留工作树与记录。

也可以把一件「帮我拆解并安排下一步」的事交给大雁：它会用受控协作工具看团队和任务板，再通过 `create-task` / `create-tasks` 创建子任务、指派负责人，并用 `dependsOn` 串起任务链。子任务不会自动开工——开工与验收仍由护林人把关。

「角色 = 物种，个体 = 名字」是刻意分开的：同一个岗位可以招募多位同事，名字、模型和运行方式可以改；级别和专长靠标签，不用另造动物。`角色说明` 会写进发给 Agent 的委托书，物种细节与角色图鉴在 [`shared/species.ts`](shared/species.ts) 和 [`server/seed.ts`](server/seed.ts)。

## 配置

都在启动服务前通过环境变量设置：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `OAH_PORT` | `4317` | 本地网页与 API 端口 |
| `OAH_DATA_DIR` | `<当前目录>/data` | SQLite、工作树、示例仓库和提示词归档的位置 |
| `OAH_MAX_CONCURRENT` | `4` | 同时进行的最大工作数（同一位同事同时只做一项） |
| `OAH_RUN_TIMEOUT_MS` | 30 分钟 | 单轮工作的时间上限，超时会停止并让任务进入「卡住了」 |
| `OAH_SEED_DEMO` | 开启 | 设为 `0` 时首次启动不创建示例栖息地 |
| `OAH_DSH_COMMAND` | `dsh` | 使用的全局 DSH 命令；应用会探测它是否支持 headless JSON 和会话续接 |
| `OAH_DSH_PROFILE` | `headless` | DSH 使用的 profile |
| `OAH_DSH_PROVIDER` | `deepseek-official` | DSH 的模型 provider 路由 |
| `OAH_DSH_PERMISSION_MODE` | 未设置 | 可选的全局覆盖：设置后强制所有 DSH 运行使用该权限预设；未设置时使用每个岗位自己的文件沙箱。一般不需要设置 |
| `OAH_DSH_APPROVAL_POLICY` | `never` | DSH 审批策略；无人值守时直接拒绝需要审批的调用 |
| `OAH_TEST_WSL_DISABLE` | 未设置 | 设为 `1` 关闭 WSL 临时副本测试，退回本机工作树（结果中会明确标注） |
| `OAH_TEST_WSL_DISTRO` | `Ubuntu` | 用来运行隔离测试的 WSL 发行版 |
| `OAH_WSL_NODE_DIR` | 空（WSL 内的 `~/.local/share/oah/node-v24.14.0-linux-x64`） | 便携 Linux Node 的安装目录（WSL 内路径） |
| `OAH_CLAUDE_PERMISSION_MODE` | `bypassPermissions` | Claude Code 权限模式；无人值守执行测试时需要较宽权限，建议只用可信仓库 |
| `OAH_CLAUDE_COMMAND` | `claude` | Claude Code 命令名或完整路径（「运行方式」页会自动探测） |
| `OAH_DEMO_DELAY_MS` | `550` | 彩排模式每一步的等待时间，测试时会调小 |

## 数据与安全说明

- **数据位置**：`data/oah.sqlite` 保存项目、角色、同事、任务、运行和事件；`data/worktrees/` 保存各任务工作树；`data/demo/forest-notes` 是示例项目（它也是一个普通 Git 仓库）；`data/runs/` 保存每轮 DSH 的提示词 `.prompt.md` 与单次模型 overlay `.dsh-overlay.yml`，便于排查。
- **不改你的主工作区**：任务只在任务工作树里发生改动，验收通过才会由工作台自动提交并合并。合并前会检查主仓库是否干净、是否在基础分支；冲突时会 `git merge --abort` 并返回可读的冲突文件列表。
- **关于 DSH 的模型与登录**：每次 DSH 运行都会在 `data/runs/` 生成一个单次 overlay（通过 `--patch` 传入），把 `agent-default-model` 设为 `provider: deepseek-official` + `model: deepseek-flash`（或该同事选的 `deepseek-v4-pro`），并在 headless profile 里重新启用已保存的 DSH 账号认证。不会改动全局的 `cordis.patch.yml`，也不复制密钥。headless profile 默认关闭的 credentials/authorization/deepseek-account 三行只在这次调用里打开。每轮 `sessionId` 会保存；反馈轮使用 `--session-id` 续接，上下文不丢。
- **关于岗位权限**：DSH 每个 run 的 overlay 会按岗位白名单配置 `tool-fs` 的 `read/readImage/write/edit/applyPatch` 开关，并禁用未选工具对应的插件（`tool-pwsh`、`tool-web`、`tool-subagent*`、`tool-workflow`、`tool-skill` 等）；`--permission-mode` 使用岗位的 `sandboxMode`（未设置 `OAH_DSH_PERMISSION_MODE` 时），审批策略仍是 `never`。**这比“工作树隔离”多了真正的工具与文件边界，但不是完整系统沙箱**：它只管文件系统，不限制网络、进程可见性或读取；完全权限的 Agent 仍可能访问工作区外的文件。Claude Code 也会按岗位白名单转换成 `--tools`（如 `Read/Glob/Grep`、`Edit/Write`、`Bash`、`Task` 等），但权限仍是 `bypassPermissions`，**没有 DSH 的文件沙箱**：只读岗位若同时勾了“运行命令”，仍可借 shell 写入工作树。Codex 不受岗位白名单约束，且未实测。
- **Windows 沙箱的实测边界**：本机 DSH 0.3.0-rc.4 的 `read-only` / `workspace-write` 使用 Windows ACL 沙箱。只读模式已实测拒绝 shell 写入（T-013）；`workspace-write` 下直接运行 `npm test` 会因 `node --test` 需要带管道的子进程而报 `spawn EPERM`。因此开发/测试/运维岗位用「受控测试执行器」运行 `npm test`。文件沙箱只约束 DSH；Claude Code 只有工具白名单，没有文件沙箱；Codex 不受岗位白名单约束。
- **WSL 临时副本隔离**：可用时，测试执行器把当前任务工作树用 tar 复制到 WSL 的 `/tmp/oah-test-*`（不带 `.git` 和 `node_modules`），用 Linux Node 运行，结束后删除；输出会标注「WSL 隔离副本」，真实任务工作树不会被测试改脏。这解决了 Windows 沙箱的 `spawn EPERM` 和测试污染工作树的问题，但**不是强安全边界**：WSL 里仍能访问 `/mnt` 和网络，只应用于可信仓库；需要 `node_modules` 或原生依赖的项目目前不适用。WSL 不可用、Node 缺失或被 `OAH_TEST_WSL_DISABLE=1` 关闭时会退回本机工作树运行，并在 stdout 前的隔离标签/stderr 中明确标注。
- **受控测试执行器的限制**：只允许运行 `package.json` 的 `test` 脚本（`npm test`），不提供任意命令执行；令牌只在本轮运行内存中有效；同一任务同时只允许一轮测试，180 秒超时；WSL 副本内也有 165 秒超时。它减少的是 DSH 工具面，并不把测试代码放进受网络与文件系统完全隔离的容器。
- **Windows ACL 修复记录**：首次实测 `workspace-write` 时，示例仓库报 `SetNamedSecurityInfoW Win32 5`；后来新任务 worktree 也复现同样问题。已用 DSH 的 `diagnose-windows-sandbox-acl` 脚本为示例仓库、对应 worktree 和 worktree 父目录补上当前用户缺少的 `WRITE_OWNER` 控制项并逐一验证。备份、报告与恢复脚本在 `data/acl-repair/`；文件内容与所有者未变。T-014 还观察到：shell 的工作区写权限只在工作树根目录显式授予，写 `docs/verification/` 子目录可能被拒；DSH 的文件工具仍可在沙箱边界内写文件。
- **新建 worktree 的 ACL 自动修复**：T-014、T-016 曾需要手工给新 worktree 补权限。现在工作台在 Windows 上启动“受 DSH 沙箱约束且岗位允许运行命令”的任务前，会自动运行最小修复：对任务工作树添加当前用户的 FullControl 允许项（补上 `WRITE_OWNER`），保留文件内容、所有者与拒绝项，并验证写入成功。补权记录在 `data/acl-repair/worktree-acl-autofix.jsonl` 并写入任务动态；修复失败会阻止这次启动、任务留在待办并返回明确错误。T-017 验证了全新 worktree 无需手工修复即可直接跑通 WSL 测试。`data/acl-repair/` 里旧的备份、报告与恢复脚本仍保留；`data/` 已被 Git 忽略。
- **DSH 版本**：PATH 里原来的全局 `dsh` 是 `0.1.1-rc.2`，没有 `--json` / `--session-id`，已直接升级到 `0.3.0-rc.4`；应用会探测版本能力，旧版会显示「需要升级 DSH」而不是悄悄失败。`dsh --version` 现在是 `0.3.0-rc.4`，项目里不再保留第二份本地 DSH 依赖。
- **协调者的接入方式**：工作台只在“大雁 + 岗位白名单包含 `shell`”的运行时注入 `OAH_CONTROL_URL` 与一次性 `OAH_AGENT_BADGE`，写入内存中的运行期令牌表；运行结束（含失败/取消）即删除。DSH 的 shell 子进程会按 `/KEY|PASSWORD|SECRET|TOKEN/i` 清洗环境变量，所以徽章变量故意叫 `BADGE`；`bin/oah-agent.mjs` 用它调用仅限本机的 `/api/agent-tools/*`。工具只开放查看上下文和新建待办任务，任务数每批最多 8 项，key/依赖会校验重名与循环。
- **Codex**：适配器已写好（`codex exec --json --full-auto`），但本次机器上 Codex 未登录，未做真实运行验证；未登录时它会显示为灰色选项，不会阻止你使用其他运行方式。
- **仅本机**：服务绑定回环地址，没有登录、权限或远程访问控制；不要把端口暴露给不可信网络。Agent 的模型调用费用由你本机的 CLI 账户承担。
- **重置**：停掉服务后删除 `data` 文件夹（确认没有你需要保留的数据），再启动会重新生成示例栖息地。你自己的真实仓库不会被删除。

## 验证

```powershell
pnpm test          # 后端接口与运行器集成测试（16 组，含 WSL 隔离执行器与自动 ACL 修复）
pnpm build         # 类型检查并构建前端
pnpm test:ui       # 用本机 Edge 驱动真实界面走完整流程
```

本次实现里真实跑过：

- **DSH 0.3.0-rc.4 · 啄木鸟小镰 · T-004（DeepSeek-V4.1-Flash）**：实际运行 `npm test`，新增 `test/tags.test.js` 与 `test/cli.test.js`，总计 **42 项全部通过**（原有 12 + 新增 30），没有改 `src/`；随后通过 `--session-id` 续接同一会话，再次实际运行并确认 42/42。**已验收合并入主分支**。它把两个边界契约问题写入了交付说明：标签匹配区分大小写、落单 `--tags` 被静默忽略。
- **DSH 0.3.0-rc.4 · 大雁青岚 · T-005（DeepSeek-V4.1-Flash）**：协调者实际运行受控协作工具，查看团队、任务板和 T-004 摘要后，一次性创建了 `T-006 → T-007 → T-008` 三项带负责人的任务（玄夜评审契约 → 阿堤实现 → 小镰验证），没有修改仓库文件。**已验收**。首轮发现 DSH 会清洗名字含 TOKEN 的环境变量，导致徽章丢失；改用 `OAH_AGENT_BADGE` 后复核轮只用了 2 个回合、5.7 秒，直接 `team`/`tasks` 成功。
- **DSH 0.3.0-rc.4 · 猫头鹰玄夜 · T-006（DeepSeek-V4.1-Flash）**：产出 `docs/contracts/tag-filter-boundaries.md` 契约评审。护林人拍板：标签保持**区分大小写**；落单 `--tags` 在 `list`/`add` 中统一**报错**（退出码 1）。**已验收**。
- **DSH 0.3.0-rc.4 · 河狸阿堤 · T-007（DeepSeek-V4.1-Flash）**：按拍板结果改 `src/cli.js`，同步测试与 README，`npm test` 45 项通过。**已验收合并**。
- **DSH 0.3.0-rc.4 · 啄木鸟小镰 · T-008 / T-010（DeepSeek-V4.1-Flash）**：独立验证。T-008 保留 53 项测试并如实报告了 `--tags --tags` 仍被当成标签值、损坏 `notes.json` 抢先报错两个边界问题；T-010 复核 T-009 的修复，58 项测试全绿，未改 `src/`。**均已验收**。
- **DSH 0.3.0-rc.4 · 河狸阿堤 · T-009（DeepSeek-V4.1-Flash）**：收紧 `--tags` 缺值解析（后接 `--tags` 或 `--tags=` 也报缺值）；`add`/`list` 的参数缺值校验先于读取 `notes.json`；`--tags=--tags` 仍可表达字面标签；同步契约文档状态与测试（56→58 项）。**已验收合并**。
- **DSH 0.3.0-rc.4 · 园丁鸟蓝尾 · T-002（DeepSeek-V4.1-Flash）**：补做早期遗留的交互设计收口，产出 `docs/design/tag-filter.md` 与无依赖的静态预览 `docs/design/preview/tag-filter.html`（28 条验收清单）；**已验收合并**。
- **自动接力实测 · 玄夜与蓝尾（DSH Flash）**：在真实界面勾选自动接力并验收 T-002 后，T-011 自动开始；玄夜评审发现设计说明有 2 个必须修的文档问题（`notes.json` 损坏时无命令/未知命令的行为、验收清单遗漏）。按同样方式验收 T-011 后，T-012 自动开始，蓝尾完成 4 项修订并由护林人验收。最终设计说明有 31 条可执行验收清单；**12 项任务全部完成**。
- **DSH 0.3.0-rc.4 · 大雁青岚 · T-013（角色权限自检）**：在“只读 + 查看文件/运行命令”的岗位策略下，真实执行 `oah-agent.mjs team` 成功；当前工具表没有 `write`；尝试用 shell `Set-Content` 写入工作区被只读沙箱拒绝；工作树没有产生文件。**已验收**。
- **DSH 0.3.0-rc.4 · 河狸阿堤 · T-014（受控测试执行器实测）**：岗位改为「仅工作区 + 查看文件/改文件/运行命令/受控测试」。实际运行 `node bin/oah-test.mjs` 两次，均由工作台执行 `npm test` 并返回 **退出码 0、58/58 通过**；工作树根目录的 shell 写入成功、工作区外写入被拒，探测文件已清理。首次运行时新 worktree 的 Windows ACL 缺少 `WRITE_OWNER`，修复后通过原会话续接完成。**已验收**；交付了 `docs/verification/controlled-test-runner.md`。之后 T-015 也已完成并验收。
- **DSH 0.3.0-rc.4 · 松鼠栗子 · T-015（发布前检查清单）**：完成 README 末尾的发布前检查清单（测试、文档预览、两条标签契约）；实际运行返回 **52,774 token**（输入 13,935、输出 1,975、缓存读 36,864、1 个有 token 记录的运行），该 token 数字已进入账本 API 和页面。**已验收合并**。
- **DSH 0.3.0-rc.4 · 河狸阿堤 · T-016（WSL 隔离测试实测）**：真实执行 `node bin/oah-test.mjs`，输出 **`受控测试（WSL 隔离副本）：npm test（2596 ms）`**、退出码 **0**、**58/58 通过**；Linux Node 24.14.0 在 `/tmp/oah-test-*` 临时副本中运行，临时目录已清理，真实工作树只改了 `docs/verification/controlled-test-runner.md`。**已验收合并**。该任务首次运行也遇到新 worktree 的 `WRITE_OWNER` 缺失，修复后原会话续接成功。
- **DSH 0.3.0-rc.4 · 河狸阿堤 · T-017（自动 ACL 修复回归）**：全新 worktree 未做任何手工权限操作，工作台启动前自动补齐权限并记录 `worktree-acl-autofix.jsonl`；任务随后通过 `oah-test.mjs` 在 WSL 隔离副本跑出 **退出码 0、58/58 通过**，没有遇到 `sandbox-local` / `WRITE_OWNER` / ACL 错误，工作树未产生文件改动。**已验收**。
- **Claude Code 2.1.126 · 松鼠小柯 · T-018（接入自检）**：从「运行方式」页的一键入口招募（无需改配置）；真实任务输出 `Claude Code 已接入林地。`，1 个回合、**8,308 token**、费用约 **$0.05**，工作树无改动。**已验收**。Claude Code 的 token 与费用已进入用量账本；当前 7 位演示同事中 6 位 DSH，1 位 Claude Code。
- **DSH 0.1 / 0.3 早期 · 松鼠栗子 · T-003** 与**历史 · 河狸阿堤 · T-001**：T-003 的 README 改写与 T-001 的 Claude Code 标签实现都已验收合并。切换 DSH 前 6 位演示同事全部使用 DSH + `deepseek-flash`；现在新增 Claude Code 同事「小柯」。
- **自动化**：`pnpm test`（18 组，新增同事离职/重新邀请与未完成任务拦截测试；含 Claude Code 岗位工具映射、Windows 工作树 ACL 自动修复幂等/失败兜底、时间范围/预算告警、WSL 隔离测试、任务编辑、归档/恢复门禁、用量统计、岗位工具白名单/沙箱策略持久化、受控测试令牌鉴权）通过；`pnpm test:ui` 用本机 Edge 走通「连接仓库 → 招募 → 新建任务 → 执行 → 退回修改 → 验收合并 → 自定义岗位 → 编辑岗位」。
- **真实界面与真实数据验证**：用本机 Edge 在任务详情把 T-015 从「整理发布前检查清单」编辑为「…（更新）」并改为「要紧」；在 T-001 上点归档后跳到归档架并成功恢复；随后归档 T-001～T-010，归档架显示 10 项。用量账本读取到 **25 轮真实运行（24 成功、1 失败、283 回合、31 分 56 秒、80,364 token、3 条运行带费用合计 $2.95）**，与接口汇总一致。浏览器实测了运行方式页、Claude Code 一键招募、5 个时间范围选项、自定义日期倒置提示、预算编辑保存（30 轮 / 100,000 Token / $5）和三类超预算告警，页面无运行时错误。演示预算目前运行轮次用到 25/30（83%）、Token 80,364/100,000（80%），两项都显示“接近预算”。T-016 之后真实验证了 WSL 隔离副本测试，T-017 验证了自动 ACL 修复，T-018 验证了 Claude Code 接入。浏览器实测让 Claude 同事「小柯」离职（状态变为已离职、从在岗名册隐藏），再重新邀请回林地，最终恢复在岗。

测试里没有替用户做自动验收，也没有为了看起来通过而删减日志：早期失败过的一轮（例如第一次 DSH 因 Windows 命令行参数里的换行报错）仍保留在数据库历史里。

> 前端是 Vite + React 19，后端是 Express 5 + Node 内置 SQLite（`node:sqlite`，启动时会有一条实验性 API 的 Node 提示），字体用本地的 ZCOOL XiaoWei 与 Fraunces，不依赖在线资源。

## 目录

```text
server/         本地 daemon：SQLite、Git 工作树、运行器（DSH/Claude/Codex/彩排）、SSE
shared/         物种与接口类型（前后端共用）
src/            林地的界面
  components/   动物画像（原创 SVG）、侧栏、任务卡、正文渲染等
  pages/        栖息地 / 任务板 / 任务详情 / 归档架 / 用量账本 / 岗位图鉴 / 同事档案
  dialogs/      连接仓库、招募、安排任务、编辑任务、岗位编辑、调整工牌
tests/          API 集成测试与 Playwright 界面走查
examples/       示例项目模板「林间便签」
docs/previews/  界面预览图
data/           运行数据（已 gitignore；首次启动自动生成）
```

## 目前的边界（下一步再说）

现在有了**受控的协调者派工**和**简单任务依赖**，但还不是一个全自动的「AI 公司」：

- 大雁能看团队/任务板，能新建已指派、带依赖的待办任务；不能验收、合并、启动其他同事或修改任务状态；
- 依赖只有「完成后才能开工」这一种门禁。验收时可以勾选自动接力，但它只启动**直接后继**中已指派、前置全部满足的任务；没有全自动触发或链条继续自动验收；
- DSH 的工具白名单与文件沙箱现在会真实执行，内置岗位默认不再使用完全权限。Claude Code 已按岗位传 `--tools` 白名单，但命令权限仍是 `bypassPermissions`，没有 DSH 的文件沙箱；Codex 不受岗位白名单约束且未实测。受控测试执行器有 WSL 时用临时副本隔离（真实工作树不被测试修改），但 WSL 仍可访问 `/mnt` 与网络，不是强安全边界；无 WSL 时会退回本机工作树。Windows 沙箱不限制网络与进程可见性。
- 还没有定时任务、外部连接器、移动端、多用户权限、拖拽看板、任务删除；归档是单个任务的收起/恢复。同事目前是离职归档与重新邀请，不提供物理删除（历史仍保留）。用量账本有时间和预算，但没有导出、趋势图、预算通知（只在页面显示告警）；费用仍无 DSH 精确金额。

建议的下一步顺序：

1. 把本机 Node 升到 DSH 声明的 24.22.3+（当前 24.14.0 可运行但有 EBADENGINE 警告），并重跑全部回归；
2. 在 WSL 里补齐依赖安装或改用真正的容器，让带 `node_modules`/原生依赖的仓库也能走隔离测试；把受控测试执行器扩展为可配置的构建/测试命令；
3. 用量账本支持导出、趋势图和预算通知；若 DSH 后续版本返回精确费用字段再接上；
4. 把「运行方式」页继续扩展成通用接入向导：支持 ACP 兼容 Agent、通用 CLI / HTTP API 模板，不再只能接入内置运行方式；
5. 桌宠/桌面壳、定时任务、通知与任务永久删除（带二次确认）；更完整的调度（允许大雁提出后续计划或直接触发已满足依赖的任务，但保留护林人的验收门禁）。
