import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, FlaskConical, LoaderCircle, Settings2, ShieldCheck } from 'lucide-react';
import type { TestInstallMode } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useBootstrap, useDocumentTitle } from '../data';
import { useUi } from '../ui-context';

const INSTALL_MODES: Array<{ value: TestInstallMode; label: string; hint: string }> = [
  { value: 'auto', label: '自动识别', hint: 'pnpm-lock.yaml → pnpm frozen；package-lock.json → npm ci；否则跳过' },
  { value: 'none', label: '不安装依赖', hint: '直接运行测试命令，适合无需依赖或自带依赖的仓库' },
  { value: 'npm-ci', label: 'npm ci', hint: '按 package-lock.json 干净安装' },
  { value: 'npm-install', label: 'npm install', hint: '按 package.json 安装依赖' },
  { value: 'pnpm-frozen', label: 'pnpm install --frozen-lockfile', hint: '按 pnpm-lock.yaml 严格安装' },
  { value: 'pnpm-install', label: 'pnpm install', hint: '按 package.json / pnpm-lock 安装' },
];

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
    </div>
  );
}
