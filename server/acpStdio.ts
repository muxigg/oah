import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn as crossSpawn } from 'cross-spawn';
import type { ToolGroup } from '../shared/policy';
import { APP_VERSION } from './config';
import type { AgentRunContext, AgentRunHandle, AgentRunOutcome } from './runtimes';

interface AcpProcessOptions {
  cwd: string;
  env: Record<string, string | undefined>;
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
}

interface AgentMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: any;
  result?: any;
  error?: { code?: number; message?: string; data?: unknown };
}

/**
 * Minimal Agent Client Protocol v1 client over newline-delimited JSON-RPC.
 * The agent process is started per run; Woodland advertises filesystem methods
 * only (no terminal capability) and applies the role's tool policy itself.
 */
class AcpProcess {
  private readonly child: ReturnType<typeof crossSpawn>;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly reader: readline.Interface;
  private nextId = 1;
  private closed = false;
  private stderrText = '';
  private protocolNoise = '';

  onNotification?: (method: string, params: any) => void;
  onRequest?: (id: string | number, method: string, params: any) => void;

  constructor(command: string, args: string[], options: AcpProcessOptions) {
    this.child = crossSpawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.reader = readline.createInterface({ input: this.child.stdout! });
    this.reader.on('line', (line) => this.handleLine(line));
    this.child.stderr?.on('data', (chunk) => {
      this.stderrText = (this.stderrText + String(chunk)).slice(-4000);
    });
    this.child.stdin?.on('error', () => { /* the peer may close early */ });
    this.child.on('error', (error) => this.failPending(new Error(`无法启动 ACP Agent：${error.message}`)));
    this.child.on('close', (code) => {
      this.closed = true;
      this.failPending(new Error(`ACP Agent 提前退出（退出码 ${code ?? '未知'}）${this.diagnostics ? `：${this.diagnostics}` : ''}`));
    });
  }

  get diagnostics(): string {
    return [this.stderrText.trim(), this.protocolNoise.trim()].filter(Boolean).join('\n').slice(-1800);
  }

