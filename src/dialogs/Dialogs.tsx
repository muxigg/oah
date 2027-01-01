import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  ChevronDown,
  FolderGit2,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import type { AgentDetail, Bootstrap, Role, RuntimeId, RuntimeInfo, RuntimeProfile, RuntimeProfileSettings, RuntimeProfileVersion, Task, TaskStatus } from '../../shared/types';
import { BUILTIN_SPECIES_ORDER, EXTENDED_SPECIES_ORDER, SPECIES, isSpeciesId, type SpeciesId } from '../../shared/species';
import {
  SANDBOX_OPTIONS,
  SANDBOX_WARNING,
  TOOL_GROUP_OPTIONS,
  defaultRolePolicy,
  permissionRisks,
  type PermissionRisk,
  type SandboxMode,
  type ToolGroup,
} from '../../shared/policy';
import { api, errorMessage } from '../api';
import { useAgentDetail, useBootstrap, useProjectBundle, useTaskDetail, refreshRuntimes } from '../data';
import { useUi } from '../ui-context';
import { roleOrder } from '../lib/agents';
import { holdProjectDeletionRefreshes } from '../lib/projectDeletion';
import { runtimeShort } from '../lib/format';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { Modal } from '../components/Modal';

const NAME_IDEAS: Record<SpeciesId, string> = {
  goose: '青岚',
  beaver: '阿堤',
  bowerbird: '蓝尾',
  woodpecker: '小镰',
  owl: '玄夜',
  crow: '墨羽',
  bee: '小酿',
  squirrel: '栗子',
  fox: '阿狸',
  hare: '小跃',
  hedgehog: '团子',
  otter: '阿溪',
};

function FormError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="form-error" role="alert">
      {message}
    </div>
  );
}

