# 林地 · Windows 桌面版

这是 Windows 桌面版的独立目录，不修改原有 Web 开发方式。

## 当前里程碑

已完成的桌面基础壳：

- Electron 主窗口直接打开现有的 React 界面，不启动系统浏览器、不显示地址栏
- 后端以 Electron `utilityProcess` 运行打包后的 `engine/server.mjs`
- Node 运行时随 Electron 提供，不要求用户另外安装 Node
- 随机回环端口；每次启动生成桌面会话令牌，Electron 自动给 API/SSE 请求附加令牌
- 数据写入用户目录，不写入安装目录
- 单实例运行、窗口关闭后停止内置引擎、引擎异常退出提示
- 生成 Windows x64 单文件便携版：`release/Woodland-Portable-0.1.0.exe`
- Agent 配置：可新增、编辑、启停可复用的运行配置（运行方式、模型、名称、版本号）；可绑定到同事，也可从配置直接招募
- 配置版本历史：每次创建、编辑或启停都会保存不可变快照；配置卡片的「历史」可查看旧版本并恢复，恢复会追加新版本，不改写已有历史
- 旧同事按运行方式 + 模型在升级时一次性迁移为默认 Agent 配置并绑定，后续解绑或不绑定配置的同事不会被重启逻辑重新绑定
- 适配器注册入口：`registerAgentAdapter({ descriptor, start, probe })`，调度器从注册表查找运行方式
- 通用协议：`cli-stdio`（提示词经 stdin → stdout 交付）和 `http-chat`（OpenAI 兼容 chat/completions，可选本机 DPAPI API Key 或环境变量 Bearer key），在 Agent 配置中填写命令/接口地址
- 每份 Agent 配置可独立「测试连接」：内置方式重新探测；CLI 检查可执行程序与 `--version`；HTTP 用一次最小兼容请求验证地址与保存的 Key 或环境变量
- 任务与群聊运行时按同事绑定的 Agent 配置解析实际运行方式与模型；旧版直接填运行方式的同事继续兼容
- 不可变运行快照：任务与群聊在启动时固定 Agent 配置 ID/版本、适配器、配置模型、实际模型、岗位权限和适配器实际权限；快照不复制配置 settings 或凭据，数据库触发器禁止改写
- 运行快照用于会话续接与账单归属：配置版本、有效模型、岗位更新时间或适配器权限策略变化后不会续接旧会话；任务运行卡和群聊回复显示当时的配置与权限
- 本机凭据：桌面版由 Electron 主进程使用 `safeStorage` 异步接口加解密，引擎只通过私有 `utilityProcess` 通道请求当前需要的凭据；Web 模式保留 Windows DPAPI 回退；旧的 DPAPI 密文会在桌面启动时迁移为 safeStorage
- 凭据保护范围：`http-chat` 的 API Key 和 `cli-stdio` / `acp-stdio` 的环境变量都支持加密保存、替换和清除；配置 API、版本历史和运行快照只保留元数据，不返回密文或明文；运行和测试优先使用已保存的凭据，HTTP 未保存时回退环境变量；CLI/ACP 只注入已保存的环境变量，OAH_ 前缀由林地保留
- 凭据绑定：修改 HTTP 接口地址或切换适配器会清除旧 API Key；更换 CLI/ACP 可执行程序或切换适配器会清除旧环境变量，避免把旧凭据交给新的程序或接口
- 外部适配器自动发现：启动时扫描数据目录的 `adapters/*.mjs`（或 `OAH_ADAPTERS_DIR`），校验描述与启动函数后注册到运行方式注册表；插件可声明设置校验、通过「扩展设置 JSON」配置，并使用加密环境变量；新增插件文件可在「重新探测」时扫描，修改已加载插件需要重启
- 外部适配器是受信任的本地代码，在引擎进程中运行；系统不会从配置模板、HTTP 响应或下载内容中自动加载插件
- ACP · stdio：实现 ACP v1 初始化握手、session/new、session/prompt、流式 agent_message_chunk、文件读写与权限请求处理；文件访问受岗位工具白名单和工作区根目录限制，可以取消运行；测试连接会执行 ACP 初始化握手
- ACP 当前限制：端到端参数能力未实现；客户端不声明终端能力；Agent 进程仍以当前用户身份运行，不是操作系统沙箱；Agent 自己启动的命令由该程序负责
- Agent 配置模板：每份配置可「导出」为 JSON，「导入模板」先预览再导入；模板只包含 `format`、`version`、`name`、`adapterId`、`model`，不包含本机命令、接口地址、扩展设置、环境变量或凭据
- 模板导入：生成新 ID 的停用草稿（版本 1、空设置），补齐本机连接并测试后才能启用；同名配置不会被覆盖；未知字段和无效格式会被服务端拒绝；停用草稿可回滚到空设置版本。当前格式详见 [当前导出模板格式](../docs/desktop/agent-profile-template.md)

