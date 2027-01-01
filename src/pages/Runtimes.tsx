import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, CheckCircle2, Download, History, KeyRound, LoaderCircle, Pencil, Plug, Plus, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import type { RuntimeId, RuntimeInfo, RuntimeProfile, RuntimeProfileTemplate } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useBootstrap, useDocumentTitle } from '../data';
import { useUi } from '../ui-context';

const RUNTIME_GLYPH: Record<RuntimeId, string> = { dsh: 'DS', claude: 'C', codex: 'X', demo: '彩', 'cli-stdio': 'CLI', 'http-chat': 'API', 'acp-stdio': 'ACP' };
const PROFILE_ONLY_RUNTIMES = new Set(['cli-stdio', 'http-chat', 'acp-stdio']);

export default function RuntimesPage() {
  useDocumentTitle('Agent 配置');
  const bootstrap = useBootstrap();
  const queryClient = useQueryClient();
  const { currentProjectId, openDialog, toast } = useUi();
  const [runtimes, setRuntimes] = useState<RuntimeInfo[]>(() => bootstrap.data?.runtimes ?? []);
  const [probing, setProbing] = useState(false);
  const [testingProfile, setTestingProfile] = useState<string | null>(null);
  const [profileProbes, setProfileProbes] = useState<Record<string, { ok: boolean; statusLabel: string; detail: string }>>({});
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    if (bootstrap.data?.runtimes) setRuntimes(bootstrap.data.runtimes);
  }, [bootstrap.data?.runtimes]);

  const project = bootstrap.data?.projects.find((item) => item.id === currentProjectId);
  const profiles = bootstrap.data?.runtimeProfiles ?? [];
  const baseRuntimes = runtimes.filter((runtime) => !runtime.profileOnly && !PROFILE_ONLY_RUNTIMES.has(runtime.id));

  async function probe() {
    setProbing(true);
    setActionError('');
    try {
      const discovered = await api<{ runtimes: RuntimeInfo[]; errors: Array<{ file: string; message: string }> }>('POST', '/api/runtime-adapters/discover', {});
      setRuntimes(discovered.runtimes);
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      if (discovered.errors.length > 0) {
        const message = discovered.errors.map((item) => `${item.file}: ${item.message}`).join('；');
        setActionError(message);
        toast(`运行方式已探测，${discovered.errors.length} 个外部适配器未加载。`, 'error');
      } else {
        toast('运行方式和外部适配器已经重新扫描。', 'success');
      }
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
    } finally {
      setProbing(false);
    }
  }

  async function testProfile(profile: RuntimeProfile) {
    setTestingProfile(profile.id);
    try {
      const result = await api<{ ok: boolean; statusLabel: string; detail: string }>('POST', `/api/runtime-profiles/${profile.id}/probe`, {});
      setProfileProbes((current) => ({ ...current, [profile.id]: result }));
      toast(`${profile.name}：${result.statusLabel}${result.detail ? ` · ${result.detail}` : ''}`, result.ok ? 'success' : 'error');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setTestingProfile(null);
    }
  }

  async function exportTemplate(profile: RuntimeProfile) {
    try {
      const template = await api<RuntimeProfileTemplate>('GET', `/api/runtime-profiles/${profile.id}/template`);
      const blob = new Blob([`${JSON.stringify(template, null, 2)}\n`], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${profile.name.replace(/[\\/:*?"<>|]+/g, '_')}.woodland-profile.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`已导出「${profile.name}」的模板。本机连接和凭据不包含在模板中。`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  }

  return (
    <div className="page runtimes-page">
      <header className="runtimes-header reveal">
        <div>
          <div className="eyebrow">TOOLSHED · AGENT 配置</div>
          <h1 className="page-title">
            把合适的工具，<br />
            <em>接到林地里来。</em>
          </h1>
          <p className="page-lede">
            运行方式决定同事用什么工具执行任务；岗位、独立工作树、验收和用量账本由所有运行方式共用。工作台会自动检测本机命令和登录状态，就绪后可以直接去招募。
          </p>
        </div>
        <button type="button" className="btn btn-quiet runtimes-refresh" disabled={probing} onClick={() => void probe()}>
          <RefreshCw size={15} className={probing ? 'spin' : ''} /> {probing ? '探测中…' : '重新探测'}
        </button>
      </header>

      <section className="agent-profiles-section reveal reveal-delay-1" aria-label="Agent 配置">
        <div className="agent-profiles-head">
          <div>
            <div className="eyebrow">AGENT PROFILES · 可复用配置</div>
            <h2>Agent 配置</h2>
            <p>给同一套运行方式保存不同的名字与模型。绑定到同事后，它下一次开工就会使用这份配置；以后新增运行方式也会出现在这里。</p>
          </div>
          <div className="agent-profiles-head-actions">
            <button type="button" className="btn btn-quiet" onClick={() => openDialog({ type: 'runtime-profile-import' })}>
              <Upload size={15} /> 导入模板
            </button>
            <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'agent-profile' })}>
              <Plus size={15} /> 新增配置
            </button>
          </div>
        </div>
        {profiles.length === 0 ? (
          <div className="agent-profiles-empty">
            <Plug size={20} />
            <p>还没有 Agent 配置。可以先新增一份“DSH · 深读模型”，再在同事的「调整工牌」里绑定。</p>
          </div>
        ) : (
          <div className="agent-profiles-grid">
            {profiles.map((profile) => {
              const runtime = runtimes.find((item) => item.id === profile.adapterId);
              const savedApiKey = (profile.credentials ?? []).some((credential) => credential.kind === 'apiKey');
              const savedEnvCount = (profile.credentials ?? []).filter((credential) => credential.kind.startsWith('env:')).length;
              const profileOnly = Boolean(runtime?.profileOnly) || PROFILE_ONLY_RUNTIMES.has(profile.adapterId);
              const usesEnvCredentials = profile.adapterId === 'cli-stdio' || profile.adapterId === 'acp-stdio' || Boolean(runtime?.plugin);
              return (
                <article key={profile.id} className={`agent-profile-card ${profile.enabled ? 'is-enabled' : 'is-disabled'}`}>
                  <div className="agent-profile-top">
                    <span className="agent-profile-glyph">{RUNTIME_GLYPH[profile.adapterId] || '?'}</span>
                    <div>
                      <h3>{profile.name}</h3>
                      <small>{runtime?.label || profile.adapterId}{profile.model ? ` · ${profile.model}` : ''} · v{profile.revision}</small>
                    </div>
                    <span className={`runtime-status ${profile.enabled ? 'is-ready' : ''}`}>{profile.enabled ? '已启用' : '已停用'}</span>
                  </div>
                  <p className="agent-profile-meta">
                    {profileOnly ? '按配置连接' : runtime?.available ? '本机已就绪' : runtime?.statusLabel || '运行方式不可用'} · {profile.agentCount} 位同事在用
                  </p>
                  {profile.adapterId === 'http-chat' ? (
                    <p className={`agent-profile-credential ${savedApiKey ? 'is-saved' : ''}`}>
                      <ShieldCheck size={12} />
                      {savedApiKey
                        ? 'API Key 已加密保存，优先于环境变量'
                        : profile.settings.apiKeyEnv
                          ? `API Key 来自环境变量 ${profile.settings.apiKeyEnv}`
                          : '未保存 API Key'}
                    </p>
                  ) : usesEnvCredentials ? (
                    <p className={`agent-profile-credential ${savedEnvCount > 0 ? 'is-saved' : ''}`}>
                      <ShieldCheck size={12} />
                      {savedEnvCount > 0 ? `已加密保存 ${savedEnvCount} 个环境变量` : '未保存本机环境变量'}
                    </p>
                  ) : null}
                  {profileProbes[profile.id] ? <p className={`agent-profile-probe ${profileProbes[profile.id].ok ? 'is-ok' : 'is-fail'}`}>{profileProbes[profile.id].statusLabel}{profileProbes[profile.id].detail ? ` · ${profileProbes[profile.id].detail}` : ''}</p> : null}
                  <div className="agent-profile-actions">
                    <button type="button" className="btn btn-quiet" disabled={testingProfile === profile.id} onClick={() => void testProfile(profile)}>
                      {testingProfile === profile.id ? <LoaderCircle size={13} className="spin" /> : null} 测试连接
                    </button>
                    {profile.adapterId === 'http-chat' || usesEnvCredentials ? (
                      <button type="button" className="btn btn-quiet" onClick={() => openDialog({ type: 'runtime-profile-credential', profileId: profile.id })}>
                        <KeyRound size={13} /> {usesEnvCredentials ? '环境变量' : '凭据'}
                      </button>
                    ) : null}
                    <button type="button" className="btn btn-quiet" onClick={() => openDialog({ type: 'runtime-profile-history', profileId: profile.id })}>
                      <History size={13} /> 历史
                    </button>
                    <button type="button" className="btn btn-quiet" onClick={() => openDialog({ type: 'agent-profile', profileId: profile.id })}>
                      <Pencil size={13} /> 编辑
                    </button>
                    <button type="button" className="btn btn-quiet" onClick={() => void exportTemplate(profile)}>
                      <Download size={13} /> 导出
                    </button>
                    <button type="button" className="btn btn-quiet" disabled={!profile.enabled || !runtime?.available || !project} onClick={() => openDialog({ type: 'hire', runtimeId: profile.adapterId, profileId: profile.id })}>
                      用此配置招募 <ArrowRight size={13} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {actionError ? (
        <div className="task-action-error" role="alert"><AlertCircle size={17} /><div><strong>探测没有完成</strong><p>{actionError}</p></div></div>
      ) : null}

      <div className="runtimes-grid reveal reveal-delay-1">
        {baseRuntimes.map((runtime) => {
          const canHire = Boolean(project) && runtime.available;
          return (
            <article key={runtime.id} className={`runtime-card ${runtime.available ? 'is-ready' : 'is-unavailable'}`}>
              <div className="runtime-card-top">
                <span className="runtime-glyph" aria-hidden="true">{RUNTIME_GLYPH[runtime.id] || '?'}</span>
                <span className={`runtime-status ${runtime.available ? 'is-ready' : ''}`}>
                  {runtime.available ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
                  {runtime.statusLabel}
                </span>
              </div>
              <div className="runtime-card-title">
                <div>
                  <h2>{runtime.label}</h2>
                  <small>{runtime.detail}</small>
                </div>
              </div>
              <p className="runtime-description">{runtime.description}</p>
              {runtime.capabilities?.length ? (
                <div className="runtime-capabilities">
                  {runtime.capabilities.map((capability) => <span key={capability}>{capability}</span>)}
                </div>
              ) : null}
              {runtime.permissionNote ? (
                <div className="runtime-permission-note">
                  <ShieldCheck size={15} />
                  <p>{runtime.permissionNote}</p>
                </div>
              ) : null}
              <div className="runtime-card-foot">
                {runtime.available ? (
                  <button
                    type="button"
                    className="btn btn-primary runtime-hire"
                    disabled={!canHire}
                    onClick={() => openDialog({ type: 'hire', runtimeId: runtime.id })}
                  >
                    {runtime.id === 'demo' ? '用彩排模式招募' : `用 ${runtime.label} 招募同事`}
                    <ArrowRight size={15} />
                  </button>
                ) : (
                  <span className="runtime-unavailable-hint">
                    {runtime.id === 'codex' ? '请先在本机运行 codex login，再点“重新探测”。' : '在本机安装并登录后再重新探测。'}
                  </span>
                )}
                {!project && runtime.available ? <span className="runtime-card-note">先在侧边栏连接一个仓库。</span> : null}
              </div>
            </article>
          );
        })}
      </div>

      <div className="runtimes-tip reveal reveal-delay-2">
        <Plug size={16} />
        <p>
          想用 Claude Code？确认本机已安装并登录后点“重新探测”，然后点“用 Claude Code 招募同事”即可，不需要改配置文件。
          目前 Claude Code 会按岗位工具白名单限制工具，但不提供 DSH 的文件沙箱。
        </p>
      </div>
    </div>
  );
}
