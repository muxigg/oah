# 外部适配器插件开发

林地会在启动时自动扫描数据目录下的 `adapters/*.mjs`。用户也可以设置 `OAH_ADAPTERS_DIR` 指向另一个本地目录。

## 安全边界

- 插件是**受信任的本地代码**，在林地引擎进程中运行，拥有与引擎相同的操作系统权限，没有沙箱。不要加载来源不明的脚本。
- 插件文件必须由用户手动放入适配器目录；配置模板、运行结果、HTTP 响应和备份恢复都不会自动写入或加载插件。
- 修改已经加载的插件文件后需要重启林地；新增文件可以通过「重新探测」或 `POST /api/runtime-adapters/discover` 扫描。
- 凭据不要写进扩展设置。使用其配置卡片的「环境变量」保存加密凭据，插件在运行时从 `ctx.profileCredentials.env` 读取。

## 模块接口

一个 `.mjs` 文件必须默认导出一个对象：

```js
export default {
  descriptor: {
    id: 'echo-local',
    label: '本地回显',
    description: '将提示词原样作为交付文本返回。',
    supportsModel: false,
    supportsResume: false,
    capabilities: ['标准输入输出'],
    permissionNote: '只回显文本，不提供文件或命令工具。',
  },
  probe: (descriptor) => ({
    ...descriptor,
    installed: true,
    available: true,
    statusLabel: '按配置使用',
    detail: 'Echo 已加载',
  }),
  normalizeSettings: (input) => {
    const prefix = String(input?.prefix ?? '').trim();
    return { prefix };
  },
  start: (ctx) => ({
    cancel() {},
    promise: Promise.resolve({
      status: 'succeeded',
      exitCode: 0,
      summary: `${ctx.profileSettings?.prefix ?? ''}${ctx.prompt}`,
    }),
  }),
};
```

### descriptor

- `id`：小写字母、数字和连字符，长度 2–40，不能与内置运行方式或其他插件重复。
- `label`、`description`、`capabilities`、`permissionNote`：展示给护林人的信息。
- `supportsModel`、`supportsResume`：该插件是否接受模型名、是否支持会话续接。
- 插件会被标记为 `profileOnly`：必须通过 Agent 配置选择运行方式和扩展设置。

### 函数

- `start(ctx)` 必须返回 `{ promise, cancel() }`。`ctx` 与内置适配器一致，包含任务/群聊上下文、提示词、工作目录、岗位权限、`profileSettings` 和当前配置的脱敏环境变量。
- `probe(descriptor)` 可选。未提供时插件显示为按配置使用。
- `normalizeSettings(input)` 可选。它必须返回一个 JSON 对象；未提供时会保存用户输入的 JSON 对象本身。扩展设置上限为 16 KB。

## 配置与运行

插件注册后出现在「Agent 配置」的运行方式下拉框里，可填写 JSON 扩展设置。保存配置后，通过卡片的「环境变量」按钮保存加密凭据。任务和群聊解析配置时，会把扩展设置与解密后的环境变量交给 `start(ctx)`，但不会把凭据写入运行快照或日志。

```
ctx.profileSettings        // 经 normalizeSettings 处理后的非敏感扩展设置
ctx.profileCredentials.env // { [变量名]: 明文值 }，只包含该配置保存的变量
```
