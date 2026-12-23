import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Project } from '../shared/types';
import { HttpError } from './errors';
import { nowIso, type DB } from './db';

export interface DeleteProjectResult {
  id: string;
  name: string;
  removedWorktrees: number;
  removedRunFiles: number;
}

function git(cwd: string, args: string[]) {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function isInside(parent: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function registeredWorktrees(repoPath: string): string[] {
  if (!fs.existsSync(repoPath)) return [];
  const result = git(repoPath, ['worktree', 'list', '--porcelain']);
  if (result.error || result.status !== 0) return [];
  return (result.stdout || '')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length).trim())
    .filter(Boolean);
}

/**
 * Remove one habitat from the workbench. Only app-owned rows and generated
 * files are deleted: the Git repository, its branches/commits and backups are
 * intentionally left untouched.
 */
export function deleteProjectData(db: DB, project: Project, dataDir: string): DeleteProjectResult {
  const activeRun = db
    .prepare(
      `SELECT 1 AS present FROM runs r JOIN tasks t ON t.id = r.task_id
       WHERE t.project_id = ? AND r.status IN ('queued', 'running') LIMIT 1`,
    )
    .get(project.id);
  const workingTask = db
    .prepare("SELECT 1 AS present FROM tasks WHERE project_id = ? AND archived_at IS NULL AND status = 'in_progress' LIMIT 1")
    .get(project.id);
  if (activeRun || workingTask) {
    throw new HttpError(409, '还有同事正在处理任务。请等这一轮结束或先叫停，再删除栖息地。');
  }
  const activeChat = db
    .prepare("SELECT 1 AS present FROM chat_turns WHERE project_id = ? AND status IN ('queued', 'running') LIMIT 1")
    .get(project.id);
  if (activeChat) throw new HttpError(409, '大雁正在回复或内审，等这一轮结束后再删除栖息地。');
  const awaiting = db
    .prepare("SELECT COUNT(*) AS n FROM tasks WHERE project_id = ? AND archived_at IS NULL AND status = 'awaiting_review'")
    .get(project.id) as { n: number };
  if (Number(awaiting.n) > 0) {
    throw new HttpError(409, `还有 ${awaiting.n} 项任务在等验收，请先处理后再删除栖息地。`);
  }

  const runIds = (
    db.prepare('SELECT r.id FROM runs r JOIN tasks t ON t.id = r.task_id WHERE t.project_id = ?').all(project.id) as Array<{ id: string }>
  ).map((row) => row.id);
  const worktreeRoot = path.join(dataDir, 'worktrees', project.id.slice(0, 8));
  let removedWorktrees = 0;
  if (fs.existsSync(worktreeRoot)) {
    // Let Git unregister each linked worktree first; then remove the whole
    // project-owned directory, including any untracked leftovers.
    for (const worktreePath of registeredWorktrees(project.repoPath)) {
      if (!isInside(worktreeRoot, worktreePath)) continue;
      const result = git(project.repoPath, ['worktree', 'remove', '--force', worktreePath]);
      if (!result.error && result.status === 0) removedWorktrees += 1;
    }
    try {
      fs.rmSync(worktreeRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch (error) {
      throw new HttpError(409, `没能删除这个栖息地的工作树：${error instanceof Error ? error.message : String(error)}`);
    }
    if (fs.existsSync(project.repoPath)) git(project.repoPath, ['worktree', 'prune']);
  }

  db.prepare('DELETE FROM projects WHERE id = ?').run(project.id);
  // A dismissed example habitat must not silently come back on the next boot.
  // The explicit "看看示例林地" button still creates it on demand.
  if (project.isDemo) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, '.demo-dismissed'), nowIso(), 'utf8');
  }

  try {
    fs.rmSync(path.join(dataDir, 'group-chat', project.id), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    const runsDir = path.join(dataDir, 'runs');
    let removedRunFiles = 0;
    if (runIds.length > 0 && fs.existsSync(runsDir)) {
      const ids = new Set(runIds);
      for (const name of fs.readdirSync(runsDir)) {
        if (!ids.has(name.split('.')[0])) continue;
        fs.rmSync(path.join(runsDir, name), { force: true });
        removedRunFiles += 1;
      }
    }
    return { id: project.id, name: project.name, removedWorktrees, removedRunFiles };
  } catch (error) {
    // The habitat is already gone from the database; report cleanup leftovers
    // rather than pretending a rollback was possible.
    console.error('[woodland] failed to remove project cleanup files', error);
    return { id: project.id, name: project.name, removedWorktrees, removedRunFiles: 0 };
  }
}