function PermissionRiskPanel({ groups }: { groups: Array<{ label?: string; items: PermissionRisk[] }> }) {
  const visible = groups.filter((group) => group.items.length > 0);
  if (visible.length === 0) return null;
  return (
    <div className="policy-risk-panel" role="note" aria-label="权限体检">
      <div className="policy-risk-heading"><ShieldAlert size={15} /> 权限体检</div>
      {visible.map((group, index) => (
        <div className="policy-risk-group" key={`${group.label || 'runtime'}-${index}`}>
          {group.label ? <span className="policy-risk-group-label">{group.label}</span> : null}
          {group.items.map((risk) => (
            <div key={risk.title} className={`policy-risk-item tone-${risk.tone}`}>
              {risk.tone === 'info' ? <ShieldCheck size={15} /> : <TriangleAlert size={15} />}
              <div>
                <strong>{risk.title}</strong>
                <p>{risk.detail}</p>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function useSubmit() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const run = async (action: () => Promise<void>) => {
    setPending(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  return { pending, error, setError, run };
}

/* ------------------------------ add a habitat ------------------------------ */

function AddProjectDialog() {
  const { closeDialog, setCurrentProjectId, toast } = useUi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [repoPath, setRepoPath] = useState('');
  const [baseBranch, setBaseBranch] = useState('');
  const { pending, error, run } = useSubmit();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const project: any = await api('POST', '/api/projects', {
        name,
        repoPath,
        baseBranch: baseBranch.trim() || undefined,
      });
      await queryClient.invalidateQueries();
      setCurrentProjectId(project.id);
      closeDialog();
      navigate('/');
      toast(`栖息地「${project.name}」准备好了。`);
    });
  }

  return (
    <Modal
      title="连接一片栖息地"
      eyebrow="A NEW HABITAT"
      description="找一个本机的 Git 仓库，把同事们的工作树安放在这里。"
      onClose={closeDialog}
      width="md"
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        <label className="field">
          <span className="field-label">栖息地名字</span>
          <input
            className="field-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：我的产品 / 林间便签"
            required
            maxLength={40}
          />
        </label>
        <label className="field">
          <span className="field-label">Git 仓库文件夹</span>
          <span className="field-with-icon">
            <FolderGit2 size={17} />
            <input
              className="field-input"
              value={repoPath}
              onChange={(e) => setRepoPath(e.target.value)}
              placeholder="D:\projects\my-app"
              required
              spellCheck={false}
            />
          </span>
          <span className="field-hint">填本机已有的仓库绝对路径。它需要已经执行过 git init，并且至少有一次提交。</span>
        </label>
        <label className="field">
          <span className="field-label">基础分支 <em>选填</em></span>
          <input
            className="field-input"
            value={baseBranch}
            onChange={(e) => setBaseBranch(e.target.value)}
            placeholder="留空则使用仓库当前所在的分支"
            spellCheck={false}
          />
        </label>
        <div className="form-callout">
          <ShieldCheck size={18} />
          <p>每位同事开工时，都会从基础分支得到一间独立的 Git 工作树。只有你验收通过，改动才会合入主分支。</p>
        </div>
        <FormError message={error} />
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={closeDialog}>先不连了</button>
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
            把栖息地安在这里
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AgentProfileDialog({ profileId }: { profileId?: string }) {
  const bootstrap = useBootstrap();
  const queryClient = useQueryClient();
  const { closeDialog, toast } = useUi();
  const existing = bootstrap.data?.runtimeProfiles.find((item) => item.id === profileId);
  const [initialized, setInitialized] = useState(!profileId);
  const [name, setName] = useState('');
  const [adapterId, setAdapterId] = useState<RuntimeId>('dsh');
  const [model, setModel] = useState('');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [apiKeyEnv, setApiKeyEnv] = useState('');
  const [pluginSettingsText, setPluginSettingsText] = useState('{}');
  const [enabled, setEnabled] = useState(true);
  const { pending, error, run } = useSubmit();
  const runtimes = bootstrap.data?.runtimes ?? [];
  const adapter = runtimes.find((item) => item.id === adapterId);

  useEffect(() => {
    if (!existing || initialized) return;
    setName(existing.name);
    setAdapterId(existing.adapterId);
    setModel(existing.model || '');
    setCommand(existing.settings.command || '');
    setArgsText((existing.settings.args || []).join('\n'));
    setEndpoint(existing.settings.endpoint || '');
    setApiKeyEnv(existing.settings.apiKeyEnv || '');
    setPluginSettingsText(JSON.stringify(existing.settings || {}, null, 2));
    setEnabled(existing.enabled);
    setInitialized(true);
  }, [existing, initialized]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      let pluginSettings: Record<string, unknown> = {};
      if (adapter?.plugin) {
        try {
          const parsed = JSON.parse(pluginSettingsText.trim() || '{}');
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('扩展设置必须是 JSON 对象。');
          pluginSettings = parsed;
        } catch (error) {
          throw new Error(`扩展设置不是有效的 JSON 对象：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      const nextSupportsEnv = adapterId === 'cli-stdio' || adapterId === 'acp-stdio' || Boolean(adapter?.plugin);
      const payload = {
        name: name.trim(),
        adapterId,
        model: adapter?.supportsModel ? model.trim() || null : null,
        enabled,
        settings: adapterId === 'cli-stdio' || adapterId === 'acp-stdio'
          ? { command: command.trim(), args: argsText.split(/\r?\n/).map((value) => value.trim()).filter(Boolean) }
          : adapterId === 'http-chat'
            ? { endpoint: endpoint.trim(), ...(apiKeyEnv.trim() ? { apiKeyEnv: apiKeyEnv.trim() } : {}) }
            : adapter?.plugin ? pluginSettings
            : {},
      };
      const clearsSavedKey = Boolean(
        existing?.credentials?.some((credential) => credential.kind === 'apiKey')
        && (adapterId !== 'http-chat' || (existing.settings.endpoint || '') !== endpoint.trim()),
      );
      const existingEnvCount = (existing?.credentials ?? []).filter((credential) => credential.kind.startsWith('env:')).length;
      const clearsSavedEnv = existingEnvCount > 0 && (
        existing?.adapterId !== adapterId
        || !nextSupportsEnv
        || ((existing?.adapterId === 'cli-stdio' || existing?.adapterId === 'acp-stdio') && (existing.settings.command || '') !== command.trim())
        || (Boolean(adapter?.plugin) && existing?.adapterId === adapterId && JSON.stringify(existing?.settings || {}) !== JSON.stringify(pluginSettings))
      );
      if (profileId) await api('PATCH', `/api/runtime-profiles/${profileId}`, payload);
      else await api('POST', '/api/runtime-profiles', payload);
      await queryClient.invalidateQueries();
      closeDialog();
      const message = profileId ? `Agent 配置「${payload.name}」已经更新，新的一轮工作会使用新设置。` : `Agent 配置「${payload.name}」已经创建。`;
      const notices = [
        clearsSavedKey ? '旧的本机 API Key 已清除，请重新设置凭据。' : '',
        clearsSavedEnv ? '旧的本机环境变量已清除，请重新设置。' : '',
      ].filter(Boolean);
      toast(notices.length ? `${message} ${notices.join(' ')}` : message);
    });
  }

  if (profileId && !existing) {
    return (
      <Modal title="编辑 Agent 配置" onClose={closeDialog} width="md">
        <p className="modal-loading">正在打开配置…</p>
      </Modal>
    );
  }

  return (
    <Modal
      title={profileId ? '编辑 Agent 配置' : '新增 Agent 配置'}
      eyebrow="AGENT PROFILE"
      description="配置是给同事复用的：换个模型、起个名字，不需要改源代码。"
      onClose={closeDialog}
      width="md"
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        <label className="field">
          <span className="field-label">配置名称</span>
          <input className="field-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：DSH · 深读模型" required maxLength={40} autoFocus />
        </label>
        <label className="field">
          <span className="field-label">运行方式</span>
          <select
            className="field-input"
            value={adapterId}
            onChange={(event) => {
              const next = event.target.value as RuntimeId;
              setAdapterId(next);
              setModel('');
              if (existing && next === existing.adapterId) setPluginSettingsText(JSON.stringify(existing.settings || {}, null, 2));
              else setPluginSettingsText('{}');
            }}
          >
            {runtimes.map((runtime) => <option key={runtime.id} value={runtime.id}>{runtime.label}{runtime.available ? '' : '（本机未就绪）'}</option>)}
          </select>
          {adapter ? <span className="field-hint">{adapter.description}</span> : null}
        </label>
        {adapter?.supportsModel ? (
          <label className="field">
            <span className="field-label">模型 <em>选填</em></span>
            <input className="field-input" value={model} onChange={(event) => setModel(event.target.value)} placeholder={adapter.defaultModel || '留空使用这个运行方式的默认模型'} maxLength={100} />
          </label>
        ) : null}
        {adapterId === 'cli-stdio' || adapterId === 'acp-stdio' ? (
          <>
            <label className="field">
              <span className="field-label">可执行程序</span>
              <input className="field-input" value={command} onChange={(event) => setCommand(event.target.value)} placeholder="例如：C:\Tools\my-agent.exe" required spellCheck={false} />
              <span className="field-hint">
                {adapterId === 'acp-stdio'
                  ? 'ACP 使用 JSON-RPC over stdio 通信；客户端按岗位工具白名单处理文件读写和权限请求，不声明终端能力。'
                  : '完整提示词从 stdin 传入，stdout 的文本作为交付说明；程序在当前任务工作区启动，能否写文件取决于绑定的程序和岗位权限。'}
              </span>
            </label>
            <label className="field">
              <span className="field-label">参数 <em>选填，每行一个</em></span>
              <textarea className="field-textarea" value={argsText} onChange={(event) => setArgsText(event.target.value)} rows={3} placeholder="每行一个参数，不经过 shell 拼接" spellCheck={false} />
              <span className="field-hint">需要向 {adapterId === 'acp-stdio' ? 'ACP Agent' : 'CLI'} 注入 API Key 或其他环境变量时，请先保存配置，再点卡片上的「环境变量」。值会单独加密保存，不会进入版本历史或运行快照。</span>
            </label>
          </>
        ) : null}
        {adapter?.plugin ? (
          <label className="field">
            <span className="field-label">扩展设置 <em>JSON</em></span>
            <textarea
              className="field-textarea"
              value={pluginSettingsText}
              onChange={(event) => setPluginSettingsText(event.target.value)}
              rows={5}
              spellCheck={false}
              placeholder="{}"
            />
            <span className="field-hint">由外部适配器定义，保存前由适配器或林地校验。不要在这里写密钥；请先保存配置，再通过卡片的「环境变量」加密保存凭据。</span>
          </label>
        ) : null}
        {adapterId === 'http-chat' ? (
          <>
            <label className="field">
              <span className="field-label">接口地址</span>
              <input className="field-input" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://example.com/v1/chat/completions" required spellCheck={false} />
              <span className="field-hint">OpenAI 兼容的 chat/completions；只有 localhost 可以使用 HTTP，其他地址必须 HTTPS。</span>
            </label>
            <label className="field">
              <span className="field-label">API Key 环境变量名 <em>选填</em></span>
              <input className="field-input" value={apiKeyEnv} onChange={(event) => setApiKeyEnv(event.target.value)} placeholder="例如：MY_CHAT_API_KEY" spellCheck={false} />
              <span className="field-hint">只保存环境变量名，不保存 Key 本身。若另外保存了本机 API Key，会优先使用已保存的 Key；修改接口地址或运行方式会清除旧的本机 Key。</span>
            </label>
          </>
        ) : null}
        {adapter?.permissionNote ? (
          <div className="form-callout"><ShieldCheck size={18} /><p>{adapter.permissionNote}</p></div>
        ) : null}
        <div className="field">
          <span className="field-label">启用</span>
          <label className="scheduling-check"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /><span><strong>允许使用这份配置</strong><small>停用后只阻止新的一轮工作；正在跑的任务会继续用它开始时的配置。</small></span></label>
        </div>
        <FormError message={error} />
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={closeDialog}>取消</button>
          <button type="submit" className="btn btn-primary" disabled={pending || !name.trim()}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />} {profileId ? '保存配置' : '创建配置'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteProjectDialog({ projectId }: { projectId: string }) {
  const { currentProjectId, setCurrentProjectId, closeDialog, toast } = useUi();
  const bootstrap = useBootstrap();
  const bundle = useProjectBundle(projectId);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmName, setConfirmName] = useState('');
  const { pending, error, run } = useSubmit();
  // Keep background refreshes paused for the whole time the confirmation is
  // open, so an SSE-triggered poll cannot race the deletion request.
  useEffect(() => holdProjectDeletionRefreshes(), []);
  const project = bootstrap.data?.projects.find((item) => item.id === projectId);
  if (!project) return null;
  const projectName = project.name;
  const openTasks = (bundle.data?.tasks ?? []).filter((task) => task.status !== 'done');
  const running = openTasks.filter((task) => task.status === 'in_progress').length;
  const awaiting = openTasks.filter((task) => task.status === 'awaiting_review').length;
  const blocked = running > 0 || awaiting > 0;
  const canDelete = confirmName.trim() === project.name && !pending && !blocked;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canDelete) return;
    await run(async () => {
      const release = holdProjectDeletionRefreshes();
      try {
        await api('DELETE', `/api/projects/${projectId}`, { confirmName: confirmName.trim() });
        const remaining = (bootstrap.data?.projects ?? []).filter((item) => item.id !== projectId);
        // Update the cached project list before clearing the selection; otherwise
        // the app's "pick the first project" effect can briefly reselect the one
        // that was just deleted and trigger 404 requests.
        queryClient.setQueryData<Bootstrap>(['bootstrap'], (previous) =>
          previous ? { ...previous, projects: previous.projects.filter((item) => item.id !== projectId) } : previous,
        );
        if (currentProjectId === projectId) {
          if (remaining.length > 0) setCurrentProjectId(remaining[0].id);
          else setCurrentProjectId(null);
          navigate('/');
          closeDialog();
          toast(`栖息地「${projectName}」已从林地删除。`, 'success');
          // Other project-scoped queries are still mounted until the router
          // updates. Reloading with the now-current project removes that race.
          window.setTimeout(() => window.location.assign('/'), 50);
          return;
        }
        release();
        closeDialog();
        toast(`栖息地「${projectName}」已从林地删除。`, 'success');
        // Let the route switch off the deleted project before refetching queries.
        window.setTimeout(() => void queryClient.invalidateQueries(), 0);
      } catch (error) {
        release();
        throw error;
      }
    });
  }

  return (
    <Modal
      title={`删除栖息地「${project.name}」？`}
      eyebrow="DELETE THIS HABITAT"
      description="这个操作会从林地里移除整片栖息地，确认前请看清会删掉什么。"
      onClose={closeDialog}
      width="sm"
      accent="var(--rust)"
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        <div className="form-callout form-callout-danger">
          <TriangleAlert size={18} />
          <div>
            <p><strong>会删除</strong>：这个栖息地的群聊、任务、成员、运行记录、账本、定时计划、待确认草案和自动生成的工作树。</p>
            <p>删除后不能从林地里恢复，只能从备份恢复。</p>
          </div>
        </div>
        <div className="form-callout form-callout-quiet">
          <ShieldCheck size={18} />
          <p><strong>不会删除</strong>：你的 Git 仓库本身、已经提交或合并的代码，以及已有的备份。仓库里的历史分支和提交会保留。</p>
        </div>
        {blocked ? (
          <div className="form-error" role="alert">
            {running > 0 ? '还有同事正在处理任务。' : ''}
            {awaiting > 0 ? `还有 ${awaiting} 项任务在等验收。` : ''}
            请先等任务结束、验收或叫停，再回来删除。
          </div>
        ) : openTasks.length > 0 ? (
          <div className="form-callout form-callout-quiet">
            <TriangleAlert size={18} />
            <p>还有 {openTasks.length} 项没完成的任务，会一起被删除。</p>
          </div>
        ) : null}
        <label className="field">
          <span className="field-label">输入栖息地名字确认</span>
          <input
            className="field-input"
            value={confirmName}
            onChange={(event) => setConfirmName(event.target.value)}
            placeholder={project.name}
            autoComplete="off"
            spellCheck={false}
          />
          <span className="field-hint">请输入「{project.name}」，确认你删的是这一片。</span>
        </label>
        <FormError message={error} />
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={closeDialog}>先不删了</button>
          <button type="submit" className="btn btn-danger" disabled={!canDelete}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <Trash2 size={16} />}
            永久删除这个栖息地
          </button>
        </div>
      </form>
    </Modal>
  );
}

function profileSettingsSummary(settings: RuntimeProfileSettings): string {
  if (settings.command) {
    const command = [settings.command, ...(settings.args || [])].join(' ');
    return `可执行程序：${command}`;
  }
  if (settings.endpoint) {
    return `接口：${settings.endpoint}${settings.apiKeyEnv ? ` · API Key 环境变量：${settings.apiKeyEnv}` : ''}`;
  }
  return '';
}

function RuntimeProfileHistoryDialog({ profileId }: { profileId: string }) {
  const bootstrap = useBootstrap();
  const queryClient = useQueryClient();
  const { closeDialog, toast } = useUi();
  const [versions, setVersions] = useState<RuntimeProfileVersion[] | null>(null);
  const [error, setError] = useState('');
  const [busyRevision, setBusyRevision] = useState<number | null>(null);
  const profile = bootstrap.data?.runtimeProfiles.find((item) => item.id === profileId);

  async function load() {
    try {
      setVersions(await api<RuntimeProfileVersion[]>('GET', `/api/runtime-profiles/${profileId}/versions`));
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => { void load(); }, [profileId]);

  async function rollback(revision: number) {
    if (!window.confirm(`恢复到 v${revision}？这会生成一个新的版本，不会改写历史。`)) return;
    setBusyRevision(revision);
    const hadStoredKey = Boolean(profile?.credentials?.some((credential) => credential.kind === 'apiKey'));
    const hadStoredEnv = Boolean(profile?.credentials?.some((credential) => credential.kind.startsWith('env:')));
    try {
      const restored = await api<RuntimeProfile>('POST', `/api/runtime-profiles/${profileId}/rollback`, { revision });
      await queryClient.invalidateQueries();
      await load();
      const keyCleared = hadStoredKey && !restored.credentials.some((credential) => credential.kind === 'apiKey');
      const envCleared = hadStoredEnv && !restored.credentials.some((credential) => credential.kind.startsWith('env:'));
      toast(`已经将 v${revision} 的内容恢复为当前配置，并生成新版本 v${restored.revision}。${keyCleared ? '接口地址已变化，旧的本机 API Key 已清除。' : ''}${envCleared ? 'CLI 程序已变化，旧的本机环境变量已清除。' : ''}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyRevision(null);
    }
  }

  return (
    <Modal title={`${profile?.name || 'Agent 配置'} · 版本历史`} eyebrow="PROFILE HISTORY" description="每次创建、修改或启停都会留下快照。恢复旧版本会追加一个新版本，不会删除已有的历史。本机凭据（API Key、CLI 环境变量）独立加密保存，不随历史查看或恢复。" onClose={closeDialog} width="md">
      {error ? <FormError message={error} /> : null}
      {!versions ? <p className="modal-loading">正在读取版本历史…</p> : (
        <div className="profile-history-list">
          {versions.map((version) => (
            <article key={version.revision} className={`profile-history-item ${version.revision === profile?.revision ? 'is-current' : ''}`}>
              <div className="profile-history-head">
                <strong>v{version.revision}</strong>
                {version.revision === profile?.revision ? <span>当前</span> : null}
                <time dateTime={version.createdAt}>{new Date(version.createdAt).toLocaleString('zh-CN')}</time>
              </div>
              <p>{version.name} · {version.adapterId}{version.model ? ` · ${version.model}` : ''} · {version.enabled ? '已启用' : '已停用'}</p>
              {profileSettingsSummary(version.settings) ? <p className="profile-history-settings">{profileSettingsSummary(version.settings)}</p> : null}
              {version.revision === profile?.revision ? (
                <span className="profile-history-current">已是当前版本</span>
              ) : (
                <button type="button" className="btn btn-quiet" disabled={busyRevision !== null} onClick={() => void rollback(version.revision)}>
                  {busyRevision === version.revision ? <LoaderCircle size={14} className="spin" /> : null} 恢复到此版本
                </button>
              )}
            </article>
          ))}
        </div>
      )}
      <div className="modal-actions"><button type="button" className="btn btn-quiet" onClick={closeDialog}>关闭</button></div>
    </Modal>
  );
}

function RuntimeProfileCredentialDialog({ profileId }: { profileId: string }) {
  const bootstrap = useBootstrap();
  const queryClient = useQueryClient();
  const { closeDialog, toast } = useUi();
  const profile = bootstrap.data?.runtimeProfiles.find((item) => item.id === profileId);
  const saved = profile?.credentials?.find((credential) => credential.kind === 'apiKey');
  const savedEnv = (profile?.credentials ?? []).filter((credential) => credential.kind.startsWith('env:'));
  const adapter = bootstrap.data?.runtimes.find((item) => item.id === profile?.adapterId);
  const [apiKey, setApiKey] = useState('');
  const [envName, setEnvName] = useState('');
  const [envValue, setEnvValue] = useState('');
  const { pending, error, run } = useSubmit();

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!apiKey.trim()) return;
    await run(async () => {
      await api('PUT', `/api/runtime-profiles/${profileId}/credentials/apiKey`, { value: apiKey });
      await queryClient.invalidateQueries();
      setApiKey('');
      closeDialog();
      toast(`已为「${profile?.name || 'Agent 配置'}」加密保存 API Key，后续运行和测试连接会优先使用它。`);
    });
  }

  async function handleClear() {
    if (!window.confirm('清除已保存的 API Key？如果配置了环境变量，之后会回退使用环境变量。')) return;
    await run(async () => {
      await api('DELETE', `/api/runtime-profiles/${profileId}/credentials/apiKey`);
      await queryClient.invalidateQueries();
      closeDialog();
      toast(`已清除「${profile?.name || 'Agent 配置'}」保存的本机 API Key。`);
    });
  }

  async function handleSaveEnv(event: FormEvent) {
    event.preventDefault();
    if (!envName.trim() || !envValue.trim()) return;
    await run(async () => {
      const kind = `env:${envName.trim()}`;
      await api('PUT', `/api/runtime-profiles/${profileId}/credentials/${encodeURIComponent(kind)}`, { value: envValue });
      await queryClient.invalidateQueries();
      setEnvName('');
      setEnvValue('');
      toast(`已为「${profile?.name || 'Agent 配置'}」加密保存环境变量 ${kind.slice(4)}，下一轮 CLI 启动时会注入。`);
    });
  }

  async function handleDeleteEnv(kind: string) {
    const name = kind.slice(4);
    if (!window.confirm(`删除环境变量 ${name}？之后 CLI 启动时不会再注入这个变量。`)) return;
    await run(async () => {
      await api('DELETE', `/api/runtime-profiles/${profileId}/credentials/${encodeURIComponent(kind)}`);
      await queryClient.invalidateQueries();
      toast(`已删除「${profile?.name || 'Agent 配置'}」的环境变量 ${name}。`);
    });
  }

  if (!profile) {
    return (
      <Modal title="本机凭据" onClose={closeDialog} width="sm">
        <p className="modal-loading">正在打开凭据…</p>
      </Modal>
    );
  }

  if (profile.adapterId === 'cli-stdio' || profile.adapterId === 'acp-stdio' || adapter?.plugin) {
    return (
      <Modal
        title={`${profile.name} · 环境变量`}
        eyebrow="LOCAL ENVIRONMENT"
        description={`${profile.adapterId === 'acp-stdio' ? 'ACP Agent' : adapter?.plugin ? '外部适配器' : 'CLI'} 启动时会注入这里保存的变量，由系统安全存储加密保存。它们不会进入配置版本、运行快照或任务日志；OAH_ 前缀由林地保留。`}
        onClose={closeDialog}
        width="sm"
      >
        <div className="form-stack">
          {savedEnv.length > 0 ? (
            <div className="credential-env-list">
              {savedEnv.map((credential) => {
                const name = credential.kind.slice(4);
                return (
                  <div key={credential.kind} className="credential-env-item">
                    <div>
                      <code>{name}</code>
                      <small>更新于 {new Date(credential.updatedAt).toLocaleString('zh-CN')}</small>
                    </div>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`删除环境变量 ${name}`}
                      disabled={pending}
                      onClick={() => void handleDeleteEnv(credential.kind)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="form-callout form-callout-quiet">
              <ShieldCheck size={18} />
              <p><strong>尚未保存本机环境变量</strong><br />运行时仍会继承启动林地的环境，但只有这里保存的变量才会以加密形式随配置管理。</p>
            </div>
          )}
          <form id="cli-env-credential-form" className="form-stack" onSubmit={handleSaveEnv}>
            <label className="field">
              <span className="field-label">变量名</span>
              <input
                className="field-input"
                value={envName}
                onChange={(event) => setEnvName(event.target.value)}
                placeholder="例如：OPENAI_API_KEY"
                required
                pattern="[A-Za-z_][A-Za-z0-9_]*"
                autoComplete="off"
                spellCheck={false}
                autoFocus
              />
              <span className="field-hint">仅限字母、数字、下划线，不能以数字开头；OAH_ 前缀由林地保留。</span>
            </label>
            <label className="field">
              <span className="field-label">变量值</span>
              <input
                className="field-input"
                type="password"
                value={envValue}
                onChange={(event) => setEnvValue(event.target.value)}
                placeholder="输入变量值"
                autoComplete="new-password"
                spellCheck={false}
                maxLength={8192}
                required
              />
              <span className="field-hint">同名变量会替换旧值。更换可执行程序、外部适配器或其扩展设置时，旧的本机环境变量会自动清除。</span>
            </label>
            <FormError message={error} />
          </form>
          <div className="modal-actions">
            <button type="button" className="btn btn-quiet" onClick={closeDialog}>关闭</button>
            <button type="submit" form="cli-env-credential-form" className="btn btn-primary" disabled={pending || !envName.trim() || !envValue.trim()}>
              {pending ? <LoaderCircle size={16} className="spin" /> : <ShieldCheck size={16} />} 加密保存环境变量
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  if (profile.adapterId !== 'http-chat') {
    return (
      <Modal title={`${profile.name} · 本机 API Key`} onClose={closeDialog} width="sm">
        <FormError message="这份配置不支持保存本机凭据。" />
        <div className="modal-actions"><button type="button" className="btn btn-quiet" onClick={closeDialog}>关闭</button></div>
      </Modal>
    );
  }

  return (
    <Modal
      title={`${profile.name} · 本机 API Key`}
      eyebrow="LOCAL CREDENTIAL"
      description="API Key 由系统安全存储加密（桌面版 Electron safeStorage，Web 版 Windows DPAPI）。它不会进入配置版本历史、运行快照或任务日志，但不能抵御以同一用户身份运行的恶意程序。"
      onClose={closeDialog}
      width="sm"
    >
      <form className="form-stack" onSubmit={handleSave}>
        {saved ? (
          <div className="form-callout form-callout-quiet">
            <ShieldCheck size={18} />
            <p><strong>已加密保存</strong><br />更新于 {new Date(saved.updatedAt).toLocaleString('zh-CN')}。已保存的 Key 优先于配置里的环境变量。</p>
          </div>
        ) : (
          <div className="form-callout form-callout-quiet">
            <ShieldCheck size={18} />
            <p><strong>尚未保存本机 Key</strong><br />{profile.settings.apiKeyEnv ? `当前会回退使用环境变量 ${profile.settings.apiKeyEnv}。` : '如果目标服务不需要认证，也可以不保存。'}</p>
          </div>
        )}
        <label className="field">
          <span className="field-label">API Key</span>
          <input
            className="field-input"
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={saved ? '输入新的 API Key 以替换旧 Key' : '输入 API Key'}
            autoComplete="new-password"
            spellCheck={false}
            maxLength={8192}
            autoFocus
          />
          <span className="field-hint">只保存在本机，不会显示在配置、版本历史或界面卡片中。若接口地址或运行方式改变，旧 Key 会自动清除。</span>
        </label>
        <FormError message={error} />
        <div className="modal-actions">
          {saved ? (
            <button type="button" className="btn btn-danger" disabled={pending} onClick={() => void handleClear()}>
              <Trash2 size={15} /> 清除已保存的 Key
            </button>
          ) : null}
          <button type="button" className="btn btn-quiet" onClick={closeDialog}>取消</button>
          <button type="submit" className="btn btn-primary" disabled={pending || !apiKey.trim()}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <ShieldCheck size={16} />}
            {saved ? '替换并加密保存' : '加密保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RuntimeProfileImportDialog() {
  const bootstrap = useBootstrap();
  const queryClient = useQueryClient();
  const { closeDialog, toast } = useUi();
  const [text, setText] = useState('');
  const { pending, error, setError, run } = useSubmit();
  const runtimes = bootstrap.data?.runtimes ?? [];

  let preview: { name: string; adapterId: string; model: string | null } | null = null;
  let parseError = '';
  if (text.trim()) {
    try {
      const raw = JSON.parse(text);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('模板必须是一个 JSON 对象。');
      const allowed = ['format', 'version', 'name', 'adapterId', 'model'];
      const extra = Object.keys(raw).filter((key) => !allowed.includes(key));
      if (extra.length > 0) throw new Error(`模板包含不支持的字段：${extra.join('、')}。本机连接、扩展设置和凭据不能通过模板导入。`);
      if (raw.format !== 'woodland-agent-profile' || raw.version !== 1) throw new Error('模板格式或版本不受支持。');
      if (typeof raw.name !== 'string' || !raw.name.trim()) throw new Error('模板需要配置名称。');
      if (typeof raw.adapterId !== 'string' || !raw.adapterId.trim()) throw new Error('模板需要运行方式。');
      if (raw.model !== undefined && raw.model !== null && typeof raw.model !== 'string') throw new Error('模板里的 model 必须是字符串或 null。');
      preview = { name: raw.name.trim(), adapterId: raw.adapterId.trim(), model: typeof raw.model === 'string' ? raw.model.trim() || null : null };
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!preview || parseError) return;
    await run(async () => {
      const raw = JSON.parse(text);
      await api('POST', '/api/runtime-profile-templates/import', raw);
      await queryClient.invalidateQueries();
      closeDialog();
      toast(`已导入模板「${preview!.name}」，生成新的停用配置；请补齐本机连接和凭据后再启用。`);
    });
  }

  const adapterLabel = preview ? runtimes.find((runtime) => runtime.id === preview!.adapterId)?.label || preview.adapterId : '';

  return (
    <Modal
      title="导入配置模板"
      eyebrow="IMPORT PROFILE TEMPLATE"
      description="模板只承载可分享的名称、运行方式和模型。导入会生成新 ID 并保持停用；本机命令、接口、扩展设置和凭据需要重新补齐。"
      onClose={closeDialog}
      width="md"
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        <label className="field">
          <span className="field-label">模板 JSON</span>
          <textarea
            className="field-textarea"
            value={text}
            onChange={(event) => { setText(event.target.value); setError(''); }}
            rows={10}
            spellCheck={false}
            placeholder={'{\n  "format": "woodland-agent-profile",\n  "version": 1,\n  "name": "我的配置",\n  "adapterId": "dsh",\n  "model": "deepseek-flash"\n}'}
            autoFocus
          />
        </label>
        {preview ? (
          <div className="form-callout form-callout-quiet">
            <ShieldCheck size={18} />
            <p><strong>{preview.name}</strong><br />{adapterLabel}{preview.model ? ` · ${preview.model}` : ''} · 新 ID · 导入后停用</p>
          </div>
        ) : null}
        {parseError ? <FormError message={parseError} /> : null}
        <FormError message={error} />
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={closeDialog}>取消</button>
          <button type="submit" className="btn btn-primary" disabled={pending || !preview || Boolean(parseError)}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <ShieldCheck size={16} />} 导入为停用配置
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------ runtime picker ----------------------------- */

function RuntimePicker({
  runtimes,
  value,
  onChange,
}: {
  runtimes: RuntimeInfo[];
  value: RuntimeId;
  onChange: (id: RuntimeId) => void;
}) {
  return (
    <div className="runtime-grid" role="group" aria-label="工作方式">
      {runtimes.filter((runtime) => !runtime.profileOnly && runtime.id !== 'cli-stdio' && runtime.id !== 'http-chat').map((runtime) => {
        const selected = runtime.id === value;
        return (
          <button
            type="button"
            key={runtime.id}
            className={`runtime-option ${selected ? 'is-selected' : ''}`}
            aria-pressed={selected}
            disabled={!runtime.available}
            onClick={() => onChange(runtime.id)}
          >
            <span className="runtime-radio" aria-hidden="true">{selected ? <Check size={12} /> : null}</span>
            <span className="runtime-copy">
              <span className="runtime-title-row">
                <strong>{runtime.label}</strong>
                <span className={`runtime-status ${runtime.available ? 'is-ready' : ''}`}>
                  {runtime.statusLabel}
                </span>
              </span>
              <span className="runtime-detail">{runtime.detail}</span>
              <span className="runtime-description">{runtime.description}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function effectiveModel(runtime: RuntimeInfo | undefined, model: string): string | null {
  if (!runtime?.supportsModel) return null;
  if (runtime.modelOptions?.length) {
    if (runtime.modelOptions.some((option) => option.id === model)) return model;
    return runtime.defaultModel || runtime.modelOptions[0].id;
  }
  return model.trim() || null;
}

function ModelField({
  runtime,
  value,
  onChange,
}: {
  runtime: RuntimeInfo | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  const options = runtime?.modelOptions ?? [];
  const hasOptions = options.length > 0;
  const selected = hasOptions
    ? options.some((option) => option.id === value)
      ? value
      : runtime?.defaultModel || options[0].id
    : value;
  const selectedLabel = options.find((option) => option.id === selected)?.label;
  return (
    <label className="field">
      <span className="field-label">模型 {hasOptions ? null : <em>选填</em>}</span>
      {hasOptions ? (
        <select
          className="field-input"
          value={selected}
          onChange={(event) => onChange(event.target.value)}
          disabled={!runtime?.supportsModel}
        >
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          className="field-input"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={runtime?.supportsModel ? '留空使用默认模型' : '这种工作方式不需要填写'}
          disabled={!runtime?.supportsModel}
          maxLength={100}
          spellCheck={false}
        />
      )}
      <span className="field-hint">
        {hasOptions
          ? `${selectedLabel || selected} · 模型 ID：${selected}。之后可以在“调整工牌”里更换。`
          : '之后可以在“调整工牌”里更换。'}
      </span>
    </label>
  );
}

/* ---------------------------------- hire ----------------------------------- */

function HireDialog({ initialRoleId, initialRuntimeId, initialProfileId, invite = false }: { initialRoleId?: string; initialRuntimeId?: RuntimeId; initialProfileId?: string; invite?: boolean }) {
  const bootstrap = useBootstrap();
  const { currentProjectId, closeDialog, toast } = useUi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const roles = useMemo(() => {
    const list = bootstrap.data?.roles ?? [];
    return [...list].sort((a, b) => {
      if (a.isBuiltin !== b.isBuiltin) return a.isBuiltin ? -1 : 1;
      return roleOrder(a) - roleOrder(b) || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });
  }, [bootstrap.data?.roles]);

  const [roleId, setRoleId] = useState(
    () => initialRoleId || roles.find((r) => r.id === 'beaver')?.id || roles[0]?.id || '',
  );
  const [name, setName] = useState('');
  const [runtime, setRuntime] = useState<RuntimeId>(initialRuntimeId || 'dsh');
  const [model, setModel] = useState('');
  const [runtimes, setRuntimes] = useState<RuntimeInfo[]>(() => bootstrap.data?.runtimes ?? []);
  const [probing, setProbing] = useState(false);
  const { pending, error, run } = useSubmit();
  const project = bootstrap.data?.projects.find((p) => p.id === currentProjectId);
  const role = roles.find((r) => r.id === roleId) || roles[0];
  const species = role ? SPECIES[role.species] : null;
  const selectedProfile = initialProfileId ? bootstrap.data?.runtimeProfiles.find((profile) => profile.id === initialProfileId) : undefined;
  const effectiveRuntime = selectedProfile?.adapterId ?? runtime;
  const chosenRuntime = runtimes.find((r) => r.id === effectiveRuntime);

  useEffect(() => {
    if (runtimes.length === 0 && bootstrap.data?.runtimes) setRuntimes(bootstrap.data.runtimes);
  }, [bootstrap.data?.runtimes, runtimes.length]);

  useEffect(() => {
    if (!runtimes.length) return;
    const currentOk = runtimes.find((r) => r.id === runtime)?.available;
    if (currentOk) return;
    const preferred =
      runtimes.find((r) => r.id === 'dsh' && r.available) ||
      runtimes.find((r) => r.id === 'claude' && r.available) ||
      runtimes.find((r) => r.available);
    if (preferred) setRuntime(preferred.id);
  }, [runtimes, runtime]);

  async function handleRefresh() {
    setProbing(true);
    try {
      const fresh = await refreshRuntimes();
      setRuntimes(fresh);
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setProbing(false);
    }
  }

  function handleRuntimeChange(next: RuntimeId) {
    if (next !== runtime) setModel('');
    setRuntime(next);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!project || !role) return;
    await run(async () => {
      const agent: any = await api('POST', `/api/projects/${project.id}/agents`, {
        roleId: role.id,
        name: name.trim(),
        ...(selectedProfile
          ? { profileId: selectedProfile.id }
          : { runtime, model: effectiveModel(chosenRuntime, model) }),
      });
      await queryClient.invalidateQueries();
      closeDialog();
      toast(invite ? `已邀请 ${species?.callName} · ${agent.name} 加入群聊。` : `${species?.callName} · ${agent.name} 加入了林地。`);
      navigate(invite ? '/group' : `/colleagues/${agent.id}`);
    });
  }

  if (!bootstrap.data || !role || !species) {
    return (
      <Modal title={invite ? '邀请新成员进群' : '招募一位新同事'} onClose={closeDialog} width="lg">
        <p className="modal-loading">正在翻岗位图鉴…</p>
      </Modal>
    );
  }

  return (
    <Modal
      title={invite ? '邀请新成员进群' : '招募一位同事'}
      eyebrow={invite ? 'INVITE TO GROUP' : 'A NEW COLLEAGUE'}
      description={invite
        ? `邀请一位新成员加入「${project?.name || '这个群'}」，和大家一起协作。先选一种天性，再决定它以怎样的方式工作；名字和工牌以后都能再改。`
        : '先选一种天性，再决定它以怎样的方式工作。名字和工牌以后都能再改。'}
      onClose={closeDialog}
      width="lg"
      accent={species.accent}
    >
      {!project ? (
        <div className="form-error">还没有栖息地。先关掉这里，连接一个 Git 仓库，再把同事请进来。</div>
      ) : null}
      <form className="form-stack hire-form" onSubmit={handleSubmit}>
        <div className="field">
          <span className="field-label">从图鉴里选一位</span>
          <div className="role-picker" role="group" aria-label="岗位">
            {roles.map((r) => {
              const meta = SPECIES[r.species];
              const active = r.id === roleId;
              return (
                <button
                  type="button"
                  key={r.id}
                  className={`role-pick ${active ? 'is-selected' : ''}`}
                  aria-pressed={active}
                  onClick={() => setRoleId(r.id)}
                  style={{ '--pick-accent': meta.accent, '--pick-soft': meta.soft } as React.CSSProperties}
                >
                  <AnimalPortrait species={r.species} size={38} decorative />
                  <span>
                    <strong>{meta.callName}</strong>
                    <small>{r.title}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="hire-role-preview">
          <AnimalPortrait species={role.species} size={78} decorative />
          <div>
            <strong>{species.callName} · {role.title}</strong>
            <p>“{role.tagline}”</p>
            <small>{role.mission}</small>
          </div>
        </div>

        <div className="form-two-col">
          <label className="field">
            <span className="field-label">{invite ? '它在群里叫什么' : '给它起个名字'}</span>
            <input
              className="field-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={`比如「${NAME_IDEAS[role.species]}」`}
              required
              maxLength={24}
            />
            <span className="field-hint">名字是它的个体称呼；物种“{species.callName}”代表它的岗位天性。</span>
          </label>
          {selectedProfile ? null : <ModelField runtime={chosenRuntime} value={model} onChange={setModel} />}
        </div>

        {selectedProfile ? (
          <div className="form-callout">
            <Sparkles size={18} />
            <p><strong>使用 Agent 配置「{selectedProfile.name}」</strong><br />{chosenRuntime?.label || selectedProfile.adapterId}{selectedProfile.model ? ` · ${selectedProfile.model}` : ''}。这次招募会直接绑定这份配置。</p>
          </div>
        ) : (
          <div className="field">
          <div className="field-label-row">
            <span className="field-label">它怎样工作</span>
            <button type="button" className="text-button text-button-small" onClick={handleRefresh} disabled={probing}>
              <RefreshCw size={13} className={probing ? 'spin' : ''} /> {probing ? '正在探测…' : '重新探测'}
            </button>
          </div>
          <RuntimePicker runtimes={runtimes} value={runtime} onChange={handleRuntimeChange} />
          <span className="field-hint">这里只列出这台机器上真实可用的方式。未登录或未安装的选项会变灰。</span>
          </div>
        )}

        <PermissionRiskPanel groups={[{ items: permissionRisks(role, effectiveRuntime) }]} />

        <FormError message={error} />
        <div className="modal-actions modal-actions-split">
          <span className="modal-actions-note">
            <Sparkles size={14} /> {invite ? '加入后会出现在群成员里，你可以直接用 @ 找它。' : <>加入后会进入 <strong>{project?.name || '当前栖息地'}</strong>，你可以马上给它安排一件事。</>}
          </span>
          <div className="modal-actions-buttons">
            <button type="button" className="btn btn-quiet" onClick={closeDialog}>下次再说</button>
            <button type="submit" className="btn btn-primary" disabled={pending || !project}>
              {pending ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
              {invite ? '邀请进群' : '欢迎加入林地'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------------------------- tasks ---------------------------------- */

const PRIORITY_OPTIONS = [
  { value: 'high', label: '要紧', hint: '先把它做好' },
  { value: 'normal', label: '寻常', hint: '按部就班来' },
  { value: 'low', label: '从容', hint: '有空再慢慢做' },
] as const;

function TaskDialog({ initialAssigneeId }: { initialAssigneeId?: string }) {
  const bootstrap = useBootstrap();
  const { currentProjectId, closeDialog, toast } = useUi();
  const bundle = useProjectBundle(currentProjectId);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [acceptance, setAcceptance] = useState('');
  const [assigneeId, setAssigneeId] = useState<string | null>(initialAssigneeId || null);
  const [priority, setPriority] = useState<'low' | 'normal' | 'high'>('normal');
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const { pending, error, run } = useSubmit();
  const agents = (bundle.data?.agents ?? []).filter((agent) => !agent.retiredAt);
  const roles = bootstrap.data?.roles ?? [];
  const project = bootstrap.data?.projects.find((p) => p.id === currentProjectId);
  const dependencyOptions = (bundle.data?.tasks ?? []).filter((candidate) => candidate.status !== 'done');

  useEffect(() => {
    if (initialAssigneeId && agents.some((a) => a.id === initialAssigneeId)) setAssigneeId(initialAssigneeId);
  }, [initialAssigneeId, agents]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!currentProjectId) return;
    await run(async () => {
      const task: Task = await api('POST', `/api/projects/${currentProjectId}/tasks`, {
        title: title.trim(),
        brief: brief.trim(),
        acceptance: acceptance.trim(),
        assigneeAgentId: assigneeId,
        priority,
        dependsOn,
      });
      await queryClient.invalidateQueries();
      closeDialog();
      toast(`${task.code} 已经挂上任务板。`);
      navigate(`/tasks/${task.id}`);
    });
  }

  return (
    <Modal
      title="安排一项新任务"
      eyebrow="A NEW ASSIGNMENT"
      description="把想要的结果写清楚，再交给一位合适的同事。它会得到自己的独立工作区。"
      onClose={closeDialog}
      width="lg"
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        <label className="field">
          <span className="field-label">要做什么</span>
          <input
            className="field-input field-input-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：给林间便签加上按标签筛选"
            required
            maxLength={100}
          />
        </label>
        <div className="form-two-col form-two-col-wide">
          <label className="field">
            <span className="field-label">任务说明</span>
            <textarea
              className="field-textarea"
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="背景、范围、在哪儿停下……写下同事需要知道的上下文。"
              rows={6}
            />
            <span className="field-hint">用平常的话写就好，不必写成规格书。</span>
          </label>
          <label className="field">
            <span className="field-label">验收标准</span>
            <textarea
              className="field-textarea"
              value={acceptance}
              onChange={(e) => setAcceptance(e.target.value)}
              placeholder="满足哪些条件，才算把这件事做好？每行写一条也很好。"
              rows={6}
            />
            <span className="field-hint">写清楚“怎么算完成”，将来验收会轻松很多。</span>
          </label>
        </div>

        <div className="field">
          <span className="field-label">交给谁</span>
          {agents.length === 0 ? (
            <div className="form-callout form-callout-quiet">
              <p>林地还没有同事。你可以先把任务挂上任务板，之后再为它指定一位同事。</p>
            </div>
          ) : (
            <div className="assignee-picker" role="group" aria-label="负责人">
              <button
                type="button"
                className={`assignee-pick assignee-pick-none ${assigneeId === null ? 'is-selected' : ''}`}
                aria-pressed={assigneeId === null}
                onClick={() => setAssigneeId(null)}
              >
                <span className="assignee-pick-empty">?</span>
                <span><strong>暂不指定</strong><small>先放上任务板</small></span>
              </button>
              {agents.map((agent) => {
                const role = roles.find((r) => r.id === agent.roleId);
                if (!role) return null;
                const meta = SPECIES[role.species];
                const active = assigneeId === agent.id;
                return (
                  <button
                    type="button"
                    key={agent.id}
                    className={`assignee-pick ${active ? 'is-selected' : ''}`}
                    aria-pressed={active}
                    onClick={() => setAssigneeId(agent.id)}
                  >
                    <AnimalPortrait species={role.species} size={36} decorative />
                    <span><strong>{agent.name}</strong><small>{meta.callName} · {role.title}</small></span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="field">
          <span className="field-label">急缓</span>
          <div className="priority-picker" role="group" aria-label="急缓">
            {PRIORITY_OPTIONS.map((option) => (
              <button
                type="button"
                key={option.value}
                className={`priority-option ${priority === option.value ? 'is-selected' : ''}`}
                aria-pressed={priority === option.value}
                onClick={() => setPriority(option.value)}
              >
                <strong>{option.label}</strong>
                <small>{option.hint}</small>
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">前置任务 <em>选填</em></span>
          {dependencyOptions.length > 0 ? (
            <div className="dependency-picker" role="group" aria-label="前置任务">
              {dependencyOptions.map((candidate) => {
                const selected = dependsOn.includes(candidate.id);
                return (
                  <button
                    type="button"
                    key={candidate.id}
                    className={`dependency-pick ${selected ? 'is-selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() =>
                      setDependsOn((current) =>
                        current.includes(candidate.id) ? current.filter((id) => id !== candidate.id) : [...current, candidate.id],
                      )
                    }
                  >
                    <span className="dependency-pick-check">{selected ? <Check size={12} /> : null}</span>
                    <span className="dependency-pick-code">{candidate.code}</span>
                    <span className="dependency-pick-title">{candidate.title}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="field-hint">目前没有未完成的任务可以作为前置。</span>
          )}
          <span className="field-hint">选中的任务全部完成并验收后，这位同事才可以开工。</span>
        </div>
        <FormError message={error} />
        <div className="modal-actions modal-actions-split">
          <span className="modal-actions-note">
            {project ? <>挂在 <strong>{project.name}</strong> 的任务板上{assigneeId ? '' : '，等一位合适的同事'}。</> : '还没有栖息地。'}
          </span>
          <div className="modal-actions-buttons">
            <button type="button" className="btn btn-quiet" onClick={closeDialog}>先不安排</button>
            <button type="submit" className="btn btn-primary" disabled={pending || !currentProjectId}>
              {pending ? <LoaderCircle size={16} className="spin" /> : <ArrowRight size={16} />}
              挂上任务板
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------- edit task -------------------------------- */

function EditTaskDialog({ taskId }: { taskId: string }) {
  const bootstrap = useBootstrap();
  const detailQuery = useTaskDetail(taskId);
  const { currentProjectId, closeDialog, toast } = useUi();
  const bundle = useProjectBundle(currentProjectId);
  const queryClient = useQueryClient();
  const { pending, error, run } = useSubmit();
  const task = detailQuery.data?.task;
  const agents = (bundle.data?.agents ?? []).filter((agent) => !agent.retiredAt);
  const roles = bootstrap.data?.roles ?? [];
  const [initialized, setInitialized] = useState(Boolean(task));
  const [title, setTitle] = useState(task?.title ?? '');
  const [brief, setBrief] = useState(task?.brief ?? '');
  const [acceptance, setAcceptance] = useState(task?.acceptance ?? '');
  const [assigneeId, setAssigneeId] = useState<string | null>(task?.assigneeAgentId ?? null);
  const [priority, setPriority] = useState<'low' | 'normal' | 'high'>(task?.priority ?? 'normal');
  const [dependsOn, setDependsOn] = useState<string[]>(task?.dependsOn ?? []);

  useEffect(() => {
    if (!task || initialized) return;
    setTitle(task.title);
    setBrief(task.brief);
    setAcceptance(task.acceptance);
    setAssigneeId(task.assigneeAgentId);
    setPriority(task.priority);
    setDependsOn(task.dependsOn);
    setInitialized(true);
  }, [task, initialized]);

  if (detailQuery.isLoading) {
    return (
      <Modal title="编辑任务" eyebrow="REVISE THE BRIEF" description="正在读取任务说明…" onClose={closeDialog} width="lg">
        <div className="form-callout form-callout-quiet"><p><LoaderCircle size={16} className="spin" /> 正在翻出这张委托书…</p></div>
      </Modal>
    );
  }
  if (detailQuery.isError || !task) {
    return (
      <Modal title="编辑任务" eyebrow="REVISE THE BRIEF" description="这项任务可能已经被收走了。" onClose={closeDialog} width="lg">
        <div className="form-callout form-callout-quiet"><p>没有找到这项任务，可能链接已经过期。</p></div>
        <div className="modal-actions"><button type="button" className="btn btn-quiet" onClick={closeDialog}>关闭</button></div>
      </Modal>
    );
  }

  const editable = !task.archivedAt && task.status !== 'in_progress';
  const canReassign = editable && (task.status === 'todo' || task.status === 'blocked');
  const allTasks = [...(bundle.data?.tasks ?? []), ...(bundle.data?.archivedTasks ?? [])];
  const dependencyOptions = allTasks.filter(
    (candidate) => candidate.id !== task.id && (candidate.status !== 'done' || dependsOn.includes(candidate.id)),
  );

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!task || !editable) return;
    await run(async () => {
      const payload: Record<string, unknown> = {
        title: title.trim(),
        brief: brief.trim(),
        acceptance: acceptance.trim(),
        priority,
        dependsOn,
      };
      if (canReassign) payload.assigneeAgentId = assigneeId;
      await api('PATCH', `/api/tasks/${task.id}`, payload);
      await queryClient.invalidateQueries();
      closeDialog();
      toast(`「${task.code}」的委托书已经更新。`);
    });
  }

  return (
    <Modal
      title={`编辑任务 · ${task.code}`}
      eyebrow="REVISE THE BRIEF"
      description="开工前可以把目标、验收标准、急缓、负责人和前置任务调整清楚。已经开工或已经验收的历史不会被改写。"
      onClose={closeDialog}
      width="lg"
    >
      {!editable ? (
        <div className="form-stack">
          <div className="form-callout form-callout-quiet">
            <p>{task.archivedAt ? '这项任务已经归档；请先在归档页恢复，再修改委托书。' : '这一轮工作还在进行，等同事忙完或叫停后再修改任务说明。'}</p>
          </div>
          <div className="modal-actions"><button type="button" className="btn btn-quiet" onClick={closeDialog}>知道了</button></div>
        </div>
      ) : (
        <form className="form-stack" onSubmit={handleSubmit}>
          <label className="field">
            <span className="field-label">要做什么</span>
            <input className="field-input field-input-title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={100} />
          </label>
          <div className="form-two-col form-two-col-wide">
            <label className="field">
              <span className="field-label">任务说明</span>
              <textarea className="field-textarea" value={brief} onChange={(e) => setBrief(e.target.value)} rows={6} />
            </label>
            <label className="field">
              <span className="field-label">验收标准</span>
              <textarea className="field-textarea" value={acceptance} onChange={(e) => setAcceptance(e.target.value)} rows={6} />
            </label>
          </div>
          <div className="field">
            <span className="field-label">交给谁</span>
            {canReassign ? (
              agents.length === 0 ? (
                <div className="form-callout form-callout-quiet"><p>林地还没有同事，可以先保存任务说明，之后再指派负责人。</p></div>
              ) : (
                <div className="assignee-picker" role="group" aria-label="负责人">
                  <button
                    type="button"
                    className={`assignee-pick assignee-pick-none ${assigneeId === null ? 'is-selected' : ''}`}
                    aria-pressed={assigneeId === null}
                    onClick={() => setAssigneeId(null)}
                  >
                    <span className="assignee-pick-empty">?</span>
                    <span><strong>暂不指定</strong><small>先更新说明</small></span>
                  </button>
                  {agents.map((agent) => {
                    const role = roles.find((r) => r.id === agent.roleId);
                    if (!role) return null;
                    const meta = SPECIES[role.species];
                    const active = assigneeId === agent.id;
                    return (
                      <button
                        type="button"
                        key={agent.id}
                        className={`assignee-pick ${active ? 'is-selected' : ''}`}
                        aria-pressed={active}
                        onClick={() => setAssigneeId(agent.id)}
                      >
                        <AnimalPortrait species={role.species} size={36} decorative />
                        <span><strong>{agent.name}</strong><small>{meta.callName} · {role.title}</small></span>
                      </button>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="form-callout form-callout-quiet"><p>已经有过交付的任务不能再换负责人；需要让其他人接着做，请新建一项任务。</p></div>
            )}
          </div>
          <div className="field">
            <span className="field-label">急缓</span>
            <div className="priority-picker" role="group" aria-label="急缓">
              {PRIORITY_OPTIONS.map((option) => (
                <button
                  type="button"
                  key={option.value}
                  className={`priority-option ${priority === option.value ? 'is-selected' : ''}`}
                  aria-pressed={priority === option.value}
                  onClick={() => setPriority(option.value)}
                >
                  <strong>{option.label}</strong>
                  <small>{option.hint}</small>
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">前置任务 <em>选填</em></span>
            {dependencyOptions.length > 0 ? (
              <div className="dependency-picker" role="group" aria-label="前置任务">
                {dependencyOptions.map((candidate) => {
                  const selected = dependsOn.includes(candidate.id);
                  return (
                    <button
                      type="button"
                      key={candidate.id}
                      className={`dependency-pick ${selected ? 'is-selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => setDependsOn((current) => (selected ? current.filter((id) => id !== candidate.id) : [...current, candidate.id]))}
                    >
                      <span className="dependency-pick-check">{selected ? <Check size={12} /> : null}</span>
                      <span className="dependency-pick-code">{candidate.code}</span>
                      <span className="dependency-pick-title">{candidate.title}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <span className="field-hint">目前没有可以作为前置的任务；已完成的任务也可以保留在这里。</span>
            )}
            <span className="field-hint">改完前置关系后，服务端会检查循环依赖；已经完成的任务不会阻止开工。</span>
          </div>
          <FormError message={error} />
          <div className="modal-actions">
            <button type="button" className="btn btn-quiet" onClick={closeDialog}>不改了</button>
            <button type="submit" className="btn btn-primary" disabled={pending || !title.trim()}>
              {pending ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
              保存委托书
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/* ---------------------------------- roles ---------------------------------- */

function RoleDialog({ roleId }: { roleId?: string }) {
  const bootstrap = useBootstrap();
  const { closeDialog, toast } = useUi();
  const queryClient = useQueryClient();
  const existing = roleId ? bootstrap.data?.roles.find((r) => r.id === roleId) : undefined;
  const editing = Boolean(existing);
  const [species, setSpecies] = useState<SpeciesId>(existing?.species ?? 'beaver');
  const [title, setTitle] = useState(existing?.title ?? '');
  const [tagline, setTagline] = useState(existing?.tagline ?? '');
  const [mission, setMission] = useState(existing?.mission ?? '');
  const [deliverables, setDeliverables] = useState(existing?.deliverables ?? '');
  const [boundaries, setBoundaries] = useState(existing?.boundaries ?? '');
  const [prompt, setPrompt] = useState(existing?.prompt ?? '');
  const [allowedTools, setAllowedTools] = useState<ToolGroup[]>(() => (existing ? existing.allowedTools : defaultRolePolicy(species).allowedTools));
  const [sandboxMode, setSandboxMode] = useState<SandboxMode>(() => (existing ? existing.sandboxMode : defaultRolePolicy(species).sandboxMode));
  const { pending, error, run } = useSubmit();
  const meta = SPECIES[species];

  function speciesOption(id: SpeciesId) {
    return (
      <button
        key={id}
        type="button"
        className={`species-pick ${species === id ? 'is-selected' : ''}`}
        aria-pressed={species === id}
        onClick={() => {
          if (isSpeciesId(id)) {
            setSpecies(id);
            if (!editing) {
              const policy = defaultRolePolicy(id);
              setAllowedTools(policy.allowedTools);
              setSandboxMode(policy.sandboxMode);
            }
          }
        }}
        title={SPECIES[id].callName}
      >
        <AnimalPortrait species={id} size={32} decorative />
        <span>{SPECIES[id].callName}</span>
      </button>
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const payload = { title, tagline, mission, deliverables, boundaries, prompt, allowedTools, sandboxMode };
      if (editing && existing) {
        await api('PATCH', `/api/roles/${existing.id}`, payload);
        toast(`岗位「${meta.callName} · ${title}」的说明已经更新。`);
      } else {
        await api('POST', '/api/roles', { species, ...payload });
        toast(`新岗位「${meta.callName} · ${title}」写进了角色图鉴。`);
      }
      await queryClient.invalidateQueries();
      closeDialog();
    });
  }

  return (
    <Modal
      title={editing ? '编辑岗位说明' : '创造一个自定义岗位'}
      eyebrow={editing ? 'ROLE MAKER · 编辑' : 'ROLE MAKER · 新岗位'}
      description={
        editing
          ? '改的是这个岗位的职责、边界和交给 Agent 的工作方式；已经完成的历史记录不会变。'
          : '借用一种动物的天性，为它写一个属于自己的岗位。它会出现在角色图鉴里，也可以拿来招募同事。'
      }
      onClose={closeDialog}
      width="lg"
      accent={meta.accent}
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        <div className="role-dialog-species">
          <AnimalPortrait species={species} size={72} decorative />
          <div>
            <span className="field-label">物种天性</span>
            {editing ? (
              <p className="species-fixed">{meta.callName} <small>· {meta.latin} · 创建后不更换物种</small></p>
            ) : (
              <div className="species-picker" role="group" aria-label="物种天性">
                {BUILTIN_SPECIES_ORDER.map(speciesOption)}
                <span className="species-picker-note">扩展天性 · 暂无预置岗位</span>
                {EXTENDED_SPECIES_ORDER.map(speciesOption)}
              </div>
            )}
            <p className="field-hint">“{meta.fieldNote}”</p>
            {!editing && EXTENDED_SPECIES_ORDER.includes(species) ? (
              <p className="field-hint species-extension-hint">
                这是扩展天性：只有画像和天性笔记，还没有预置岗位使命。请在下面写下属于它的岗位说明；工具权限默认只读，可以在下方调整。
              </p>
            ) : null}
          </div>
        </div>

        <div className="form-two-col">
          <label className="field">
            <span className="field-label">岗位名称</span>
            <input
              className="field-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：前端工程师"
              required
              maxLength={40}
            />
          </label>
          <label className="field">
            <span className="field-label">一句岗位信条</span>
            <input
              className="field-input"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="它相信什么样的工作方式？"
              required
              maxLength={80}
            />
          </label>
        </div>

        <label className="field">
          <span className="field-label">岗位使命</span>
          <textarea
            className="field-textarea"
            value={mission}
            onChange={(e) => setMission(e.target.value)}
            rows={2}
            placeholder="它为什么存在？负责把什么变成什么？"
            required
          />
        </label>
        <div className="form-two-col">
          <label className="field">
            <span className="field-label">它会带来 <em>每行一项</em></span>
            <textarea
              className="field-textarea"
              value={deliverables}
              onChange={(e) => setDeliverables(e.target.value)}
              rows={4}
              placeholder={'可合并的代码改动\n变更说明与关键取舍\n运行过的检查与结果'}
              required
            />
          </label>
          <label className="field">
            <span className="field-label">它不会 <em>每行一条</em></span>
            <textarea
              className="field-textarea"
              value={boundaries}
              onChange={(e) => setBoundaries(e.target.value)}
              rows={4}
              placeholder={'只修改自己的任务工作区\n不推送、不合并主分支\n不为了测试通过而削弱测试'}
              required
            />
          </label>
        </div>
        <label className="field">
          <span className="field-label">工作手册 <em>交给 Agent 的完整角色说明</em></span>
          <textarea
            className="field-textarea field-textarea-code"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={7}
            placeholder="写清它怎样思考、怎样动手、最后如何汇报。这段会随角色卡和任务一起交给 Agent。"
            required
          />
          <span className="field-hint">提示词是意愿，权限是能力。角色说明会写进委托书；下面的工具白名单和文件沙箱由工作台在 DSH 启动时强制执行。</span>
        </label>
        <div className="role-policy">
          <div className="field">
            <span className="field-label">工具权限 <em>DSH 与 Claude Code 会按这份白名单限制工具</em></span>
            <div className="tool-policy-grid" role="group" aria-label="工具权限">
              {TOOL_GROUP_OPTIONS.map((option) => {
                const active = allowedTools.includes(option.value);
                return (
                  <button
                    type="button"
                    key={option.value}
                    className={`policy-option ${active ? 'is-selected' : ''}`}
                    aria-pressed={active}
                    onClick={() =>
                      setAllowedTools((current) =>
                        active ? current.filter((item) => item !== option.value) : [...current, option.value],
                      )
                    }
                  >
                    <span className="policy-check">{active ? <Check size={12} /> : null}</span>
                    <span><strong>{option.label}</strong><small>{option.hint}</small></span>
                  </button>
                );
              })}
            </div>
            <span className="field-hint">没有勾选的工具不会出现在 DSH 工具表里；Claude Code 也会按岗位白名单传入 --tools。Codex 暂不套用岗位白名单。具体的权限风险见下方体检。</span>
          </div>
          <div className="field">
            <span className="field-label">文件沙箱 <em>DSH 运行时的文件边界</em></span>
            <div className="sandbox-policy-picker" role="group" aria-label="文件沙箱">
              {SANDBOX_OPTIONS.map((option) => (
                <button
                  type="button"
                  key={option.value}
                  className={`policy-option ${sandboxMode === option.value ? 'is-selected' : ''}`}
                  aria-pressed={sandboxMode === option.value}
                  onClick={() => setSandboxMode(option.value)}
                >
                  <strong>{option.label}</strong>
                  <small>{option.hint}</small>
                </button>
              ))}
            </div>
            {sandboxMode === 'danger-full-access' ? (
              <div className="policy-warning"><p>{SANDBOX_WARNING}</p></div>
            ) : (
              <span className="field-hint">
                {sandboxMode === 'read-only'
                  ? '所有文件写入都会被拒绝；适合只读评审与调研。需要写文件或产出文档时，请选择「仅工作区」并勾选「改文件」。'
                  : '文件只能写在当前任务工作树内；需要子进程的测试请交给「受控测试」执行器，直接在沙箱里跑可能被 Windows 拒绝。'}
              </span>
            )}
          </div>
        </div>
        <PermissionRiskPanel
          groups={[
            { label: 'DSH', items: permissionRisks({ allowedTools, sandboxMode }, 'dsh') },
            { label: 'Claude Code', items: permissionRisks({ allowedTools, sandboxMode }, 'claude') },
          ]}
        />
        {editing ? (
          <div className="form-callout form-callout-quiet">
            <p>这个岗位已经招募过同事。修改会立即用于它们<strong>之后</strong>的新一轮工作，不会改写以前的交付记录。</p>
          </div>
        ) : null}
        <FormError message={error} />
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={closeDialog}>先不写了</button>
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
            {editing ? '把修改写回图鉴' : '把新岗位写进图鉴'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------- edit agent ------------------------------- */

function EditAgentDialog({ agentId }: { agentId: string }) {
  const detailQuery = useAgentDetail(agentId);
  const bootstrap = useBootstrap();
  const { closeDialog, toast } = useUi();
  const queryClient = useQueryClient();
  const [runtimes, setRuntimes] = useState<RuntimeInfo[]>(() => bootstrap.data?.runtimes ?? []);
  const [name, setName] = useState('');
  const [runtime, setRuntime] = useState<RuntimeId>('claude');
  const [model, setModel] = useState('');
  const [profileId, setProfileId] = useState('');
  const [initialized, setInitialized] = useState(false);
  const [probing, setProbing] = useState(false);
  const { pending, error, run } = useSubmit();

  useEffect(() => {
    if (!detailQuery.data || initialized) return;
    setName(detailQuery.data.agent.name);
    setRuntime(detailQuery.data.agent.runtime);
    setModel(detailQuery.data.agent.model || '');
    setProfileId(detailQuery.data.agent.defaultProfileId || '');
    setInitialized(true);
  }, [detailQuery.data, initialized]);
  useEffect(() => {
    if (runtimes.length === 0 && bootstrap.data?.runtimes) setRuntimes(bootstrap.data.runtimes);
  }, [bootstrap.data?.runtimes, runtimes.length]);

  if (detailQuery.isLoading || !detailQuery.data) {
    return (
      <Modal title="调整工牌" onClose={closeDialog} width="md">
        <p className="modal-loading">正在打开工牌…</p>
      </Modal>
    );
  }
  const { agent, role } = detailQuery.data;
  const species = SPECIES[role.species];
  const chosen = runtimes.find((r) => r.id === runtime);
  const profiles = bootstrap.data?.runtimeProfiles ?? [];
  const selectedProfile = profileId ? profiles.find((profile) => profile.id === profileId) : undefined;
  const isWorking = detailQuery.data.tasks.some((t) => t.status === 'in_progress');

  function handleRuntimeChange(next: RuntimeId) {
    if (next !== runtime) setModel('');
    setRuntime(next);
  }

  function handleProfileChange(next: string) {
    setProfileId(next);
    const profile = profiles.find((item) => item.id === next);
    if (profile) {
      setRuntime(profile.adapterId);
      setModel(profile.model || '');
    }
  }

  async function handleRefresh() {
    setProbing(true);
    try {
      setRuntimes(await refreshRuntimes());
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setProbing(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      await api('PATCH', `/api/agents/${agent.id}`, profileId
        ? { name: name.trim(), profileId }
        : { name: name.trim(), profileId: null, runtime, model: effectiveModel(chosen, model) });
      await queryClient.invalidateQueries();
      closeDialog();
      toast(`${name.trim()} 的工牌已经更新。`);
    });
  }

  return (
    <Modal
      title="调整工牌"
      eyebrow="COLLEAGUE BADGE"
      description="改的是名字和工作方式；它选择的物种与岗位不会变。"
      onClose={closeDialog}
      width="md"
      accent={species.accent}
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        <div className="edit-agent-preview">
          <AnimalPortrait species={role.species} size={64} decorative />
          <div>
            <strong>{species.callName} · {role.title}</strong>
            <small>{species.latin}</small>
          </div>
        </div>
        <label className="field">
          <span className="field-label">名字</span>
          <input className="field-input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={24} />
        </label>
        {profiles.length > 0 ? (
          <label className="field">
            <span className="field-label">Agent 配置</span>
            <select className="field-input" value={profileId} onChange={(event) => handleProfileChange(event.target.value)}>
              <option value="">不绑定配置（使用工作方式设置）</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>{profile.name}{profile.model ? ` · ${profile.model}` : ''}{profile.enabled ? '' : '（已停用）'}</option>
              ))}
            </select>
            <span className="field-hint">配置集中保存运行方式和模型；改配置后，下一轮开工自动使用新版本。</span>
          </label>
        ) : null}
        {selectedProfile ? (
          <div className="form-callout">
            <ShieldCheck size={18} />
            <p><strong>{selectedProfile.name}</strong><br />{runtimes.find((item) => item.id === selectedProfile.adapterId)?.label || selectedProfile.adapterId}{selectedProfile.model ? ` · ${selectedProfile.model}` : ''}。使用这份配置时，工作方式和模型由配置决定。</p>
          </div>
        ) : (
          <>
            <div className="field">
              <div className="field-label-row">
                <span className="field-label">工作方式</span>
                <button type="button" className="text-button text-button-small" onClick={handleRefresh} disabled={probing}>
                  <RefreshCw size={13} className={probing ? 'spin' : ''} /> {probing ? '正在探测…' : '重新探测'}
                </button>
              </div>
              <RuntimePicker runtimes={runtimes} value={runtime} onChange={handleRuntimeChange} />
              {isWorking ? <span className="field-hint field-warn">它现在正在工作；服务端会拦住更换工作方式的操作，等这一轮结束再改。</span> : null}
            </div>
            <ModelField runtime={chosen} value={model} onChange={setModel} />
          </>
        )}
        <FormError message={error} />
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={closeDialog}>不改了</button>
          <button type="submit" className="btn btn-primary" disabled={pending || !name.trim()}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />} 保存工牌
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------- dialog host ------------------------------ */

export function DialogHost() {
  const { dialog } = useUi();
  if (!dialog) return null;
  switch (dialog.type) {
    case 'add-project':
      return <AddProjectDialog key="add-project" />;
    case 'delete-project':
      return <DeleteProjectDialog key={`delete-project-${dialog.projectId}`} projectId={dialog.projectId} />;
    case 'hire':
      return <HireDialog key={`hire-${dialog.roleId || 'any'}-${dialog.runtimeId || 'default'}-${dialog.profileId || 'no-profile'}-${dialog.invite ? 'invite' : 'hire'}`} initialRoleId={dialog.roleId} initialRuntimeId={dialog.runtimeId} initialProfileId={dialog.profileId} invite={dialog.invite} />;
    case 'agent-profile':
      return <AgentProfileDialog key={`agent-profile-${dialog.profileId || 'new'}`} profileId={dialog.profileId} />;
    case 'runtime-profile-history':
      return <RuntimeProfileHistoryDialog key={`history-${dialog.profileId}`} profileId={dialog.profileId} />;
    case 'runtime-profile-credential':
      return <RuntimeProfileCredentialDialog key={`credential-${dialog.profileId}`} profileId={dialog.profileId} />;
    case 'runtime-profile-import':
      return <RuntimeProfileImportDialog key="runtime-profile-import" />;
    case 'new-task':
      return <TaskDialog key={`task-${dialog.assigneeId || 'any'}`} initialAssigneeId={dialog.assigneeId} />;
    case 'edit-task':
      return <EditTaskDialog key={`edit-task-${dialog.taskId}`} taskId={dialog.taskId} />;
    case 'new-role':
      return <RoleDialog key="new-role" />;
    case 'edit-role':
      return <RoleDialog key={`edit-role-${dialog.roleId}`} roleId={dialog.roleId} />;
    case 'edit-agent':
      return <EditAgentDialog key={`edit-agent-${dialog.agentId}`} agentId={dialog.agentId} />;
    default:
      return null;
  }
}
