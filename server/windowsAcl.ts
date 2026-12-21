import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export interface WorktreeAclResult {
  ok: boolean;
  changed: boolean;
  message: string;
}

/**
 * Before a confined DSH run starts on Windows, make sure the new worktree has
 * the WRITE_OWNER right its sandbox runner needs. The DSH skill script repairs
 * an existing folder by adding a FullControl allow ACE for the signed-in user;
 * this does the same narrow action automatically for the worktree we created.
 */
export function ensureWorktreeSandboxAcl(worktreePath: string, dataDir: string): WorktreeAclResult {
  if (process.platform !== 'win32') return { ok: true, changed: false, message: '非 Windows 平台，无需处理 Windows ACL。' };
  if (!fs.existsSync(worktreePath)) return { ok: false, changed: false, message: '任务工作树不存在。' };
  const script = path.resolve(process.cwd(), 'server', 'fix-worktree-acl.ps1');
  if (!fs.existsSync(script)) return { ok: false, changed: false, message: `找不到 ACL 修复脚本：${script}` };
  const powershell = process.env.OAH_POWERSHELL || 'powershell.exe';
  const result = spawnSync(
    powershell,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Path', worktreePath],
    { encoding: 'utf8', windowsHide: true, timeout: 30_000 },
  );
  if (result.error) return { ok: false, changed: false, message: `无法运行 Windows 权限脚本：${result.error.message}` };
  let parsed: any;
  try {
    parsed = JSON.parse((result.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '');
  } catch {
    parsed = null;
  }
  if (result.status !== 0 || !parsed?.verified) {
    const detail = (result.stderr || result.stdout || '').trim().slice(0, 600) || `PowerShell 退出码 ${result.status}`;
    return { ok: false, changed: Boolean(parsed?.changed), message: detail };
  }
  if (parsed.changed) {
    try {
      const dir = path.join(dataDir, 'acl-repair');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(
        path.join(dir, 'worktree-acl-autofix.jsonl'),
        `${JSON.stringify({ at: new Date().toISOString(), path: parsed.path, changed: parsed.changed, verified: parsed.verified, sid: parsed.sid })}\n`,
        'utf8',
      );
    } catch {
      /* logging is best-effort; the verified ACL repair still stands */
    }
  }
  return {
    ok: true,
    changed: Boolean(parsed.changed),
    message: parsed.changed ? '已自动为新工作树补齐 Windows 沙箱所需的 WRITE_OWNER 权限。' : 'Windows 沙箱权限已就绪。',
  };
}
