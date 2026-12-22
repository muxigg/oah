import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, CheckCircle2, Plug, RefreshCw, ShieldCheck } from 'lucide-react';
import type { RuntimeId, RuntimeInfo } from '../../shared/types';
import { errorMessage } from '../api';
import { refreshRuntimes, useBootstrap, useDocumentTitle } from '../data';
import { useUi } from '../ui-context';
import { GroupTabs } from '../components/GroupTabs';

const RUNTIME_GLYPH: Record<RuntimeId, string> = { dsh: 'DS', claude: 'C', codex: 'X', demo: '彩' };

export default function RuntimesPage() {
  useDocumentTitle('运行方式');
  const bootstrap = useBootstrap();
  const queryClient = useQueryClient();
  const { currentProjectId, openDialog, toast } = useUi();
  const [runtimes, setRuntimes] = useState<RuntimeInfo[]>(() => bootstrap.data?.runtimes ?? []);
  const [probing, setProbing] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    if (bootstrap.data?.runtimes) setRuntimes(bootstrap.data.runtimes);
  }, [bootstrap.data?.runtimes]);

  const project = bootstrap.data?.projects.find((item) => item.id === currentProjectId);

  async function probe() {
    setProbing(true);
    setActionError('');
    try {
      const fresh = await refreshRuntimes();
      setRuntimes(fresh);
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      toast('运行方式已经重新探测。', 'success');
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
    } finally {
      setProbing(false);
    }
  }

  return (
    <div className="page runtimes-page">
      <GroupTabs />
      <header className="runtimes-header reveal">
        <div>
          <div className="eyebrow">TOOLSHED · 运行方式</div>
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

      {actionError ? (
        <div className="task-action-error" role="alert"><AlertCircle size={17} /><div><strong>探测没有完成</strong><p>{actionError}</p></div></div>
      ) : null}

      <div className="runtimes-grid reveal reveal-delay-1">
        {runtimes.map((runtime) => {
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
