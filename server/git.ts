import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Project, Task, TaskDiff, TaskDiffFile } from '../shared/types';
import { HttpError } from './errors';

const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  LC_ALL: 'C',
};

function runGit(cwd: string, args: string[], allowFailure = false) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: GIT_ENV,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    if (allowFailure) return result;
    throw new Error(`无法执行 git：${result.error.message}`);
  }
  if (result.status !== 0 && !allowFailure) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new Error(detail || `git ${args[0]} 失败（退出码 ${result.status}）`);
  }
  return result;
}

function gitText(cwd: string, args: string[]): string {
  return (runGit(cwd, args).stdout || '').replace(/\r\n/g, '\n');
}

function gitOk(cwd: string, args: string[]): boolean {
  const r = runGit(cwd, args, true);
  return r.status === 0;
}

export function validateRepo(rawPath: string, requestedBranch?: string): { repoPath: string; baseBranch: string } {
  const repoPath = path.resolve(rawPath.trim());
  if (!fs.existsSync(repoPath) || !fs.statSync(repoPath).isDirectory()) {
    throw new HttpError(400, '找不到这个文件夹，请检查仓库路径。');
  }
  const inside = runGit(repoPath, ['rev-parse', '--is-inside-work-tree'], true);
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') {
    throw new HttpError(400, '这个文件夹不是 Git 仓库。请选择一个已经执行过 git init 并且至少有一次提交的仓库。');
  }
  const root = gitText(repoPath, ['rev-parse', '--show-toplevel']).trim();
  if (!gitOk(root, ['rev-parse', '--verify', 'HEAD'])) {
    throw new HttpError(400, '这个 Git 仓库还没有任何提交。请先完成第一次提交，再来连接它。');
  }

  let baseBranch = requestedBranch?.trim() || '';
  if (baseBranch) {
    if (!gitOk(root, ['rev-parse', '--verify', `${baseBranch}^{commit}`])) {
      throw new HttpError(400, `仓库里找不到分支「${baseBranch}」。`);
    }
  } else {
    const current = runGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], true);
    if (current.status === 0 && current.stdout.trim()) {
      baseBranch = current.stdout.trim();
    } else {
      for (const candidate of ['main', 'master']) {
        if (gitOk(root, ['rev-parse', '--verify', `${candidate}^{commit}`])) {
          baseBranch = candidate;
          break;
        }
      }
    }
    if (!baseBranch) throw new HttpError(400, '无法识别默认分支，请填写基础分支名。');
  }
  return { repoPath: root, baseBranch };
}

export function getBranchSha(repoPath: string, branch: string): string {
  const r = runGit(repoPath, ['rev-parse', '--verify', `${branch}^{commit}`], true);
  if (r.status !== 0) throw new HttpError(400, `找不到基础分支「${branch}」。`);
  return r.stdout.trim();
}

export interface TaskWorkspace {
  branch: string;
  worktreePath: string;
  baseBranch: string;
  baseSha: string;
}

export function ensureWorktree(task: Task, project: Project, dataDir: string): { workspace: TaskWorkspace; created: boolean } {
  if (task.worktreePath && task.branch && task.baseSha && fs.existsSync(task.worktreePath)) {
    return {
      workspace: {
        branch: task.branch,
        worktreePath: task.worktreePath,
        baseBranch: task.baseBranch ?? project.baseBranch,
        baseSha: task.baseSha,
      },
      created: false,
    };
  }

  const repo = project.repoPath;
  if (!gitOk(repo, ['rev-parse', '--is-inside-work-tree'])) {
    throw new HttpError(400, '项目仓库已不在原来的位置，或者不再是 Git 仓库。');
  }

  const baseBranch = task.baseBranch || project.baseBranch;
  const baseSha = task.baseSha || getBranchSha(repo, baseBranch);
  const suffix = task.id.replace(/-/g, '').slice(0, 6);
  const branch = task.branch || `oah/${task.code.toLowerCase()}-${suffix}`;
  const worktreePath =
    task.worktreePath || path.join(dataDir, 'worktrees', project.id.slice(0, 8), `${task.code.toLowerCase()}-${suffix}`);
  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });

  // Prune stale registrations. Then clean up a half-created folder only if it is empty.
  runGit(repo, ['worktree', 'prune'], true);
  if (fs.existsSync(worktreePath)) {
    const entries = fs.readdirSync(worktreePath);
    if (entries.length === 0) {
      fs.rmdirSync(worktreePath);
    } else if (!fs.existsSync(path.join(worktreePath, '.git'))) {
      throw new HttpError(409, `工作区路径 ${worktreePath} 已被占用。`);
    }
  }

  if (!fs.existsSync(worktreePath)) {
    const branchExists = gitOk(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
    const args = branchExists
      ? ['-C', repo, 'worktree', 'add', worktreePath, branch]
      : ['-C', repo, 'worktree', 'add', '-b', branch, worktreePath, baseSha];
    const result = runGit(process.cwd(), args, true);
    if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || '').trim();
      throw new HttpError(409, `无法为任务准备工作区：${detail || 'git worktree add 失败'}`);
    }
  }
  return {
    workspace: { branch, worktreePath, baseBranch, baseSha },
    created: true,
  };
}

