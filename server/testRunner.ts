import { spawn } from 'node:child_process';
import { HttpError } from './errors';

export interface TestRunResult {
  ok: boolean;
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  timedOut: boolean;
  command: string;
  stdout: string;
  stderr: string;
}

const OUTPUT_LIMIT = 32_000;
const TEST_TIMEOUT_MS = 180_000;

function appendOutput(current: string, chunk: Buffer): string {
  if (current.length >= OUTPUT_LIMIT) return current;
  return (current + chunk.toString('utf8')).slice(0, OUTPUT_LIMIT);
}

/**
 * Run only the project's declared npm test script, in its task worktree.
 * This is a narrow test broker, not an OS sandbox: test code still runs with
 * the workbench's own user privileges. Only use it on trusted repositories.
 */
export function runProjectTests(cwd: string): Promise<TestRunResult> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const windows = process.platform === 'win32';
    const env: NodeJS.ProcessEnv = { ...process.env, CI: '1' };
    delete env.OAH_CONTROL_URL;
    delete env.OAH_AGENT_BADGE;
    delete env.OAH_AGENT_TOKEN;
    const child = spawn(windows ? 'npm.cmd' : 'npm', ['test'], {
      cwd,
      env,
      shell: windows,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (windows && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        /* the close handler below will settle the promise */
      }
    }, TEST_TIMEOUT_MS);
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
      reject(new HttpError(500, `无法启动受控测试：${error.message}`));
    });
    child.on('close', (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: exitCode === 0 && !timedOut,
        exitCode,
        signal,
        durationMs: Date.now() - startedAt,
        timedOut,
        command: 'npm test',
        stdout,
        stderr,
      });
    });
  });
}
