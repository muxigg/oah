import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type {
  Project,
  TaskSummary,
  WorkspaceCleanupResult,
  WorkspaceItem,
  WorkspaceReport,
} from '../shared/types';
import { addActivity, listTaskSummaries, nowIso, type DB } from './db';

function git(cwd: string, args: string[]) {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function directorySize(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += directorySize(full);
      else if (entry.isFile()) total += fs.lstatSync(full).size;
    } catch {
      /* a file can disappear while the report is being measured */
    }
  }
  return total;
}

function hasPendingRun(db: DB, taskId: string): boolean {
  return Boolean(db.prepare("SELECT id FROM runs WHERE task_id = ? AND status IN ('queued','running') LIMIT 1").get(taskId));
}

function evaluateWorktree(db: DB, project: Project, task: TaskSummary): WorkspaceItem {
  const worktreePath = task.worktreePath ?? null;
  const exists = Boolean(worktreePath && fs.existsSync(worktreePath));
  const sizeBytes = exists ? directorySize(worktreePath!) : 0;
  let cleanable = false;
  let reason = '';

  if (!exists || !worktreePath) {
    reason = '工作树目录已不存在';
  } else if (path.resolve(worktreePath) === path.resolve(project.repoPath)) {
    reason = '这是项目主仓库，不是任务工作树';
  } else if (task.status !== 'done') {
    reason = '任务还没有验收完成';
  } else if (hasPendingRun(db, task.id)) {
    reason = '还有一轮工作没有结束';
  } else {
    const status = git(worktreePath, ['status', '--porcelain']);
    if (status.error) {
      reason = `无法读取工作树状态：${status.error.message}`;
    } else if (status.status !== 0) {
      reason = `无法读取工作树状态：${(status.stderr || 'git 退出').trim()}`;
    } else if ((status.stdout || '').trim()) {
      reason = '工作树还有未提交或未跟踪的文件，先保留';
    } else {
      const branch = task.branch;
      const base = task.baseBranch || project.baseBranch;
      if (!branch) {
        reason = '任务还没有记录分支';
      } else {
        const ancestry = git(project.repoPath, ['merge-base', '--is-ancestor', branch, base]);
        if (ancestry.error) {
          reason = `无法检查分支是否合入：${ancestry.error.message}`;
        } else if (ancestry.status === 0) {
          cleanable = true;
          reason = `已验收并合入 ${base}，可清理工作树；分支和交付记录仍保留`;
        } else if (ancestry.status === 1) {
          reason = `任务分支还没有确认合入 ${base}，先保留`;
        } else {
          reason = `无法确认分支是否合入：${(ancestry.stderr || `git 退出码 ${ancestry.status}`).trim()}`;
        }
      }
    }
  }

  return {
    taskId: task.id,
    code: task.code,
    title: task.title,
    status: task.status,
    archived: Boolean(task.archivedAt),
    branch: task.branch ?? null,
    worktreePath,
    sizeBytes,
    cleanable,
    reason,
  };
}

export function getWorkspaceReport(db: DB, project: Project): WorkspaceReport {
  const items = listTaskSummaries(db, project.id)
    .filter((task) => task.worktreePath && fs.existsSync(task.worktreePath))
    .map((task) => evaluateWorktree(db, project, task))
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  return {
    totalBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0),
    worktreeCount: items.length,
    cleanableCount: items.filter((item) => item.cleanable).length,
    cleanableBytes: items.filter((item) => item.cleanable).reduce((sum, item) => sum + item.sizeBytes, 0),
    items,
  };
}

function shortBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function cleanupWorktrees(db: DB, project: Project): WorkspaceCleanupResult {
  const tasks = listTaskSummaries(db, project.id);
  const report = getWorkspaceReport(db, project);
  const result: WorkspaceCleanupResult = { cleaned: [], failed: [], freedBytes: 0 };
  for (const item of report.items) {
    if (!item.cleanable || !item.worktreePath) continue;
    const task = tasks.find((candidate) => candidate.id === item.taskId);
    if (!task) continue;

    // Re-check right before removal: a user may have started a run or changed
    // the tree after reading the report.
    const latest = evaluateWorktree(db, project, task);
    if (!latest.cleanable) {
      result.failed.push({ taskId: item.taskId, code: item.code, reason: latest.reason });
      continue;
    }
    const remove = git(project.repoPath, ['worktree', 'remove', latest.worktreePath!]);
    if (remove.error || remove.status !== 0) {
      result.failed.push({
        taskId: item.taskId,
        code: item.code,
        reason: `git worktree remove 失败：${remove.error?.message || (remove.stderr || '').trim() || '未知原因'}`,
      });
      continue;
    }
    db.prepare('UPDATE tasks SET worktree_path = NULL, updated_at = ? WHERE id = ?').run(nowIso(), item.taskId);
    result.cleaned.push({
      taskId: item.taskId,
      code: item.code,
      title: item.title,
      freedBytes: latest.sizeBytes,
    });
    result.freedBytes += latest.sizeBytes;
  }
  if (result.cleaned.length > 0) {
    addActivity(
      db,
      project.id,
      'note',
      `护林人清理了 ${result.cleaned.length} 个已验收工作树，释放约 ${shortBytes(result.freedBytes)}；任务分支、交付记录和历史差异仍然保留。`,
      { at: nowIso() },
    );
  }
  return result;
}