export function worktreeExists(task: Pick<Task, 'worktreePath'>): boolean {
  return Boolean(task.worktreePath && fs.existsSync(task.worktreePath));
}

function countPatchLines(text: string): number {
  if (text === '') return 0;
  return text.replace(/\r\n/g, '\n').split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

function fakeUntrackedDiff(relPath: string, content: string): string {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  if (content.endsWith('\n')) lines.pop();
  return [
    `diff --git a/${relPath} b/${relPath}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${relPath}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
  ].join('\n');
}

const EMPTY_DIFF: TaskDiff = {
  exists: false,
  hasChanges: false,
  files: [],
  diff: '',
  additions: 0,
  deletions: 0,
  truncated: false,
  error: null,
  ahead: 0,
};

export function getTaskDiff(task: Task, maxPatchChars = 240_000, repoPath?: string): TaskDiff {
  if (!task.baseSha) return { ...EMPTY_DIFF };
  const worktreeAvailable = Boolean(task.worktreePath && fs.existsSync(task.worktreePath));
  if (!worktreeAvailable && (!repoPath || !task.branch)) return { ...EMPTY_DIFF };
  const cwd = worktreeAvailable ? task.worktreePath! : repoPath!;
  const base = task.baseSha;
  // After a verified worktree cleanup the real files are gone, but the task
  // branch and base commit still let us show the historical diff. Only the
  // committed tree is compared in this fallback (there is no worktree to hold
  // uncommitted/untracked files).
  const diffBaseArgs = worktreeAvailable ? [base] : [base, task.branch!];
  try {
    const filesByPath = new Map<string, TaskDiffFile>();

    const rawNumstat = gitText(cwd, ['-c', 'core.quotepath=false', 'diff', '--numstat', '--find-renames', ...diffBaseArgs, '--']);
    for (const line of rawNumstat.split('\n')) {
      if (!line.trim()) continue;
      const first = line.indexOf('\t');
      const second = line.indexOf('\t', first + 1);
      if (first < 0 || second < 0) continue;
      const adds = line.slice(0, first).trim();
      const dels = line.slice(first + 1, second).trim();
      let filePath = line.slice(second + 1);
      if (filePath.includes(' => ')) {
        // numstat uses "old => new" (with optional brace syntax) for renames
        const m = filePath.match(/^(.*) => (.*)$/);
        if (m) filePath = m[2];
      }
      filesByPath.set(filePath, {
        path: filePath,
        status: 'changed',
        additions: adds === '-' ? 0 : Number(adds) || 0,
        deletions: dels === '-' ? 0 : Number(dels) || 0,
      });
    }

    const rawStatus = gitText(cwd, ['-c', 'core.quotepath=false', 'diff', '--name-status', '--find-renames', ...diffBaseArgs, '--']);
    for (const line of rawStatus.split('\n')) {
      if (!line.trim()) continue;
      const parts = line.split('\t');
      const code = parts[0] || 'M';
      const filePath = parts[parts.length - 1] || '';
      const existing = filesByPath.get(filePath);
      const status: TaskDiffFile['status'] = code.startsWith('A')
        ? 'added'
        : code.startsWith('D')
          ? 'deleted'
          : code.startsWith('R')
            ? 'renamed'
            : 'modified';
      filesByPath.set(filePath, {
        path: filePath,
        status,
        additions: existing?.additions ?? 0,
        deletions: existing?.deletions ?? 0,
      });
    }

    const rawUntracked = worktreeAvailable
      ? runGit(cwd, ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z']).stdout || ''
      : '';
    const untracked = rawUntracked.split('\0').filter(Boolean);
    let patch = gitText(cwd, ['-c', 'core.quotepath=false', 'diff', '--no-color', '--unified=3', '--find-renames', ...diffBaseArgs, '--']);
    let patchSize = patch.length;
    let truncated = false;

    for (const relPath of untracked) {
      const abs = path.join(cwd, relPath);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(abs);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      let additions = 0;
      let content = '';
      try {
        if (stat.size <= 256_000) {
          content = fs.readFileSync(abs, 'utf8');
        }
      } catch {
        content = '';
      }
      const isBinary = content.includes('\u0000') || !content;
      if (!isBinary) additions = countPatchLines(content);
      filesByPath.set(relPath, {
        path: relPath,
        status: 'untracked',
        additions,
        deletions: 0,
        untracked: true,
      });
      if (!isBinary && patchSize < maxPatchChars) {
        let addition = fakeUntrackedDiff(relPath, content);
        if (addition.length > maxPatchChars - patchSize) {
          addition = addition.slice(0, maxPatchChars - patchSize);
          truncated = true;
        }
        patch += (patch ? '\n' : '') + addition;
        patchSize += addition.length;
      }
    }

    if (patch.length > maxPatchChars) {
      patch = patch.slice(0, maxPatchChars);
      truncated = true;
    }

    let ahead = 0;
    try {
      ahead = Number(gitText(cwd, ['rev-list', '--count', `${base}..${worktreeAvailable ? 'HEAD' : task.branch}`]).trim()) || 0;
    } catch {
      ahead = 0;
    }
    const files = [...filesByPath.values()].sort((a, b) => a.path.localeCompare(b.path));
    return {
      exists: true,
      hasChanges: files.length > 0 || patch.trim().length > 0 || ahead > 0,
      files,
      diff: patch,
      additions: files.reduce((sum, f) => sum + f.additions, 0),
      deletions: files.reduce((sum, f) => sum + f.deletions, 0),
      truncated,
      error: null,
      ahead,
    };
  } catch (error) {
    return {
      exists: true,
      hasChanges: false,
      files: [],
      diff: '',
      additions: 0,
      deletions: 0,
      truncated: false,
      error: error instanceof Error ? error.message : String(error),
      ahead: 0,
    };
  }
}

export function commitWorktree(task: Task): { committed: boolean; commit: string | null } {
  if (!task.worktreePath || !fs.existsSync(task.worktreePath)) return { committed: false, commit: null };
  const cwd = task.worktreePath;
  const dirty = gitText(cwd, ['status', '--porcelain']).trim();
  if (!dirty) return { committed: false, commit: null };
  runGit(cwd, ['add', '-A']);
  const message = `oah: ${task.code} ${task.title}`;
  const r = runGit(
    cwd,
    ['-c', 'user.name=林地', '-c', 'user.email=woodland@local', 'commit', '-m', message],
    true,
  );
  if (r.status !== 0) {
    throw new Error(`收拢交付物失败：${(r.stderr || r.stdout || '').trim()}`);
  }
  return { committed: true, commit: gitText(cwd, ['rev-parse', 'HEAD']).trim() };
}

export function aheadCount(task: Task): number {
  if (!task.worktreePath || !task.baseSha || !fs.existsSync(task.worktreePath)) return 0;
  try {
    return Number(gitText(task.worktreePath, ['rev-list', '--count', `${task.baseSha}..HEAD`]).trim()) || 0;
  } catch {
    return 0;
  }
}

export function mergeTask(task: Task, project: Project): { merged: boolean; mergeCommit: string | null } {
  if (!task.worktreePath || !task.baseSha || !fs.existsSync(task.worktreePath)) {
    return { merged: false, mergeCommit: null };
  }
  commitWorktree(task);
  if (aheadCount(task) === 0) return { merged: false, mergeCommit: null };
  const repo = project.repoPath;

  const dirty = gitText(repo, ['status', '--porcelain']).trim();
  if (dirty) {
    throw new HttpError(409, '主工作区里还有未收好的改动。请先提交或暂存这些改动，再来验收合并。');
  }
  const current = runGit(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'], true);
  if (current.status !== 0) {
    throw new HttpError(409, '主仓库现在处于游离 HEAD 状态。请先切回基础分支，再验收合并。');
  }
  const currentBranch = current.stdout.trim();
  if (task.baseBranch && currentBranch !== task.baseBranch) {
    throw new HttpError(409, `示例主仓库现在在 ${currentBranch} 分支；请先切回 ${task.baseBranch}，再验收合并。`);
  }

  const branch = task.branch;
  if (!branch) throw new HttpError(409, '这个任务还没有自己的分支。');
  const merge = runGit(
    repo,
    ['-c', 'user.name=林地', '-c', 'user.email=woodland@local', 'merge', '--no-ff', '-m', `merge: ${task.code} ${task.title}`, branch],
    true,
  );
  if (merge.status !== 0) {
    let conflicts = '';
    const inMerge = runGit(repo, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], true).status === 0;
    if (inMerge) {
      const names = runGit(repo, ['diff', '--name-only', '--diff-filter=U'], true).stdout || '';
      conflicts = names.trim().split('\n').filter(Boolean).join('、');
      runGit(repo, ['merge', '--abort'], true);
    }
    const detail = (merge.stderr || merge.stdout || '').trim();
    throw new HttpError(
      409,
      `合并没有成功${conflicts ? `，这些文件有冲突：${conflicts}` : ''}。主仓库已恢复原样，可以退回给同事继续处理。`,
      detail.slice(0, 1600),
    );
  }
  return { merged: true, mergeCommit: gitText(repo, ['rev-parse', 'HEAD']).trim() };
}

export interface WorkOrderWorkspace {
  branch: string;
  worktreePath: string;
  baseSha: string;
}

/**
 * A work order owns an integration branch/worktree. Subtasks branch from it
 * and merge back into it; the protected project base branch is untouched
 * until the keeper accepts the final delivery.
 */
export function ensureWorkOrderWorktree(
  order: { id: string; integrationBranch: string | null; integrationWorktreePath: string | null; integrationBaseSha: string | null },
  project: Project,
  dataDir: string,
): WorkOrderWorkspace {
  const repo = project.repoPath;
  if (!gitOk(repo, ['rev-parse', '--is-inside-work-tree'])) {
    throw new HttpError(400, '项目仓库已不在原来的位置，或者不再是 Git 仓库。');
  }
  const suffix = order.id.replace(/-/g, '').slice(0, 8);
  const branch = order.integrationBranch || `oah/integration-${suffix}`;
  const worktreePath = order.integrationWorktreePath || path.join(dataDir, 'worktrees', project.id.slice(0, 8), `integration-${suffix}`);
  const baseSha = order.integrationBaseSha || getBranchSha(repo, project.baseBranch);
  if (fs.existsSync(worktreePath) && fs.existsSync(path.join(worktreePath, '.git'))) {
    return { branch, worktreePath, baseSha };
  }
  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
  runGit(repo, ['worktree', 'prune'], true);
  if (fs.existsSync(worktreePath)) {
    const entries = fs.readdirSync(worktreePath);
    if (entries.length === 0) fs.rmdirSync(worktreePath);
    else throw new HttpError(409, `集成分支工作区路径 ${worktreePath} 已被占用。`);
  }
  const branchExists = gitOk(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
  const args = branchExists
    ? ['-C', repo, 'worktree', 'add', worktreePath, branch]
    : ['-C', repo, 'worktree', 'add', '-b', branch, worktreePath, baseSha];
  const result = runGit(process.cwd(), args, true);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new HttpError(409, `无法为群委托准备集成分支：${detail || 'git worktree add 失败'}`);
  }
  return { branch, worktreePath, baseSha };
}

export function integrationFiles(project: Project, baseSha: string, head: string): string[] {
  return gitText(project.repoPath, ['-c','core.quotePath=false','diff','--name-only','--diff-filter=ACMRT',baseSha,head,'--'])
    .split('\n').filter(Boolean);
}

export function validateTaskBranch(task: Task, project: Project, adopting = false): string {
  const cwd = task.worktreePath;
  if (!cwd || !task.branch || !task.baseSha || !fs.existsSync(cwd) ||
      gitText(cwd, ['symbolic-ref', '--short', 'HEAD']).trim() !== task.branch ||
      gitText(cwd, ['status', '--porcelain']).trim()) {
    throw new HttpError(409, `${task.code} 工作树缺失、分支不符或有未提交改动，不能验收。`);
  }
  const head = getBranchSha(project.repoPath, task.branch);
  if (head !== getBranchSha(cwd, 'HEAD') ||
      !gitOk(cwd, ['merge-base', '--is-ancestor', task.baseSha, head]) ||
      (adopting && (task.baseBranch !== project.baseBranch || task.baseSha !== getBranchSha(project.repoPath, project.baseBranch)))) {
    throw new HttpError(409, `${task.code} 的基础提交或分支已经变化，请先核对差异。`);
  }
  return head;
}

// Keep the reviewer's own tests while bringing accepted repairs into its worktree.
export function updateTaskForVerification(task: Task, project: Project, branch: string): string {
  validateTaskBranch(task, project);
  const head = getBranchSha(project.repoPath, branch);
  const cwd = task.worktreePath!;
  if (!gitOk(cwd, ['merge-base', '--is-ancestor', head, 'HEAD'])) {
    const merged = runGit(cwd, ['-c', 'user.name=林地', '-c', 'user.email=woodland@local', 'merge', '--no-edit', head], true);
    if (merged.status !== 0) {
      if (gitOk(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])) runGit(cwd, ['merge', '--abort'], true);
      throw new HttpError(409, '复验工作树合入修复版本失败，请先解决冲突。');
    }
  }
  return head;
}

export function mergeTaskIntoIntegration(task: Task, targetWorktreePath: string, message: string, reviewedSha: string): { merged: boolean; mergeCommit: string | null } {
  if (!task.worktreePath || !task.baseSha || !fs.existsSync(task.worktreePath)) throw new HttpError(409, '找不到待内审的工作树。');
  // Only merge the snapshot that passed review. Never stage new edits during approval.
  if (task.baseSha === reviewedSha) return { merged: false, mergeCommit: null };
  if (!fs.existsSync(targetWorktreePath)) throw new HttpError(409, '群委托的集成分支工作区已经不在了。');
  const dirty = gitText(targetWorktreePath, ['status', '--porcelain']).trim();
  if (dirty) throw new HttpError(409, '群委托的集成分支里还有未收好的改动，暂时不能内审合并。');
  const merge = runGit(
    targetWorktreePath,
    ['-c', 'user.name=林地', '-c', 'user.email=woodland@local', 'merge', '--no-ff', '-m', message, reviewedSha],
    true,
  );
  if (merge.status !== 0) {
    let conflicts = '';
    const inMerge = runGit(targetWorktreePath, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], true).status === 0;
    if (inMerge) {
      const names = runGit(targetWorktreePath, ['diff', '--name-only', '--diff-filter=U'], true).stdout || '';
      conflicts = names.trim().split('\n').filter(Boolean).join('、');
      runGit(targetWorktreePath, ['merge', '--abort'], true);
    }
    const detail = (merge.stderr || merge.stdout || '').trim();
    throw new HttpError(409, `合入集成分支没有成功${conflicts ? `，这些文件有冲突：${conflicts}` : ''}。集成分支已恢复原样。`, detail.slice(0, 1600));
  }
  return { merged: true, mergeCommit: gitText(targetWorktreePath, ['rev-parse', 'HEAD']).trim() };
}

export function mergeIntegrationIntoBase(
  project: Project,
  branch: string,
  message: string,
  baseBranch?: string | null,
): { merged: boolean; mergeCommit: string | null } {
  const repo = project.repoPath;
  const target = baseBranch || project.baseBranch;
  const dirty = gitText(repo, ['status', '--porcelain']).trim();
  if (dirty) throw new HttpError(409, '主工作区里还有未收好的改动。请先提交或暂存这些改动，再确认最终交付。');
  const current = runGit(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'], true);
  if (current.status !== 0) throw new HttpError(409, '主仓库现在处于游离 HEAD 状态。请先切回基础分支，再确认最终交付。');
  const currentBranch = current.stdout.trim();
  if (currentBranch !== target) throw new HttpError(409, `主仓库现在在 ${currentBranch} 分支；请先切回 ${target}，再确认最终交付。`);
  const ahead = Number(gitText(repo, ['rev-list', '--count', `${target}..${branch}`]).trim()) || 0;
  if (ahead === 0) return { merged: false, mergeCommit: null };
  const merge = runGit(repo, ['-c', 'user.name=林地', '-c', 'user.email=woodland@local', 'merge', '--no-ff', '-m', message, branch], true);
  if (merge.status !== 0) {
    let conflicts = '';
    const inMerge = runGit(repo, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], true).status === 0;
    if (inMerge) {
      const names = runGit(repo, ['diff', '--name-only', '--diff-filter=U'], true).stdout || '';
      conflicts = names.trim().split('\n').filter(Boolean).join('、');
      runGit(repo, ['merge', '--abort'], true);
    }
    const detail = (merge.stderr || merge.stdout || '').trim();
    throw new HttpError(409, `最终交付合入 ${target} 没有成功${conflicts ? `，这些文件有冲突：${conflicts}` : ''}。主分支已恢复原样，集成分支仍然保留。`, detail.slice(0, 1600));
  }
  return { merged: true, mergeCommit: gitText(repo, ['rev-parse', 'HEAD']).trim() };
}

export function removeWorkOrderWorktree(project: Project, worktreePath: string | null): void {
  if (!worktreePath) return;
  runGit(project.repoPath, ['worktree', 'remove', '--force', worktreePath], true);
  runGit(project.repoPath, ['worktree', 'prune'], true);
}

export function gitStatusShort(repoPath: string): string {
  return gitText(repoPath, ['status', '--short']);
}