  private failPending(error: Error): void {
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const request of waiting) request.reject(error);
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message: AgentMessage;
    try {
      message = JSON.parse(trimmed);
    } catch {
      this.protocolNoise = (this.protocolNoise + `\n${trimmed}`).slice(-2000);
      return;
    }
    if (message && typeof message === 'object' && message.id != null && typeof message.method === 'string') {
      try {
        this.onRequest?.(message.id, message.method, message.params ?? {});
      } catch (error) {
        this.respondError(message.id, -32603, error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (message && typeof message === 'object' && typeof message.method === 'string') {
      this.onNotification?.(message.method, message.params ?? {});
      return;
    }
    if (message && typeof message === 'object' && message.id != null) {
      const waiting = this.pending.get(String(message.id));
      if (!waiting) return;
      this.pending.delete(String(message.id));
      if (message.error) {
        const detail = typeof message.error.data === 'string' ? message.error.data : message.error.data ? JSON.stringify(message.error.data).slice(0, 500) : '';
        waiting.reject(new Error(`ACP 错误 ${message.error.code ?? ''}：${message.error.message || '未知错误'}${detail ? ` · ${detail}` : ''}`));
      } else {
        waiting.resolve(message.result ?? {});
      }
    }
  }

  request(method: string, params: unknown): Promise<any> {
    if (this.closed) return Promise.reject(new Error('ACP Agent 已经退出。'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(String(id), { resolve, reject });
      try {
        this.child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      } catch (error) {
        this.pending.delete(String(id));
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  notify(method: string, params: unknown): void {
    if (this.closed) return;
    try {
      this.child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    } catch {
      /* the process may have exited while cancelling */
    }
  }

  respond(id: string | number, result: unknown): void {
    if (this.closed) return;
    try {
      this.child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
    } catch {
      /* ignore a closed protocol stream */
    }
  }

  respondError(id: string | number, code: number, message: string): void {
    if (this.closed) return;
    try {
      this.child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
    } catch {
      /* ignore a closed protocol stream */
    }
  }

  close(): void {
    this.closed = true;
    try {
      this.reader.close();
    } catch {
      /* ignore */
    }
    try {
      this.child.stdin?.end();
    } catch {
      /* ignore */
    }
    try {
      this.child.kill();
    } catch {
      /* already gone */
    }
    this.failPending(new Error('ACP 会话已经结束。'));
  }
}

function initializeParams() {
  return {
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: true, writeTextFile: true },
    },
    clientInfo: { name: 'woodland', title: '林地', version: APP_VERSION },
  };
}

function contentText(content: any): string {
  if (!content) return '';
  if (Array.isArray(content)) return content.map(contentText).join('');
  if (typeof content === 'string') return content;
  if (content.type === 'text' && typeof content.text === 'string') return content.text;
  return '';
}

function toolResultText(update: any): string {
  if (!Array.isArray(update?.content)) return '';
  return update.content.map((item: any) => {
    if (item?.type === 'content') return contentText(item.content);
    if (item?.type === 'diff') return `修改 ${String(item.path || '')}`;
    if (item?.type === 'terminal') return `终端 ${String(item.terminalId || '')}`;
    return '';
  }).filter(Boolean).join('\n');
}

function pathText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function resolveInsideWorkspace(root: string, requested: string): string {
  if (!path.isAbsolute(requested)) throw new Error('路径必须是绝对路径。');
  const rootReal = fs.realpathSync.native(root);
  const absolute = path.resolve(requested);
  let probe = absolute;
  const suffix: string[] = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    suffix.unshift(path.basename(probe));
    probe = parent;
  }
  const base = fs.realpathSync.native(probe);
  const resolved = path.join(base, ...suffix);
  const relative = path.relative(rootReal, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('路径超出当前工作区。');
  return resolved;
}

function toolGroup(kind: string): ToolGroup | null {
  if (kind === 'read' || kind === 'think' || kind === 'search') return 'read';
  if (kind === 'edit' || kind === 'delete' || kind === 'move') return 'write';
  if (kind === 'execute') return 'shell';
  if (kind === 'fetch') return 'web';
  return null;
}

function failed(error: string, summary = ''): AgentRunOutcome {
  return { status: 'failed', exitCode: null, summary, error };
}

export function startAcpStdio(ctx: AgentRunContext): AgentRunHandle {
  const settings = ctx.profileSettings;
  if (!settings?.command) {
    return { cancel: () => {}, promise: Promise.resolve(failed('ACP 配置缺少可执行程序路径。')) };
  }
  let finished = false;
  let cancelled = false;
  let sessionId: string | null = null;
  let assistantText = '';
  const toolKinds = new Map<string, string>();
  let resolveOutcome!: (outcome: AgentRunOutcome) => void;
  const promise = new Promise<AgentRunOutcome>((resolve) => { resolveOutcome = resolve; });
  const env = { ...process.env, ...(ctx.profileCredentials?.env || {}), ...ctx.env };
  let protocol: AcpProcess;
  try {
    protocol = new AcpProcess(settings.command, settings.args || [], { cwd: ctx.cwd, env });
  } catch (error) {
    return { cancel: () => {}, promise: Promise.resolve(failed(error instanceof Error ? error.message : String(error))) };
  }

  const finish = (outcome: AgentRunOutcome) => {
    if (finished) return;
    finished = true;
    protocol.close();
    resolveOutcome(outcome);
  };

  protocol.onNotification = (method, params) => {
    if (method !== 'session/update') return;
    const update = params?.update;
    if (!update) return;
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = contentText(update.content);
        if (!text) return;
        assistantText += text;
        ctx.onEvent('assistant', '', text);
        break;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const toolCallId = String(update.toolCallId || '');
        if (update.kind && toolCallId) toolKinds.set(toolCallId, String(update.kind));
        const title = String(update.title || (update.kind === 'tool_call_update' ? 'ACP 工具' : 'ACP 工具'));
        const text = toolResultText(update) || (update.status ? `状态：${String(update.status)}` : '');
        ctx.onEvent('tool', title, text);
        break;
      }
      case 'plan': {
        const entries = Array.isArray(update.entries) ? update.entries : [];
        const text = entries.map((entry: any) => `${entry.status === 'completed' ? '✓' : '·'} ${String(entry.content || '')}`).join('\n');
        if (text) ctx.onEvent('info', 'ACP 计划', text);
        break;
      }
      default:
        break;
    }
  };

  protocol.onRequest = (id, method, params) => {
    if (method === 'fs/read_text_file') {
      if (!ctx.role.allowedTools.includes('read')) {
        protocol.respondError(id, -32000, '当前岗位没有读取文件的权限。');
        return;
      }
      try {
        if (!sessionId || params.sessionId !== sessionId) throw new Error('ACP 会话不匹配。');
        const target = resolveInsideWorkspace(ctx.cwd, pathText(params.path));
        if (fs.statSync(target).size > 2 * 1024 * 1024) throw new Error('文件超过 ACP 阅读上限。');
        let content = fs.readFileSync(target, 'utf8');
        if (Number.isInteger(params.line) && params.line > 0) {
          const limit = Number.isInteger(params.limit) && params.limit > 0 ? params.limit : undefined;
          content = content.split(/\r?\n/).slice(params.line - 1, limit ? params.line - 1 + limit : undefined).join('\n');
        }
        protocol.respond(id, { content });
      } catch (error) {
        protocol.respondError(id, -32000, error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (method === 'fs/write_text_file') {
      if (!ctx.role.allowedTools.includes('write')) {
        protocol.respondError(id, -32000, '当前岗位没有写入文件的权限。');
        return;
      }
      try {
        if (!sessionId || params.sessionId !== sessionId) throw new Error('ACP 会话不匹配。');
        const target = resolveInsideWorkspace(ctx.cwd, pathText(params.path));
        const relative = path.relative(fs.realpathSync.native(ctx.cwd), target);
        if (relative.split(path.sep).includes('.git')) throw new Error('ACP 客户端禁止写入 .git 内部文件。');
        const content = typeof params.content === 'string' ? params.content : '';
        if (Buffer.byteLength(content, 'utf8') > 4 * 1024 * 1024) throw new Error('写入内容超过 ACP 上限。');
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf8');
        protocol.respond(id, {});
      } catch (error) {
        protocol.respondError(id, -32000, error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (method === 'session/request_permission') {
      if (cancelled) {
        protocol.respond(id, { outcome: { outcome: 'cancelled' } });
        return;
      }
      const toolCall = params?.toolCall || {};
      const kind = String(toolCall.kind || toolKinds.get(String(toolCall.toolCallId)) || 'other');
      const required = toolGroup(kind);
      const allowed = Boolean(required && ctx.role.allowedTools.includes(required));
      const options = Array.isArray(params?.options) ? params.options : [];
      const selected = options.find((option: any) =>
        allowed
          ? option?.kind === 'allow_once' || option?.kind === 'allow_always'
          : option?.kind === 'reject_once' || option?.kind === 'reject_always')
        || options.find((option: any) => allowed
          ? option?.kind === 'allow_always'
          : option?.kind === 'reject_always');
      ctx.onEvent('info', 'ACP 权限', `${allowed ? '允许' : '拒绝'} ${String(toolCall.title || kind)}`);
      if (selected?.optionId) protocol.respond(id, { outcome: { outcome: 'selected', optionId: String(selected.optionId) } });
      else protocol.respond(id, { outcome: { outcome: 'cancelled' } });
      return;
    }
    protocol.respondError(id, -32601, `林地 ACP 客户端未声明或未实现方法：${method}`);
  };

  void (async () => {
    try {
      const initialized = await protocol.request('initialize', initializeParams());
      if (Number(initialized?.protocolVersion) !== 1) {
        finish(failed(`ACP Agent 不支持协议版本 1（返回 ${String(initialized?.protocolVersion)}）。`));
        return;
      }
      const session = await protocol.request('session/new', { cwd: ctx.cwd, mcpServers: [] });
      if (typeof session?.sessionId !== 'string' || !session.sessionId) {
        finish(failed('ACP Agent 没有返回会话 ID。'));
        return;
      }
      const establishedSessionId = session.sessionId;
      sessionId = establishedSessionId;
      ctx.onSession(establishedSessionId);
      const promptResult = await protocol.request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text: ctx.prompt }],
      });
      const summary = assistantText.trim();
      const stopReason = String(promptResult?.stopReason || '');
      if (stopReason === 'cancelled' || cancelled) {
        finish({ status: 'cancelled', exitCode: null, summary, error: '这一轮已被叫停。' });
      } else if (stopReason !== 'end_turn') {
        finish(failed(`ACP Agent 以 ${stopReason || '未知'} 停止：${summary || '没有返回交付说明。'}`, summary));
      } else if (!summary) {
        finish(failed('ACP Agent 正常结束，但没有返回可读的文本响应。'));
      } else {
        finish({ status: 'succeeded', exitCode: 0, summary, sessionId });
      }
    } catch (error) {
      if (cancelled) finish({ status: 'cancelled', exitCode: null, summary: assistantText.trim(), error: '这一轮已被叫停。' });
      else finish(failed(error instanceof Error ? error.message : String(error), assistantText.trim()));
    }
  })();

  return {
    promise,
    cancel: () => {
      if (finished) return;
      cancelled = true;
      if (sessionId) protocol.notify('session/cancel', { sessionId });
      finish({ status: 'cancelled', exitCode: null, summary: assistantText.trim(), error: '这一轮已被叫停。' });
    },
  };
}

export async function probeAcpStdio(command: string, args: string[], extraEnv: Record<string, string> = {}): Promise<{ ok: boolean; statusLabel: string; detail: string }> {
  let protocol: AcpProcess | null = null;
  let timer: NodeJS.Timeout | undefined;
  try {
    protocol = new AcpProcess(command, args, {
      cwd: process.cwd(),
      env: { ...process.env, ...extraEnv },
    });
    protocol.onRequest = (id, method) => protocol?.respondError(id, -32601, `ACP 探针未实现方法：${method}`);
    const initialized = await Promise.race([
      protocol.request('initialize', initializeParams()),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('ACP 握手超时（10 秒）。')), 10_000);
      }),
    ]);
    if (Number((initialized as any)?.protocolVersion) !== 1) {
      throw new Error(`不支持 ACP 协议版本 1（返回 ${String((initialized as any)?.protocolVersion)}）。`);
    }
    const info = (initialized as any)?.agentInfo;
    const name = [info?.title || info?.name, info?.version].filter(Boolean).join(' ');
    const authMethods = Array.isArray((initialized as any)?.authMethods) ? (initialized as any).authMethods.length : 0;
    return {
      ok: true,
      statusLabel: 'ACP 握手成功',
      detail: `${name || 'ACP Agent'} · 协议 v1${authMethods ? ` · 提供 ${authMethods} 种认证方式` : ''}`,
    };
  } catch (error) {
    return { ok: false, statusLabel: 'ACP 握手失败', detail: error instanceof Error ? error.message : String(error) };
  } finally {
    if (timer) clearTimeout(timer);
    protocol?.close();
  }
}
