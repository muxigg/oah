import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HttpError } from './errors';
import type { TestInstallMode } from '../shared/types';

export type TestIsolation = 'wsl-temp-copy' | 'host-worktree';

export interface TestRunResult {
  ok: boolean;
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  timedOut: boolean;
  command: string;
  stdout: string;
  stderr: string;
  isolation: TestIsolation;
  isolationNote: string;
  installCommand: string | null;
}

export interface ProjectTestOptions {
  command?: string;
  install?: TestInstallMode;
}

const OUTPUT_LIMIT = 32_000;
const TEST_TIMEOUT_MS = Math.max(30_000, Number(process.env.OAH_TEST_TIMEOUT_MS) || 360_000);
const PROBE_TIMEOUT_MS = 15_000;
const WSL_INFRA_EXIT_CODES = new Set([87, 88, 89, 90, 91]);

interface ProcessResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError: string | null;
}

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CI: '1' };
  delete env.OAH_CONTROL_URL;
  delete env.OAH_AGENT_BADGE;
  delete env.OAH_AGENT_TOKEN;
  return env;
}

function appendOutput(current: string, chunk: Buffer): string {
  if (current.length >= OUTPUT_LIMIT) return current;
  return (current + chunk.toString('utf8')).slice(0, OUTPUT_LIMIT);
}

function killTree(child: ChildProcess): void {
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    /* the close handler settles the promise */
  }
}

function collectProcess(child: ChildProcess, timeoutMs: number, onTimeout: () => void): Promise<ProcessResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      onTimeout();
    }, timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = appendOutput(stdout, chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = appendOutput(stderr, chunk);
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: null, signal: null, stdout, stderr, timedOut, spawnError: error.message });
    });
    child.on('close', (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode, signal, stdout, stderr, timedOut, spawnError: null });
    });
  });
}

export function toWslPath(winPath: string): string | null {
  const resolved = path.resolve(winPath);
  const match = /^([a-zA-Z]):[\\/](.*)$/.exec(resolved);
  if (!match) return null;
  return `/mnt/${match[1].toLowerCase()}/${match[2].replace(/\\/g, '/')}`;
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || '';
}

/**
 * Run the project's configured test command on the host worktree.
 * This is the legacy fallback: tests can modify the real worktree and inherit
 * the workbench user's privileges. Only use it with trusted repositories.
 */