完整规划见 [桌面版设计稿](../docs/desktop/README.md)。

## 本地开发

前置条件：Node 24、pnpm、Windows Git。

```powershell
# 仓库根目录
pnpm install
pnpm build

# windows 目录
cd windows
npm install
npm run build:engine
npm start
```

开发模式默认把数据放在 `windows/.dev-data/`。可以用 `WOODLAND_HOME` 或 `WOODLAND_DATA_DIR` 覆盖。

如果是在自动化/IDE 的终端里启动 Electron，先确认没有继承 `ELECTRON_RUN_AS_NODE=1`，否则 Electron 会被当作 Node 执行并立即退出：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
```

## 构建 Windows 便携版

```powershell
cd windows
npm run build:win
```

产物：

- `release/Woodland-Portable-0.1.0.exe`：可直接双击的单文件便携版
- `release/win-unpacked/Woodland.exe`：解包后的同一份应用，用于调试和集成测试

网络访问 GitHub Release 失败时，可以使用 Electron 镜像：

```powershell
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
```

`pnpm run build:win` 会先做根目录前端构建，再通过 `scripts/build-engine.mjs` 用 esbuild 把 Node 服务及依赖打成单文件，并复制运行资源到 `engine/`，最后由 electron-builder 打包。`engine/`、`node_modules/`、`release/` 不进入 Git。

## 数据位置

正式版默认使用：

```text
%LOCALAPPDATA%\Woodland\data\        SQLite、备份、工作树、日志等
%LOCALAPPDATA%\Woodland\desktop\     Electron 用户目录/缓存
%LOCALAPPDATA%\Woodland\logs\desktop.log
```

`WOODLAND_HOME` 可以把整个根切到别处；`WOODLAND_DATA_DIR` 只覆盖数据目录。

## 桌面鉴权

设置 `OAH_DESKTOP_TOKEN` 后，除 `/api/agent-tools/*` 外的 `/api/*` 都需要请求头：

```text
x-woodland-desktop-token: <本次启动令牌>
```

渲染进程不能直接拿到 Node；preload 只暴露只读的 `window.woodlandDesktop`。Agent 助手 CLI 继续用各自运行期徽章访问 `/api/agent-tools/*`，不需要桌面令牌。普通 Web 开发模式和现有测试不设置该变量，行为保持不变。

## 已做的验证

- 单独从 `windows/engine` 启动打包后的服务：无令牌 401、正确令牌 200，静态页面可加载
- `release/win-unpacked/Woodland.exe`：窗口加载、`window.woodlandDesktop`、`/api/health`、`/api/bootstrap`、EventSource 鉴权均通过
- `release/Woodland-Portable-0.1.0.exe`：实际解包启动后连接窗口，确认界面、API、临时数据目录正常，关闭窗口后进程退出
- 打包版凭据迁移：Web 模式的旧 DPAPI 密文在桌面启动时迁移为 `safeStorage` 并成功调用本地 HTTP；替换 Key 后重启桌面程序仍能从主进程解密并完成鉴权调用
- CLI 环境变量：保存后注入真实子进程；更换可执行程序后旧变量被清除；界面支持新增、替换和删除
- 外部适配器：启动自动发现、设置校验、加密环境变量、真实任务运行和界面创建均通过
- ACP：握手、会话、流式交付、文件读写与岗位白名单、权限拒绝、取消和界面配置均通过
- 配置模板：API 验证可分享字段、未知字段拒绝、新 ID 停用草稿和回滚；界面走查验证下载导出、预览和导入
- 原 Web 测试：`pnpm test` 69/69、`pnpm test:ui` 通过

## 尚未完成（下一批）

当前是桌面壳第一里程碑，不是完整的设计稿交付：

- 托盘常驻、关闭确认、后台继续任务、自动更新
- 首次启动向导、旧数据导入、依赖体检
- 应用图标、代码签名、安装版（NSIS）、arm64
- 将界面 API 从回环 HTTP 逐步切到 IPC
- 旧设计中列出的备份完整恢复、迁移锁、所有事件定向失效等 P0 可靠性改造
