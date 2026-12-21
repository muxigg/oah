import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, FlaskConical, HardDrive, LoaderCircle, Settings2, ShieldCheck, Trash2 } from 'lucide-react';
import type { TestInstallMode, WorkspaceCleanupResult } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useBootstrap, useDocumentTitle, useWorkspaces } from '../data';
import { useUi } from '../ui-context';

const INSTALL_MODES: Array<{ value: TestInstallMode; label: string; hint: string }> = [
  { value: 'auto', label: '自动识别', hint: 'pnpm-lock.yaml → pnpm frozen；package-lock.json → npm ci；否则跳过' },
  { value: 'none', label: '不安装依赖', hint: '直接运行测试命令，适合无需依赖或自带依赖的仓库' },
  { value: 'npm-ci', label: 'npm ci', hint: '按 package-lock.json 干净安装' },
  { value: 'npm-install', label: 'npm install', hint: '按 package.json 安装依赖' },
  { value: 'pnpm-frozen', label: 'pnpm install --frozen-lockfile', hint: '按 pnpm-lock.yaml 严格安装' },
  { value: 'pnpm-install', label: 'pnpm install', hint: '按 package.json / pnpm-lock 安装' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function ProjectSettingsPage() {
  useDocumentTitle('项目设置');
  const bootstrap = useBootstrap();
  const queryClient = useQueryClient();
  const { currentProjectId, toast } = useUi();
  const project = bootstrap.data?.projects.find((item) => item.id === currentProjectId);
  const [testCommand, setTestCommand] = useState(project?.testCommand ?? 'npm test');
  const [testInstall, setTestInstall] = useState<TestInstallMode>(project?.testInstall ?? 'auto');
  const [initializedFor, setInitializedFor] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [cleaning, setCleaning] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const workspaces = useWorkspaces(project?.id ?? null);
  const workspaceReport = workspaces.data;

  useEffect(() => {
    if (!project || initializedFor === project.id) return;
    setTestCommand(project.testCommand);
    setTestInstall(project.testInstall);
    setInitializedFor(project.id);
  }, [project, initializedFor]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!project) return;
    setPending(true);
    setError('');
    try {
      await api('PATCH', `/api/projects/${project.id}/test-settings`, {
        testCommand: testCommand.trim(),
        testInstall,
      });
      await queryClient.invalidateQueries();
      toast('项目的测试设置已经保存。');
    } catch (err) {
      const message = errorMessage(err);
      setError(message);
      toast(message, 'error');
    } finally {
      setPending(false);
    }
  }

  async function cleanWorktrees() {
    if (!project || !workspaceReport || workspaceReport.cleanableCount === 0) return;
    const confirmed = window.confirm(
      `清理 ${workspaceReport.cleanableCount} 个已验收工作树？\n\n将释放约 ${formatBytes(workspaceReport.cleanableBytes)}。任务分支、交付记录和历史差异仍然保留；有未提交改动或尚未确认合入的会自动跳过。`,
    );
    if (!confirmed) return;
    setCleaning(true);
    setWorkspaceError('');
    try {
      const result = await api<WorkspaceCleanupResult>('POST', `/api/projects/${project.id}/workspaces/cleanup`, {});
      await queryClient.invalidateQueries();
      if (result.cleaned.length > 0) toast(`已清理 ${result.cleaned.length} 个工作树，释放 ${formatBytes(result.freedBytes)}。`);
      else toast('这次没有工作树被清理。');
      if (result.failed.length > 0) {
        setWorkspaceError(`已清理 ${result.cleaned.length} 个，另有 ${result.failed.length} 个没有清理：${result.failed.map((item) => `${item.code}（${item.reason}）`).join('；')}`);
      }
    } catch (err) {
      const message = errorMessage(err);
      setWorkspaceError(message);
      toast(message, 'error');
    } finally {
      setCleaning(false);
    }
  }

  if (!project) {
    return (
      <div className="page simple-empty">
        <Settings2 size={30} strokeWidth={1.4} />
        <h1>还没有可以设置的项目。</h1>
        <p>先在侧边栏连接一个 Git 仓库。</p>
      </div>
    );
  }

  return (
    <div className="page project-settings-page">
      <header className="settings-hero reveal">
        <div className="eyebrow">PROJECT SETUP · 项目设置</div>
        <h1 className="page-title">
          给这个项目，<br />
          <em>配一把合适的尺。</em>
        </h1>
        <p className="page-lede">
          受控测试使用任务工作树里的项目代码。把测试命令和依赖安装方式写在这里，同事通过 <code>node bin/oah-test.mjs</code> 调用时就会按这份设置执行。
        </p>
      </header>

      <div className="project-settings-meta reveal reveal-delay-1">
        <span><Settings2 size={15} /></span>
        <div>
          <strong>{project.name}</strong>
          <small title={project.repoPath}>{project.repoPath} · 基础分支 {project.baseBranch}</small>
        </div>
      </div>

      <form className="paper-sheet project-settings-panel reveal reveal-delay-2" onSubmit={handleSubmit}>
        <div className="panel-heading">
          <div>
            <div className="eyebrow">CONTROLLED TESTS</div>
            <h2>受控测试设置</h2>
          </div>
          <FlaskConical size={24} strokeWidth={1.4} />
        </div>

        <label className="field">
          <span className="field-label">测试命令 <em>每次受控测试执行这一行</em></span>
          <input
            className="field-input settings-command-input"
            value={testCommand}
            onChange={(event) => setTestCommand(event.target.value)}
            placeholder="例如 npm test 或 pnpm test"
            required
            maxLength={300}
            spellCheck={false}
          />
          <span className="field-hint">可以写任意在隔离副本里可执行的单行命令，例如 <code>npm run build &amp;&amp; npm test</code>。默认是 <code>npm test</code>。</span>
        </label>

        <div className="field">
          <span className="field-label">依赖安装 <em>只在临时副本里执行</em></span>
          <div className="install-mode-grid" role="group" aria-label="依赖安装方式">
            {INSTALL_MODES.map((mode) => (
              <button
                key={mode.value}
                type="button"
                className={`install-option ${testInstall === mode.value ? 'is-selected' : ''}`}
                aria-pressed={testInstall === mode.value}
                onClick={() => setTestInstall(mode.value)}
              >
                <span className="install-option-check">{testInstall === mode.value ? <Check size={12} /> : null}</span>
                <span><strong>{mode.label}</strong><small>{mode.hint}</small></span>
              </button>
            ))}
          </div>
        </div>

        <div className="settings-policy-note">
          <ShieldCheck size={18} />
          <div>
            <strong>隔离副本里的测试</strong>
            <p>
              Windows 上 WSL 可用时，工作台会把任务工作树复制到 <code>/tmp/oah-test-*</code>，在新副本里安装依赖并运行上面的命令；测试结束后删除副本，真实工作树不动。每次测试都会重新创建临时副本，首次安装可能比较慢。
            </p>
            <p>
              依赖会按 Linux 环境重新安装，原生依赖会在 WSL 里构建（需要系统已有编译工具）。副本仍可访问 <code>/mnt</code> 与网络，不是强安全边界，只适合可信仓库。WSL 不可用时会退回本机工作树，但不会自动安装依赖。
            </p>
          </div>
        </div>

        {error ? (
          <div className="task-action-error settings-error" role="alert">
            <AlertCircle size={17} />
            <div><strong>设置没有保存</strong><p>{error}</p></div>
          </div>
        ) : null}

        <div className="settings-save-row">
          <span className="field-hint">修改后，下一轮受控测试就会使用新设置；不会影响已经在跑的测试。</span>
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
            {pending ? '保存中…' : '保存测试设置'}
          </button>
        </div>
      </form>

      {workspaceError ? (
        <div className="task-action-error settings-error" role="alert">
          <AlertCircle size={17} />
          <div><strong>工作树清理没有全部完成</strong><p>{workspaceError}</p></div>
        </div>
      ) : null}

      <section className="paper-sheet workspace-panel reveal reveal-delay-3">
        <div className="panel-heading">
          <div>
            <div className="eyebrow">WORKTREES &amp; DISK</div>
            <h2>工作树与磁盘</h2>
          </div>
          <HardDrive size={24} strokeWidth={1.4} />
        </div>

        {workspaces.isLoading ? (
          <div className="quiet-empty"><LoaderCircle size={23} className="spin" /><p>正在量一量工作树…</p></div>
        ) : workspaces.isError ? (
          <div className="quiet-empty">
            <AlertCircle size={23} />
            <p>{errorMessage(workspaces.error)}</p>
            <button type="button" className="btn btn-quiet" onClick={() => void workspaces.refetch()}>再试一次</button>
          </div>
        ) : workspaceReport ? (
          <>
            <div className="workspace-figures">
              <div><small>工作树占用</small><strong>{formatBytes(workspaceReport.totalBytes)}</strong></div>
              <div><small>现存工作树</small><strong>{workspaceReport.worktreeCount} 个</strong></div>
              <div><small>可清理</small><strong>{workspaceReport.cleanableCount} 个 · {formatBytes(workspaceReport.cleanableBytes)}</strong></div>
            </div>
            <div className="workspace-action-row">
              <p>只清理已经验收、工作树干净、且任务分支已合入基础分支的工作树。分支、交付说明、历史差异和用量都会保留。</p>
              <button
                type="button"
                className="btn btn-quiet workspace-clean-button"
                disabled={cleaning || workspaceReport.cleanableCount === 0}
                onClick={() => void cleanWorktrees()}
              >
                {cleaning ? <LoaderCircle size={15} className="spin" /> : <Trash2 size={15} />}
                {cleaning ? '正在清理…' : workspaceReport.cleanableCount > 0 ? `清理 ${workspaceReport.cleanableCount} 个已验收工作树` : '没有可清理的工作树'}
              </button>
            </div>
            {workspaceReport.items.length === 0 ? (
              <p className="workspace-empty-note">所有已验收工作树都已清理；任务分支和交付记录仍然在仓库里。</p>
            ) : (
              <details className="workspace-details">
                <summary>查看 {workspaceReport.worktreeCount} 个工作树的检查结果</summary>
                <ul className="workspace-list">
                  {workspaceReport.items.map((item) => (
                    <li key={item.taskId} className={item.cleanable ? 'is-cleanable' : ''}>
                      <span className={`workspace-flag ${item.cleanable ? 'is-cleanable' : ''}`}>{item.cleanable ? '可清理' : '保留'}</span>
                      <div><strong>{item.code} · {item.title}</strong><small>{item.reason}</small></div>
                      <span className="workspace-size">{formatBytes(item.sizeBytes)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}