async function runHostTests(
  cwd: string,
  startedAt: number,
  reason: string,
  options: ProjectTestOptions,
): Promise<TestRunResult> {
  const command = options.command?.trim() || 'npm test';
  let child: ChildProcess;
  try {
    child = spawn(command, {
      cwd,
      env: cleanEnv(),
      shell: true,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new HttpError(500, `无法启动受控测试：${error instanceof Error ? error.message : String(error)}`);
  }
  const outcome = await collectProcess(child, TEST_TIMEOUT_MS, () => killTree(child));
  if (outcome.spawnError) throw new HttpError(500, `无法启动受控测试：${outcome.spawnError}`);
  const note = `未使用 WSL 隔离（${reason}），退回本机工作树运行「${command}」；本机回退不会自动安装依赖。测试代码以工作台用户权限执行，仅适用于可信仓库。`;
  return {
    ok: outcome.exitCode === 0 && !outcome.timedOut,
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    durationMs: Date.now() - startedAt,
    timedOut: outcome.timedOut,
    command,
    stdout: outcome.stdout,
    stderr: `${outcome.stderr}${outcome.stderr && !outcome.stderr.endsWith('\n') ? '\n' : ''}[oah-test] ${note}\n`.slice(-OUTPUT_LIMIT),
    isolation: 'host-worktree',
    isolationNote: note,
    installCommand: null,
  };
}

/**
 * Try the disposable WSL copy runner. Returns null only for infrastructure
 * failures (WSL unavailable, Node missing, probe failed), so the caller can
 * fall back to the host runner. A test failure inside WSL is a real result.
 */
async function tryRunWslTests(
  cwd: string,
  startedAt: number,
  options: ProjectTestOptions,
): Promise<{ result?: TestRunResult; fallbackReason?: string }> {
  if (process.platform !== 'win32') return { fallbackReason: '当前不是 Windows 平台' };
  const distro = (process.env.OAH_TEST_WSL_DISTRO || 'Ubuntu').trim();
  const nodeDir = process.env.OAH_WSL_NODE_DIR || '';
  const srcWsl = toWslPath(cwd);
  if (!srcWsl) return { fallbackReason: '工作树不在 WSL 可挂载的 Windows 盘符下' };
  const scriptPath = fileURLToPath(new URL('./wsl-test-runner.sh', import.meta.url));
  const scriptWsl = toWslPath(scriptPath);
  if (!scriptWsl) return { fallbackReason: '测试运行脚本不在 WSL 可挂载的 Windows 盘符下' };

  const env = cleanEnv();
  const probeArgs = ['-d', distro, '--', 'bash', scriptWsl, '--check', nodeDir];
  let probe: ProcessResult;
  try {
    const probeChild = spawn('wsl.exe', probeArgs, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    probe = await collectProcess(probeChild, PROBE_TIMEOUT_MS, () => killTree(probeChild));
  } catch (error) {
    return { fallbackReason: `无法启动 WSL：${error instanceof Error ? error.message : String(error)}` };
  }
  if (probe.spawnError) return { fallbackReason: `无法启动 WSL：${probe.spawnError}` };
  if (probe.timedOut) return { fallbackReason: 'WSL 探测超时' };
  if (probe.exitCode !== 0 || !/^v\d+/m.test(probe.stdout.trim())) {
    return { fallbackReason: firstLine(probe.stderr) || `WSL 探测失败（退出码 ${probe.exitCode ?? '无'}）` };
  }

  let child: ChildProcess;
  const installMode: TestInstallMode = options.install || 'auto';
  const command = options.command?.trim() || 'npm test';
  try {
    child = spawn('wsl.exe', ['-d', distro, '--', 'bash', scriptWsl, srcWsl, nodeDir, installMode, command], {
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    return { fallbackReason: `无法启动 WSL：${error instanceof Error ? error.message : String(error)}` };
  }
  const outcome = await collectProcess(child, TEST_TIMEOUT_MS, () => killTree(child));
  if (outcome.spawnError) return { fallbackReason: `无法启动 WSL：${outcome.spawnError}` };
  if (outcome.exitCode !== null && WSL_INFRA_EXIT_CODES.has(outcome.exitCode)) {
    return { fallbackReason: firstLine(outcome.stderr) || `WSL 隔离执行器启动失败（退出码 ${outcome.exitCode}）` };
  }
  const note = '在 WSL 的临时副本中运行，真实任务工作树未被测试修改；该副本仍能访问 /mnt 与网络，并不是强安全边界，仅用于可信仓库。';
  const installLine = outcome.stderr.match(/^oah-wsl: install-command=(.*)$/m);
  return {
    result: {
      ok: outcome.exitCode === 0 && !outcome.timedOut,
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      durationMs: Date.now() - startedAt,
      timedOut: outcome.timedOut,
      command,
      stdout: outcome.stdout,
      stderr: outcome.stderr,
      isolation: 'wsl-temp-copy',
      isolationNote: note,
      installCommand: installLine ? installLine[1].trim() : null,
    },
  };
}

/**
 * Run the current project's configured test command for the task.
 * On Windows with WSL available, the worktree is copied to a disposable Linux
 * temp directory, dependencies are optionally installed there, and the test
 * runs in that copy. Otherwise this falls back to the host worktree (without
 * installing dependencies), and the result explicitly says which mode was used.
 */
export async function runProjectTests(cwd: string, options: ProjectTestOptions = {}): Promise<TestRunResult> {
  const startedAt = Date.now();
  if (process.platform === 'win32' && process.env.OAH_TEST_WSL_DISABLE !== '1') {
    try {
      const wsl = await tryRunWslTests(cwd, startedAt, options);
      if (wsl.result) return wsl.result;
      if (wsl.fallbackReason) return runHostTests(cwd, startedAt, wsl.fallbackReason, options);
    } catch (error) {
      // A probe problem should not make the whole test endpoint fail.
      const reason = error instanceof Error ? error.message : String(error);
      return runHostTests(cwd, startedAt, `WSL 探测异常：${reason}`, options);
    }
  }
  return runHostTests(
    cwd,
    startedAt,
    process.env.OAH_TEST_WSL_DISABLE === '1' ? '已通过 OAH_TEST_WSL_DISABLE 关闭' : '当前平台不支持',
    options,
  );
}
