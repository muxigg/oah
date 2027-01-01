import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import readline from 'node:readline';
import { spawn as crossSpawn, spawnSync as crossSpawnSync } from 'cross-spawn';
import type {
  Agent,
  EventKind,
  Project,
  Role,
  Run,
  RuntimeId,
  RuntimeInfo,
  RuntimeProfileSettings,
  Task,
} from '../shared/types';
import { dataDir, demoDelayMs } from './config';
import { startAcpStdio } from './acpStdio';

/* ----------------------------- capability probe ---------------------------- */

export interface RuntimeDescriptor {
  id: RuntimeId;
  label: string;
  description: string;
  supportsModel: boolean;
  supportsResume: boolean;
  experimental?: boolean;
  defaultModel?: string | null;
  modelOptions?: Array<{ id: string; label: string }>;
  capabilities?: string[];
  permissionNote?: string;
  plugin?: boolean;
  profileOnly?: boolean;
}

export const RUNTIME_DESCRIPTORS: RuntimeDescriptor[] = [
  {
    id: 'dsh',
    label: 'DeepSeek Harness',
    description: '在本机 DSH 0.3 headless 中执行，默认使用 DeepSeek-V4.1-Flash。支持实时事件流与会话续接；工具白名单与文件沙箱按岗位设置，完全权限仅用于可信项目。',
    supportsModel: true,
    supportsResume: true,
    defaultModel: 'deepseek-flash',
    modelOptions: [
      { id: 'deepseek-flash', label: 'DeepSeek-V4.1-Flash' },
      { id: 'deepseek-v4-pro', label: 'DeepSeek-V4-Pro' },
    ],
    capabilities: ['按岗位限制工具', 'DSH 文件沙箱', '会话续接', 'Token 用量'],
    permissionNote: '按岗位白名单生成 DSH overlay，并按岗位设置只读、仅工作区或完全权限。',
  },
  {
    id: 'claude',
    label: 'Claude Code',
    description: '在本机 Claude Code 非交互模式中执行。支持实时事件流、会话续接、按岗位限制工具和 Token/费用统计；不提供 DSH 的文件沙箱，默认跳过命令确认以便运行测试，请只用于可信项目。',
    supportsModel: true,
    supportsResume: true,
    capabilities: ['按岗位限制工具', '会话续接', 'Token 用量', '费用记录'],
    permissionNote: '使用岗位工具白名单传 --tools，但命令权限仍是 bypassPermissions，没有 DSH 的文件沙箱。只读岗位若开了“运行命令”，仍可借 shell 写入工作树。',
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    description: '在 workspace-write 沙箱中执行。需要先在本机完成 codex 登录。',
    supportsModel: true,
    supportsResume: true,
    capabilities: ['会话续接', 'workspace-write 沙箱'],
  },
  {
    id: 'demo',
    label: '彩排模式',
    description: '不调用模型，用模拟步骤真实走通工作区、记录、差异与验收。用来试界面或做开发测试。',
    supportsModel: false,
    supportsResume: false,
    capabilities: ['彩排流程', '不消耗模型额度'],
  },
];

const adapterProbes = new Map<string, (descriptor: RuntimeDescriptor) => Promise<RuntimeInfo> | RuntimeInfo>();
const adapterStarts = new Map<string, (ctx: AgentRunContext) => AgentRunHandle>();
const adapterSettingsNormalizers = new Map<string, (raw: unknown) => RuntimeProfileSettings>();

export interface AgentAdapterRegistration {
  descriptor: RuntimeDescriptor;
  start: (ctx: AgentRunContext) => AgentRunHandle;
  probe?: (descriptor: RuntimeDescriptor) => Promise<RuntimeInfo> | RuntimeInfo;
  normalizeSettings?: (raw: unknown) => RuntimeProfileSettings;
}

/**
 * Register a new Agent protocol with the same normalized run context as the
 * built-in runtimes. Its descriptor is exposed by /api/runtimes and its
 * adapter id can be saved in an Agent profile without touching scheduler code.
 */
export function registerAgentAdapter(registration: AgentAdapterRegistration): void {
  if (RUNTIME_DESCRIPTORS.some((descriptor) => descriptor.id === registration.descriptor.id)) {
    throw new Error(`Agent 运行方式「${registration.descriptor.id}」已经注册。`);
  }
  RUNTIME_DESCRIPTORS.push(registration.descriptor);
  adapterStarts.set(registration.descriptor.id, registration.start);
  if (registration.probe) adapterProbes.set(registration.descriptor.id, registration.probe);
  if (registration.normalizeSettings) adapterSettingsNormalizers.set(registration.descriptor.id, registration.normalizeSettings);
  probeCache = null;
}

export function agentAdapterSettingsNormalizer(adapterId: RuntimeId): ((raw: unknown) => RuntimeProfileSettings) | undefined {
  return adapterSettingsNormalizers.get(adapterId);
}

function dshCommand(): string {
  return process.env.OAH_DSH_COMMAND?.trim() || 'dsh';
}

function claudeCommand(): string {
  return process.env.OAH_CLAUDE_COMMAND?.trim() || 'claude';
}

let probeCache: { at: number; value: RuntimeInfo[] } | null = null;

function probe(command: string, args: string[], timeout = 8_000) {
  const r: any = crossSpawnSync(command, args, {
    encoding: 'utf8',
    timeout,
    windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  });
  return {
    ok: r.status === 0,
    stdout: String(r.stdout || '').trim(),
    stderr: String(r.stderr || '').trim(),
    error: r.error as Error | undefined,
  };
}

function firstLine(text: string): string {
  return (text || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
}

export async function probeRuntimes(force = false): Promise<RuntimeInfo[]> {
  if (!force && probeCache && Date.now() - probeCache.at < 15_000) return probeCache.value;

  const infos: RuntimeInfo[] = [];
  for (const descriptor of RUNTIME_DESCRIPTORS) {
    const customProbe = adapterProbes.get(descriptor.id);
    if (customProbe) {
      infos.push({ ...descriptor, ...(await customProbe(descriptor)) });
      continue;
    }
    if (descriptor.id === 'demo') {
      infos.push({
        ...descriptor,
        installed: true,
        available: true,
        statusLabel: '随时可用',
        detail: '不消耗模型额度',
      });
      continue;
    }

    if (descriptor.id === 'claude') {
      const version = probe(claudeCommand(), ['--version']);
      let loggedIn = false;
      let authText = '';
      if (version.ok) {
        const auth = probe(claudeCommand(), ['auth', 'status']);
        try {
          const parsed = JSON.parse(auth.stdout);
          loggedIn = Boolean(parsed.loggedIn);
          authText = parsed.authMethod === 'oauth_token' ? 'OAuth 登录' : parsed.apiProvider || '';
        } catch {
          loggedIn = false;
        }
      }
      infos.push({
        ...descriptor,
        installed: version.ok,
        available: version.ok && loggedIn,
        statusLabel: !version.ok ? '未安装' : loggedIn ? '已就绪' : '未登录',
        detail: version.ok ? `${firstLine(version.stdout) || 'Claude Code'}${authText ? ` · ${authText}` : ''}` : firstLine(version.stderr) || '找不到 claude 命令',
      });
    } else if (descriptor.id === 'codex') {
      const version = probe('codex', ['--version']);
      const login = version.ok ? probe('codex', ['login', 'status']) : { ok: false, stdout: '', stderr: '' };
      infos.push({
        ...descriptor,
        installed: version.ok,
        available: version.ok && login.ok,
        statusLabel: !version.ok ? '未安装' : login.ok ? '已就绪' : '未登录',
        detail: version.ok ? `${firstLine(version.stdout)}${login.ok ? ' · 已登录' : ' · 请先运行 codex login'}` : '找不到 codex 命令',
      });
    } else if (descriptor.id === 'dsh') {
      const version = probe(dshCommand(), ['--version']);
      const help = version.ok ? probe(dshCommand(), ['--profile', process.env.OAH_DSH_PROFILE || 'headless', '--help'], 12_000) : null;
      const modern = Boolean(help?.ok && help.stdout.includes('--json') && help.stdout.includes('--session-id'));
      infos.push({
        ...descriptor,
        installed: version.ok,
        available: modern,
        statusLabel: !version.ok ? '未安装' : modern ? '已就绪' : '需要升级 DSH',
        detail: version.ok
          ? `${firstLine(version.stdout) || 'dsh'} · 全局命令${modern ? ' · 默认 DeepSeek-V4.1-Flash (deepseek-flash)' : ' · 缺少 headless JSON / 会话续接支持，请运行 npm install -g @deepseek-ai/dsh@latest'}`
          : firstLine(version.stderr) || '找不到 dsh 命令',
      });
    } else {
      infos.push({
        ...descriptor,
        installed: false,
        available: false,
        statusLabel: '未知运行方式',
        detail: '',
      });
    }
  }
  probeCache = { at: Date.now(), value: infos };
  return infos;
}

export function runtimeMeta(id: RuntimeId): RuntimeDescriptor | undefined {
  return RUNTIME_DESCRIPTORS.find((r) => r.id === id);
}

/* ----------------------------- run-time helpers ---------------------------- */

export interface AgentRunContext {
  run: Run;
  task: Task;
  role: Role;
  agent: Agent;
  project: Project;
  cwd: string;
  prompt: string;
  resumeSessionId: string | null;
  env: Record<string, string>;
  profileSettings?: RuntimeProfileSettings;
  profileCredentials?: { apiKey?: string; env?: Record<string, string> };
  onEvent(kind: EventKind, title: string, text: string, metadata?: unknown): void;
  onSession(sessionId: string): void;
}

function startCliStdio(ctx: AgentRunContext): AgentRunHandle {
  const settings = ctx.profileSettings;
  if (!settings?.command) return { cancel: () => {}, promise: Promise.resolve(makeFailure('CLI 配置缺少可执行程序路径。')) };
  let cancelled = false;
  let finished = false;
  let child: ReturnType<typeof crossSpawn> | null = null;
  const promise = new Promise<AgentRunOutcome>((resolve) => {
    try {
      child = crossSpawn(settings.command!, settings.args || [], {
        cwd: ctx.cwd,
        env: { ...process.env, ...(ctx.profileCredentials?.env || {}), ...ctx.env },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve(makeFailure(error instanceof Error ? error.message : String(error)));
      return;
    }
    let stdout = '';
    let stderr = '';
    const done = (outcome: AgentRunOutcome) => {
      if (finished) return;
      finished = true;
      resolve(outcome);
    };
    child.stdout?.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
    child.on('error', (error) => done(makeFailure(`无法启动 CLI：${error.message}`)));
    child.on('close', (code) => {
      if (cancelled) return done({ status: 'cancelled', exitCode: code, summary: '', error: '这一轮已被叫停。' });
      if (code === 0) {
        const summary = stdout.trim() || '外部 CLI 正常结束，但没有输出文本。';
        ctx.onEvent('assistant', '', summary);
        return done({ status: 'succeeded', exitCode: 0, summary });
      }
      done(makeFailure(stderr.trim().slice(-1800) || `CLI 退出码 ${code}`));
    });
    child.stdin?.on('error', () => { /* the child may close stdin early */ });
    child.stdin?.end(ctx.prompt);
  });
  return { promise, cancel: () => { cancelled = true; try { child?.kill(); } catch { /* already gone */ } } };
}

function startHttpChat(ctx: AgentRunContext): AgentRunHandle {
  const settings = ctx.profileSettings;
  if (!settings?.endpoint) return { cancel: () => {}, promise: Promise.resolve(makeFailure('HTTP 配置缺少接口地址。')) };
  const controller = new AbortController();
  const apiKey = ctx.profileCredentials?.apiKey || (settings.apiKeyEnv ? process.env[settings.apiKeyEnv] : '');
  const promise = (async (): Promise<AgentRunOutcome> => {
    if (settings.apiKeyEnv && !apiKey) return makeFailure(`没有找到环境变量 ${settings.apiKeyEnv} 中的 API Key。`);
    try {
      const response = await fetch(settings.endpoint!, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model: ctx.agent.model || undefined, messages: [{ role: 'user', content: ctx.prompt }] }),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) return makeFailure(`HTTP Agent 返回 ${response.status}：${text.slice(0, 1800)}`);
      let payload: any = null;
      try { payload = JSON.parse(text); } catch { payload = text; }
      const content = typeof payload === 'string'
        ? payload
        : Array.isArray(payload?.choices?.[0]?.message?.content)
          ? payload.choices[0].message.content.map((part: any) => part?.text || '').join('')
          : payload?.choices?.[0]?.message?.content || payload?.content || payload?.output_text || '';
      const summary = String(content || '').trim();
      if (!summary) return makeFailure('HTTP Agent 正常返回，但没有可读的文本响应。');
      ctx.onEvent('assistant', '', summary);
      return { status: 'succeeded', exitCode: 0, summary };
    } catch (error) {
      if (controller.signal.aborted) return { status: 'cancelled', exitCode: null, summary: '', error: '这一轮已被叫停。' };
      return makeFailure(error instanceof Error ? error.message : String(error));
    }
  })();
  return { promise, cancel: () => controller.abort() };
}

export interface AgentRunOutcome {
  status: 'succeeded' | 'failed' | 'cancelled';
  exitCode: number | null;
  summary: string;
  error?: string;
  sessionId?: string | null;
  costUsd?: number | null;
  durationMs?: number | null;
  numTurns?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  reasoningTokens?: number | null;
  totalTokens?: number | null;
}

export interface AgentRunHandle {
  promise: Promise<AgentRunOutcome>;
  cancel(): void;
}

function numeric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function clip(text: string, max = 1600): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…（已截断）`;
}

function stderrTail(lines: string[], max = 2400): string {
  return clip(lines.join('\n').trim(), max);
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
}

interface ProcessResult {
  exitCode: number | null;
  cancelled: boolean;
  spawnError: Error | null;
  stderr: string;
}

class ManagedProcess {
  child: ReturnType<typeof crossSpawn>;
  closed: Promise<ProcessResult>;
  stdoutLines: string[] = [];
  private stderrLines: string[] = [];
  private cancelledFlag = false;
  private spawnError: Error | null = null;
  private resolveClosed!: (result: ProcessResult) => void;
  private settled = false;

  constructor(
    command: string,
    args: string[],
    options: { cwd: string; env?: NodeJS.ProcessEnv },
    onStdoutLine: (line: string) => void,
  ) {
    this.closed = new Promise<ProcessResult>((resolve) => {
      this.resolveClosed = resolve;
    });
    this.child = crossSpawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...(options.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdout = readline.createInterface({ input: this.child.stdout! });
    stdout.on('line', (line) => {
      this.stdoutLines.push(line);
      if (this.stdoutLines.length > 4000) this.stdoutLines.shift();
      try {
        onStdoutLine(line);
      } catch (error) {
        ctxSafeLog(`stdout line handler failed: ${String(error)}`);
      }
    });
    const stderr = readline.createInterface({ input: this.child.stderr! });
    stderr.on('line', (line) => {
      if (!line.trim()) return;
      this.stderrLines.push(line);
      if (this.stderrLines.length > 300) this.stderrLines.shift();
    });
    this.child.on('error', (error) => {
      this.spawnError = error;
      this.finish(null);
    });
    this.child.on('close', (code) => {
      this.finish(code);
    });
  }

  private finish(code: number | null) {
    if (this.settled) return;
    this.settled = true;
    // Let readline drain already-buffered lines before resolving.
    setImmediate(() => {
      this.resolveClosed({
        exitCode: code,
        cancelled: this.cancelledFlag,
        spawnError: this.spawnError,
        stderr: this.stderrLines.join('\n').trim(),
      });
    });
  }

  get stderr(): string {
    return this.stderrLines.join('\n').trim();
  }

  writeStdin(text: string) {
    try {
      this.child.stdin?.end(text);
    } catch {
      /* process may already have exited */
    }
  }

  cancel() {
    if (this.settled || this.cancelledFlag) return;
    this.cancelledFlag = true;
    killTree(this.child.pid);
    try {
      this.child.kill();
    } catch {
      /* ignore */
    }
  }
}

function ctxSafeLog(message: string) {
  if (process.env.OAH_DEBUG_RUNTIME === '1') console.error(`[runtime] ${message}`);
}

function makeFailure(error: string, exitCode: number | null = null): AgentRunOutcome {
  return { status: 'failed', exitCode, summary: '', error };
}

/* ------------------------------- Claude Code ------------------------------- */

function toolPresentation(name: string, input: any): { label: string; text: string } {
  const obj = input && typeof input === 'object' ? input : {};
  const pick = (...keys: string[]) => {
    for (const key of keys) if (typeof obj[key] === 'string' && obj[key].trim()) return obj[key] as string;
    return '';
  };
  const original = name || '';
  const lower = original.toLowerCase();
  const normalized =
    ['bash', 'pwsh', 'powershell', 'shell', 'terminal'].includes(lower)
      ? 'Bash'
      : lower === 'read'
        ? 'Read'
        : lower === 'read_image'
          ? 'ReadImage'
          : lower === 'write'
            ? 'Write'
            : lower === 'edit'
              ? 'Edit'
              : lower === 'glob'
                ? 'Glob'
                : lower === 'grep'
                  ? 'Grep'
                  : lower === 'web_fetch'
                    ? 'WebFetch'
                    : lower === 'web_search'
                      ? 'WebSearch'
                      : ['todo_write', 'todo'].includes(lower)
                        ? 'TodoWrite'
                        : lower === 'skill'
                          ? 'Skill'
                          : ['task', 'subagent'].includes(lower)
                            ? 'Task'
                            : original;
  switch (normalized) {
    case 'Bash':
      return {
        label: '运行命令',
        text: clip([pick('description'), pick('command')].filter(Boolean).join('\n'), 1800),
      };
    case 'Read':
      return { label: '读取文件', text: clip(pick('file_path', 'path'), 500) };
    case 'ReadImage':
      return { label: '查看图片', text: clip(pick('file_path', 'path'), 500) };
    case 'Write':
      return { label: '写入文件', text: clip(pick('file_path', 'path'), 500) };
    case 'Edit':
      return { label: '修改文件', text: clip(pick('file_path', 'path'), 500) };
    case 'Glob':
      return { label: '查找文件', text: clip(pick('pattern'), 500) };
    case 'Grep':
      return { label: '搜索内容', text: clip(pick('pattern'), 500) };
    case 'WebFetch':
      return { label: '访问网页', text: clip(pick('url'), 500) };
    case 'WebSearch':
      return { label: '搜索网络', text: clip(pick('query'), 500) };
    case 'TodoWrite':
      return { label: '整理待办', text: Array.isArray(obj.todos) ? `${obj.todos.length} 项` : '更新清单' };
    case 'Skill':
      return { label: '调用技能', text: clip(pick('skill', 'name'), 300) };
    case 'Task':
      return { label: '发起子任务', text: clip(pick('description'), 500) };
    default:
      let text = '';
      try {
        text = JSON.stringify(obj);
      } catch {
        text = String(obj);
      }
      return { label: original || '使用工具', text: clip(text, 700) };
  }
}

const CLAUDE_TOOL_GROUPS: Record<string, string[]> = {
  read: ['Read', 'Glob', 'Grep'],
  write: ['Edit', 'Write', 'NotebookEdit'],
  shell: ['Bash'],
  web: ['WebFetch', 'WebSearch'],
  delegate: ['Task', 'Skill'],
};

export function claudeToolsForAllowedTools(allowedTools: string[]): string[] {
  const tools: string[] = [];
  for (const group of allowedTools) {
    for (const tool of CLAUDE_TOOL_GROUPS[group] || []) {
      if (!tools.includes(tool)) tools.push(tool);
    }
  }
  return tools;
}

function startClaude(ctx: AgentRunContext, resume: boolean): AgentRunHandle {
  // The worker runs unattended, so it must be able to run tests and build commands, not only edit files.
  // The task worktree is an isolation boundary for files and history, not an OS sandbox.
  const permissionMode = process.env.OAH_CLAUDE_PERMISSION_MODE || 'bypassPermissions';
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', permissionMode];
  args.push('--tools', claudeToolsForAllowedTools(ctx.role.allowedTools).join(','));
  if (resume && ctx.resumeSessionId) args.push('--resume', ctx.resumeSessionId);
  if (ctx.agent.model) args.push('--model', ctx.agent.model);

  let resultPayload: any = null;
  let lastText = '';
  let initSession: string | null = null;
  const seenToolIds = new Set<string>();

  const proc = new ManagedProcess(
    claudeCommand(),
    args,
    { cwd: ctx.cwd, env: { ...ctx.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } },
    (line) => {
    if (!line.trim()) return;
    let obj: any;
    try {
      obj = JSON.parse(line);
    } catch {
      ctx.onEvent('system', '运行输出', clip(line, 1600));
      return;
    }
    if (obj.type === 'system' && obj.subtype === 'init') {
      if (obj.session_id) {
        initSession = obj.session_id;
        ctx.onSession(obj.session_id);
      }
      ctx.onEvent('system', '会话已开启', `${obj.model ? `模型 ${obj.model} · ` : ''}工作区已确认，开始阅读与动手。`);
    } else if (obj.type === 'assistant') {
      const content = obj.message?.content;
      if (!Array.isArray(content)) return;
      for (const block of content) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          lastText = block.text.trim();
          ctx.onEvent('assistant', '', block.text.trim());
        } else if (block.type === 'tool_use') {
          if (block.id && seenToolIds.has(block.id)) continue;
          if (block.id) seenToolIds.add(block.id);
          const prettified = toolPresentation(block.name, block.input);
          ctx.onEvent('tool', prettified.label, prettified.text || '（无参数）', { tool: block.name });
        }
      }
    } else if (obj.type === 'result') {
      resultPayload = obj;
      if (obj.session_id) {
        initSession = obj.session_id;
        ctx.onSession(obj.session_id);
      }
    }
    },
  );
  proc.writeStdin(ctx.prompt);
  return {
    cancel: () => proc.cancel(),
    promise: (async () => {
      const result = await proc.closed;
      if (result.cancelled) return { status: 'cancelled', exitCode: result.exitCode, summary: lastText, error: '' };
      if (result.spawnError) return makeFailure(`无法启动 Claude Code：${result.spawnError.message}`);
      const payload = resultPayload;
      const readUsage = (): Pick<
        AgentRunOutcome,
        'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'reasoningTokens' | 'totalTokens'
      > => {
        const usage = payload?.usage;
        if (!usage || typeof usage !== 'object') return {};
        const input = numeric(usage.input_tokens);
        const output = numeric(usage.output_tokens);
        const cacheRead = numeric(usage.cache_read_input_tokens);
        const cacheWrite = numeric(usage.cache_creation_input_tokens);
        if (input === null && output === null && cacheRead === null && cacheWrite === null) return {};
        return {
          inputTokens: input ?? 0,
          outputTokens: output ?? 0,
          cacheReadTokens: cacheRead ?? 0,
          cacheWriteTokens: cacheWrite ?? 0,
          reasoningTokens: 0,
          totalTokens: (input ?? 0) + (output ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0),
        };
      };
      const isError = Boolean(payload && (payload.is_error === true || String(payload.subtype || '').startsWith('error')));
      if (isError || (result.exitCode !== 0 && !payload)) {
        const err = String(payload?.result || result.stderr || `Claude Code 退出码 ${result.exitCode}`).trim();
        ctx.onEvent('error', '工作没有完成', clip(err, 2200));
        return { ...makeFailure(err, result.exitCode), ...readUsage() };
      }
      const summary = String(payload?.result ?? lastText ?? '').trim();
      if (result.stderr && result.exitCode !== 0) {
        ctx.onEvent('error', '进程提示', clip(result.stderr, 1800));
      }
      return {
        status: 'succeeded',
        exitCode: result.exitCode,
        summary: summary || '这一轮没有返回文字说明，请查看记录与工作区。',
        sessionId: payload?.session_id || initSession,
        costUsd: numeric(payload?.total_cost_usd),
        durationMs: numeric(payload?.duration_ms),
        numTurns: numeric(payload?.num_turns),
        ...readUsage(),
      };
    })(),
  };
}

/* --------------------------------- Codex CLI -------------------------------- */

function startCodex(ctx: AgentRunContext, resume: boolean): AgentRunHandle {
  const baseArgs = ['exec'];
  if (resume && ctx.resumeSessionId) {
    baseArgs.push('resume', ctx.resumeSessionId, '--json', '--full-auto', '--skip-git-repo-check', '--color', 'never');
  } else {
    baseArgs.push('--json', '--full-auto', '--skip-git-repo-check', '--color', 'never');
  }
  if (ctx.agent.model) baseArgs.push('-m', ctx.agent.model);
  baseArgs.push('-');

  let lastText = '';
  let errorText = '';
  let sessionId: string | null = null;
  let turnUsage: any = null;
  const proc = new ManagedProcess('codex', baseArgs, { cwd: ctx.cwd, env: ctx.env }, (line) => {
    if (!line.trim()) return;
    let obj: any;
    try {
      obj = JSON.parse(line);
    } catch {
      ctx.onEvent('system', '运行输出', clip(line, 1400));
      return;
    }
    if (obj.type === 'thread.started') {
      sessionId = obj.thread_id || obj.threadId || null;
      if (sessionId) ctx.onSession(sessionId);
      ctx.onEvent('system', '会话已开启', 'Codex 正在独立工作区里完成任务。');
    } else if (obj.type === 'item.completed' && obj.item) {
      const item = obj.item;
      if (item.type === 'agent_message') {
        const text = String(item.text || '').trim();
        if (text) {
          lastText = text;
          ctx.onEvent('assistant', '', text);
        }
      } else if (item.type === 'command_execution') {
        const exitNote = item.exit_code === undefined ? '' : `\n→ 退出码 ${item.exit_code}`;
        ctx.onEvent('tool', '运行命令', clip(`${item.command || ''}${exitNote}`, 1800));
      } else if (item.type === 'file_change') {
        const list = Array.isArray(item.changes)
          ? item.changes.map((c: any) => `${c.kind === 'delete' ? '删除' : c.kind === 'add' ? '新增' : '修改'} ${c.path}`).join('\n')
          : '文件发生了改动';
        ctx.onEvent('tool', '修改文件', clip(list, 1200));
      } else if (item.type === 'mcp_tool_call') {
        ctx.onEvent('tool', '调用工具', clip(`${item.server || ''}${item.tool ? ` / ${item.tool}` : ''}`, 700));
      } else if (item.type === 'web_search') {
        ctx.onEvent('tool', '搜索网络', clip(String(item.query || ''), 500));
      } else if (item.type === 'error') {
        errorText = String(item.message || item.text || 'Codex 报告了一个错误');
        ctx.onEvent('error', '执行遇到问题', clip(errorText, 1600));
      }
    } else if (obj.type === 'turn.completed') {
      turnUsage = obj.usage || obj;
    } else if (obj.type === 'turn.failed' || obj.type === 'error') {
      errorText = String(obj.error?.message || obj.message || JSON.stringify(obj));
    }
  });
  proc.writeStdin(ctx.prompt);
  return {
    cancel: () => proc.cancel(),
    promise: (async () => {
      const result = await proc.closed;
      if (result.cancelled) return { status: 'cancelled', exitCode: result.exitCode, summary: lastText, error: '' };
      if (result.spawnError) return makeFailure(`无法启动 Codex CLI：${result.spawnError.message}`);
      if (result.exitCode !== 0 || errorText) {
        const err = errorText || result.stderr || `Codex CLI 退出码 ${result.exitCode}`;
        ctx.onEvent('error', '工作没有完成', clip(err, 2200));
        return makeFailure(err, result.exitCode);
      }
      return {
        status: 'succeeded',
        exitCode: result.exitCode,
        summary: lastText || 'Codex 已结束这一轮工作。',
        sessionId,
        costUsd: null,
        durationMs: numeric(turnUsage?.duration_ms),
        numTurns: numeric(turnUsage?.num_turns),
      };
    })(),
  };
}

/* ------------------------------- DeepSeek Harness ---------------------------- */

const DSH_DEFAULT_MODEL = 'deepseek-flash';

export function normalizeDshModel(input: string | null | undefined): string {
  const raw = (input || DSH_DEFAULT_MODEL).trim();
  const byLabel: Record<string, string> = {
    'deepseek-v4.1-flash': 'deepseek-flash',
    'deepseek-v4-pro': 'deepseek-v4-pro',
    'deepseek flash': 'deepseek-flash',
  };
  return byLabel[raw.toLowerCase()] || raw || DSH_DEFAULT_MODEL;
}

function dshModelLabel(model: string): string {
  if (model === 'deepseek-flash') return 'DeepSeek-V4.1-Flash';
  if (model === 'deepseek-v4-pro') return 'DeepSeek-V4-Pro';
  return model;
}

function dshReasonError(reason: any): string {
  if (!reason) return '';
  const error = reason.error;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') return String(error.message || error.code || JSON.stringify(error));
  return reason.kind && reason.kind !== 'completed' ? `DSH 结束状态：${reason.kind}` : '';
}

function startDsh(ctx: AgentRunContext, resume: boolean): AgentRunHandle {
  const profile = process.env.OAH_DSH_PROFILE || 'headless';
  const provider = process.env.OAH_DSH_PROVIDER || 'deepseek-official';
  const model = normalizeDshModel(ctx.agent.model);
  const permissionMode = process.env.OAH_DSH_PERMISSION_MODE || ctx.role.sandboxMode || 'danger-full-access';
  const approvalPolicy = process.env.OAH_DSH_APPROVAL_POLICY || 'never';
  const runsDir = path.join(dataDir(), 'runs');
  fs.mkdirSync(runsDir, { recursive: true });

  // Keep the full prompt for debugging and audit. The prompt itself goes to DSH over stdin.
  fs.writeFileSync(path.join(runsDir, `${ctx.run.id}.prompt.md`), ctx.prompt, 'utf8');
  // Per-run overlay: choose the model without editing the user's global DSH profile. Re-enable
  // the saved DSH account for headless so the desktop login can be used without copying secrets.
  const overlayFile = path.join(runsDir, `${ctx.run.id}.dsh-overlay.yml`);
  const allowed = new Set(ctx.role.allowedTools);
  const overlayLines = [
    '- id: agent-default-model',
    '  config:',
    `    provider: ${JSON.stringify(provider)}`,
    `    model: ${JSON.stringify(model)}`,
    '- id: credentials',
    '  disabled: false',
    '- id: authorization',
    '  disabled: false',
    '- id: deepseek-account',
    '  disabled: false',
  ];
  const disable = (id: string) => overlayLines.push('- id: ' + id, '  disabled: true');
  const canRead = allowed.has('read');
  const canWrite = allowed.has('write');
  if (canRead || canWrite) {
    overlayLines.push(
      '- id: tool-fs',
      '  config:',
      `    read: ${canRead}`,
      `    readImage: ${canRead}`,
      `    write: ${canWrite}`,
      `    edit: ${canWrite}`,
      `    applyPatch: ${canWrite}`,
    );
    if (!canRead) disable('tool-fs-search');
  } else {
    disable('tool-fs');
    disable('tool-fs-search');
  }
  if (!allowed.has('shell')) {
    disable('tool-pwsh');
    disable('tool-bash');
    disable('tool-jobs');
  }
  if (!allowed.has('web')) disable('tool-web');
  if (!allowed.has('delegate')) {
    disable('tool-subagent');
    disable('tool-subagent-fork');
    disable('tool-subagent-control');
    disable('tool-agent-team');
    disable('tool-workflow');
    disable('tool-skill');
  }
  const overlayText = [...overlayLines, ''].join('\n');
  fs.writeFileSync(overlayFile, overlayText, 'utf8');

  const args = [
    '--profile',
    profile,
    '--patch',
    overlayFile,
    '--json',
    '--permission-mode',
    permissionMode,
    '--approval-policy',
    approvalPolicy,
  ];
  if (resume && ctx.resumeSessionId) args.push('--session-id', ctx.resumeSessionId);

  let sessionId: string | null = null;
  let finalPayload: any = null;
  let lastText = '';
  let errorText = '';
  let stepCount = 0;
  const usageTotals = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    samples: 0,
  };
  const tokenOutcome = (): Pick<
    AgentRunOutcome,
    'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'reasoningTokens' | 'totalTokens'
  > => {
    if (usageTotals.samples === 0) return {};
    return {
      inputTokens: usageTotals.inputTokens,
      outputTokens: usageTotals.outputTokens,
      cacheReadTokens: usageTotals.cacheReadTokens,
      cacheWriteTokens: usageTotals.cacheWriteTokens,
      reasoningTokens: usageTotals.reasoningTokens,
      totalTokens: usageTotals.totalTokens,
    };
  };
  const callLabels = new Map<string, string>();

  const proc = new ManagedProcess(dshCommand(), args, { cwd: ctx.cwd, env: ctx.env }, (line) => {
    if (!line.trim()) return;
    let obj: any;
    try {
      obj = JSON.parse(line);
    } catch {
      ctx.onEvent('system', '运行输出', clip(line, 1400));
      return;
    }
    if (obj.type === 'session') {
      if (typeof obj.sessionId === 'string' && obj.sessionId) {
        sessionId = obj.sessionId;
        ctx.onSession(obj.sessionId);
      }
      ctx.onEvent('system', '会话已开启', `DeepSeek Harness · ${dshModelLabel(model)}（${model}）· 工作区已确认。`);
    } else if (obj.type === 'text') {
      const text = typeof obj.text === 'string' ? obj.text.trim() : '';
      if (text) {
        lastText = text;
        ctx.onEvent('assistant', '', clip(text, 10_000));
      }
    } else if (obj.type === 'tool_call') {
      const presented = toolPresentation(String(obj.tool || 'tool'), obj.input);
      if (obj.callId) callLabels.set(String(obj.callId), presented.label);
      ctx.onEvent('tool', presented.label, presented.text || '（无参数）', { tool: obj.tool, callId: obj.callId });
    } else if (obj.type === 'tool_result') {
      if (obj.status === 'error') {
        const label = callLabels.get(String(obj.callId)) || '工具';
        const detail =
          (typeof obj.result === 'string' && obj.result.trim()) ||
          (obj.error && (obj.error.message || obj.error.code)) ||
          '工具调用没有成功';
        ctx.onEvent('error', `${label}没有成功`, clip(String(detail), 1600));
      }
    } else if (obj.type === 'status') {
      if (typeof obj.step === 'number') stepCount = Math.max(stepCount, obj.step);
      if (obj.phase === 'step_end' && obj.usage && typeof obj.usage === 'object') {
        const usage = obj.usage;
        const input = numeric(usage.inputTokens) ?? 0;
        const output = numeric(usage.outputTokens) ?? 0;
        const cacheRead = numeric(usage.cacheReadTokens) ?? 0;
        const cacheWrite = numeric(usage.cacheWriteTokens) ?? 0;
        usageTotals.inputTokens += input;
        usageTotals.outputTokens += output;
        usageTotals.cacheReadTokens += cacheRead;
        usageTotals.cacheWriteTokens += cacheWrite;
        usageTotals.reasoningTokens += numeric(usage.reasoningTokens) ?? 0;
        usageTotals.totalTokens += numeric(usage.totalTokens) ?? input + output + cacheRead + cacheWrite;
        usageTotals.samples += 1;
      }
    } else if (obj.type === 'final') {
      finalPayload = obj;
      if (typeof obj.sessionId === 'string' && obj.sessionId) {
        sessionId = obj.sessionId;
        ctx.onSession(obj.sessionId);
      }
      if (typeof obj.text === 'string' && obj.text.trim()) lastText = obj.text.trim();
    } else if (obj.type === 'error') {
      errorText = String(obj.message || 'DSH 报告了一个错误。');
    }
    // "thinking" events are deliberately not shown or persisted. The UI only shows actions and replies.
  });
  proc.writeStdin(ctx.prompt);
  return {
    cancel: () => proc.cancel(),
    promise: (async () => {
      const result = await proc.closed;
      if (result.cancelled) return { status: 'cancelled', exitCode: result.exitCode, summary: lastText, error: '', ...tokenOutcome() };
      if (result.spawnError) return makeFailure(`无法启动 DSH：${result.spawnError.message}`);
      const reasonKind = finalPayload?.reason?.kind;
      const reasonError = dshReasonError(finalPayload?.reason);
      if (result.exitCode === 0 && finalPayload && reasonKind === 'completed') {
        return {
          status: 'succeeded',
          exitCode: result.exitCode,
          summary: (typeof finalPayload.text === 'string' && finalPayload.text.trim()) || lastText || 'DSH 已结束这一轮工作。',
          sessionId: finalPayload.sessionId || sessionId,
          costUsd: null,
          numTurns: stepCount || null,
          ...tokenOutcome(),
        };
      }
      const diagnostics = result.stderr
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith('dsh: reasoning:'));
      const err = errorText || reasonError || diagnostics.slice(-4).join(' ') || `DSH 退出码 ${result.exitCode}`;
      ctx.onEvent('error', '工作没有完成', clip(err, 2200));
      return { ...makeFailure(err, result.exitCode), ...tokenOutcome() };
    })(),
  };
}

/* --------------------------------- Demo mode -------------------------------- */

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startDemo(ctx: AgentRunContext): AgentRunHandle {
  let cancelled = false;
  const delay = Math.max(0, demoDelayMs());
  const wait = async () => {
    if (delay === 0) return;
    await sleep(delay);
  };
  const promise = (async (): Promise<AgentRunOutcome> => {
    try {
      ctx.onEvent('system', '彩排开始', '这是彩排模式：不调用模型，只真实走一遍工作区、记录、差异与验收流程。');
      await wait();
      if (cancelled) return { status: 'cancelled', exitCode: null, summary: '', error: '' };
      ctx.onEvent('tool', '阅读任务', `${ctx.task.code} · ${ctx.task.title}`);
      await wait();
      if (cancelled) return { status: 'cancelled', exitCode: null, summary: '', error: '' };

      const relPath = `docs/crew-notes/${ctx.task.code}.md`;
      const abs = path.join(ctx.cwd, relPath);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const content = [
        `# ${ctx.task.code} · ${ctx.task.title}`,
        '',
        `- 同事：${ctx.agent.name}（${ctx.role.title}）`,
        `- 工作区分支：${ctx.task.branch || '（未命名分支）'}`,
        `- 生成方式：彩排模式（不调用模型）`,
        '',
        '## 这一轮做了什么',
        '',
        '这是一份由彩排模式写下的示例交付记录。它证明任务确实拥有独立工作区，改动可以被记录、查看差异、退回修改与验收合并。',
        '',
        '## 可以继续尝试',
        '',
        '1. 在任务详情里退回修改，观察新一轮工作是否留下记录。',
        '2. 验收通过并合并，然后到示例仓库查看这份记录已经进入主分支。',
        '3. 换一位真实同事，用 DSH（DeepSeek-V4.1-Flash）接过一项真正的任务。',
        '',
      ].join('\n');
      fs.writeFileSync(abs, content, 'utf8');
      ctx.onEvent('tool', '写下交付记录', relPath);
      await wait();
      if (cancelled) return { status: 'cancelled', exitCode: null, summary: '', error: '' };

      const summary = [
        `彩排交付完成。我在当前任务的独立工作区写下了 \`${relPath}\`，里面记录了这轮工作与下一步可以尝试的流程。`,
        '',
        '没有调用模型，也没有改动业务代码。请护林人查看差异后决定验收或退回。',
      ].join('\n');
      ctx.onEvent('assistant', '', summary);
      return { status: 'succeeded', exitCode: 0, summary, sessionId: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.onEvent('error', '彩排没有完成', clip(message, 1800));
      return makeFailure(message);
    }
  })();
  return { promise, cancel: () => { cancelled = true; } };
}

/* --------------------------------- dispatch --------------------------------- */

export function startAgentRun(ctx: AgentRunContext): AgentRunHandle {
  const starter = adapterStarts.get(ctx.agent.runtime);
  if (starter) return starter(ctx);
  return {
    cancel: () => {},
    promise: Promise.resolve(makeFailure(`不认识的 Agent 运行方式：${String(ctx.agent.runtime)}`)),
  };
}

adapterStarts.set('claude', (ctx) => startClaude(ctx, Boolean(ctx.resumeSessionId)));
adapterStarts.set('codex', (ctx) => startCodex(ctx, Boolean(ctx.resumeSessionId)));
adapterStarts.set('dsh', (ctx) => startDsh(ctx, Boolean(ctx.resumeSessionId)));
adapterStarts.set('demo', (ctx) => startDemo(ctx));

registerAgentAdapter({
  descriptor: {
    id: 'cli-stdio',
    label: 'CLI · 标准输入输出',
    description: '把完整提示词写入外部程序的标准输入，把标准输出作为交付说明；程序在当前任务工作区启动，实际能力取决于你绑定的程序和岗位权限。',
    supportsModel: false,
    supportsResume: false,
    profileOnly: true,
    capabilities: ['文本交付', '外部进程', '超时/取消'],
    permissionNote: 'CLI 会以当前用户身份运行，不提供文件沙箱；请只绑定你信任的程序，并在 Agent 配置中填写绝对路径。',
  },
  probe: (descriptor) => ({
    ...descriptor,
    installed: true,
    available: true,
    statusLabel: '通过 Agent 配置使用',
    detail: '在 Agent 配置中填写可执行程序后，测试连接或直接开工。',
  }),
  start: (ctx) => startCliStdio(ctx),
});

registerAgentAdapter({
  descriptor: {
    id: 'http-chat',
    label: 'HTTP Chat',
    description: '向 OpenAI 兼容的 chat/completions 接口发送一轮提示词，读取 choices[0].message.content 或 text 响应；不需要本地 Agent CLI。',
    supportsModel: true,
    supportsResume: false,
    profileOnly: true,
    capabilities: ['文本交付', 'HTTP', '超时/取消'],
    permissionNote: 'HTTP 适配器只发送提示词和模型名用于对话；凭据从配置指定的本机环境变量读取，不会写入配置。',
  },
  probe: (descriptor) => ({
    ...descriptor,
    installed: true,
    available: true,
    statusLabel: '通过 Agent 配置使用',
    detail: '在 Agent 配置中填写接口地址和可选的 API Key 环境变量名。',
  }),
  start: (ctx) => startHttpChat(ctx),
});

registerAgentAdapter({
  descriptor: {
    id: 'acp-stdio',
    label: 'ACP · stdio',
    description: '通过 Agent Client Protocol v1 与外部 ACP Agent 通信：JSON-RPC over stdio，支持流式文本、文件读写和权限请求。未声明终端能力，Agent 自己启动的进程仍由该程序负责。',
    supportsModel: false,
    supportsResume: false,
    profileOnly: true,
    experimental: true,
    capabilities: ['ACP v1', '文本交付', '文件读写（按岗位）', '权限请求', '取消'],
    permissionNote: 'ACP 客户端按岗位工具白名单处理文件读写和权限请求，不声明终端能力；Agent 进程仍以当前用户身份运行，不是操作系统沙箱。',
  },
  probe: (descriptor) => ({
    ...descriptor,
    installed: true,
    available: true,
    statusLabel: '通过 Agent 配置使用',
    detail: '在 Agent 配置中填写 ACP Agent 启动命令；测试连接会执行 ACP 握手。',
  }),
  start: (ctx) => startAcpStdio(ctx),
});
