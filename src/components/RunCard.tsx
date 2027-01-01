import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, ChevronDown, FilePenLine, FilePlus2, FileText, FileX2, Info, MessageSquareText, Search, ShieldCheck, Square, Terminal, Wrench } from 'lucide-react';
import { SPECIES } from '../../shared/species';
import { diagnoseRunFailure } from '../../shared/run-diagnosis';
import { SANDBOX_OPTIONS, TOOL_GROUP_OPTIONS } from '../../shared/policy';
import type { Role, Run, RunEvent } from '../../shared/types';
import { formatCost, formatDateTime, formatDuration, runtimeModelLabel, timeAgo } from '../lib/format';
import { useBootstrap } from '../data';
import { AnimalPortrait } from './AnimalPortrait';
import { Prose } from './Prose';
import { StatusPill } from './StatusPill';
/* -------------------------------- run log --------------------------------- */

function snapshotTools(tools: string[]): string {
  const labels = TOOL_GROUP_OPTIONS.filter((option) => tools.includes(option.value)).map((option) => option.label);
  return labels.length ? labels.join('、') : '无工具';
}

function snapshotSandbox(mode: string): string {
  return SANDBOX_OPTIONS.find((option) => option.value === mode)?.label || mode;
}

function toolIcon(title: string): ReactNode {
  if (title.includes('命令')) return <Terminal size={13} />;
  if (title.includes('搜索') || title.includes('查找')) return <Search size={13} />;
  if (title.includes('写入')) return <FilePlus2 size={13} />;
  if (title.includes('修改')) return <FilePenLine size={13} />;
  if (title.includes('读')) return <FileText size={13} />;
  if (title.includes('删除')) return <FileX2 size={13} />;
  return <Wrench size={13} />;
}

function ProcessEvent({ event }: { event: RunEvent }) {
  if (event.kind === 'assistant') {
    return (
      <li className="process-event process-assistant">
        <Prose text={event.text} />
      </li>
    );
  }
  if (event.kind === 'tool') {
    const firstLine = event.text.split('\n')[0];
    const isLong = event.text.length > 160 || event.text.includes('\n');
    return (
      <li className="process-event process-tool">
        {isLong ? (
          <details>
            <summary>
              <span className="process-tool-icon">{toolIcon(event.title)}</span>
              <span className="process-tool-title">{event.title || '使用工具'}</span>
              <code className="process-tool-preview">{firstLine}</code>
              <ChevronDown size={13} className="process-tool-chevron" />
            </summary>
            <pre className="process-tool-text">{event.text}</pre>
          </details>
        ) : (
          <div className="process-tool-row">
            <span className="process-tool-icon">{toolIcon(event.title)}</span>
            <span className="process-tool-title">{event.title || '使用工具'}</span>
            <code className="process-tool-preview">{event.text}</code>
          </div>
        )}
      </li>
    );
  }
  if (event.kind === 'error') {
    return (
      <li className="process-event process-error">
        <AlertCircle size={14} />
        <div>
          {event.title ? <strong>{event.title}</strong> : null}
          <p>{event.text}</p>
        </div>
      </li>
    );
  }
  return (
    <li className="process-event process-system">
      <Info size={13} />
      <span>
        {event.title ? <strong>{event.title} · </strong> : null}
        {event.text}
      </span>
    </li>
  );
}

export function RunCard({
  run,
  latest,
  role,
}: {
  run: Run & { events: RunEvent[] };
  latest: boolean;
  role: Role | null;
}) {
  const [expanded, setExpanded] = useState(latest);
  const [showProcess, setShowProcess] = useState(run.status === 'running' || run.status === 'failed');
  const [now, setNow] = useState(() => Date.now());
  const bootstrap = useBootstrap();
  const snapshot = run.executionSnapshot;
  const runtimeInfo = bootstrap.data?.runtimes.find((item) => item.id === run.runtime);
  const modelLabel = runtimeInfo?.supportsModel === false
    ? '不使用模型'
    : runtimeModelLabel(runtimeInfo, snapshot?.profile.effectiveModel) || snapshot?.profile.model || '适配器默认模型';
  const isLive = run.status === 'running' || run.status === 'queued';
  useEffect(() => {
    if (!isLive) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isLive, run.id]);
  const processEvents = run.events.filter(
    (event) => !(event.kind === 'assistant' && run.summary.trim() && event.text.trim() === run.summary.trim()),
  );
  const species = role ? SPECIES[role.species] : null;
  const toolEvents = run.events.filter((event) => event.kind === 'tool');
  const assistantEvents = run.events.filter((event) => event.kind === 'assistant');
  const errorEvents = run.events.filter((event) => event.kind === 'error');
  const lastTool = toolEvents[toolEvents.length - 1];
  const lastToolPreview = lastTool ? (lastTool.text.split('\n')[0] || lastTool.title).slice(0, 82) : '';
  const liveElapsed =
    isLive && run.status === 'running' && run.startedAt ? Math.max(0, now - new Date(run.startedAt).getTime()) : null;
  const diagnosis = run.status === 'failed' ? diagnoseRunFailure(run.error) : null;
  return (
    <article className={`run-card run-card-${run.status} ${isLive ? 'run-card-live' : ''}`}>
      <header className="run-head">
        <button type="button" className="run-head-main" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
          <span className="run-number">第 {String(run.seq).padStart(2, '0')} 轮</span>
          <StatusPill status={run.status} kind="run" pulse={isLive} />
          {run.trigger === 'feedback' ? <span className="run-trigger">护林人退回</span> : null}
          {run.trigger === 'retry' ? <span className="run-trigger">再次开工</span> : null}
          <time className="run-when" dateTime={run.startedAt || run.createdAt}>
            {timeAgo(run.endedAt || run.startedAt || run.createdAt)}
          </time>
        </button>
        <div className="run-head-side">
          {liveElapsed !== null ? (
            <span className="run-live-elapsed">已进行 {formatDuration(liveElapsed)}</span>
          ) : run.durationMs ? (
            <span>{formatDuration(run.durationMs)}</span>
          ) : null}
          {run.costUsd !== null && run.costUsd !== undefined ? <span>{formatCost(run.costUsd)}</span> : null}
          <button
            type="button"
            className="run-fold"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? '收起这一轮记录' : '展开这一轮记录'}
          >
            <ChevronDown size={16} className={expanded ? 'chevron-open' : ''} />
          </button>
        </div>
      </header>
      {expanded ? (
        <div className="run-body">
          {isLive ? (
            <div className="run-live-note">
              <span className="live-dot" />
              <span>{run.status === 'queued' ? '正在准备这一轮工作…' : '正在工作。新的记录会随着进展出现在这里。'}</span>
            </div>
          ) : null}
          {run.events.length > 0 ? (
            <div className="run-activity-strip">
              <span><Terminal size={12} /> {toolEvents.length} 次工具</span>
              <span><MessageSquareText size={12} /> {assistantEvents.length} 条发言</span>
              {errorEvents.length > 0 ? <span className="is-error"><AlertCircle size={12} /> {errorEvents.length} 个错误</span> : null}
              {isLive && lastTool ? (
                <span className="run-activity-last">最近动作：{lastTool.title || '工具'} · {lastToolPreview}</span>
              ) : null}
            </div>
          ) : null}
          {run.trigger === 'feedback' && run.feedback ? (
            <blockquote className="run-feedback">
              <span>护林人的意见</span>
              <p>{run.feedback}</p>
            </blockquote>
          ) : null}
          {snapshot ? (
            <div className="run-snapshot">
              <div className="run-snapshot-title">
                <ShieldCheck size={13} />
                <strong>本轮运行快照</strong>
                <span>开始后固定，不会随配置修改或回滚改写</span>
              </div>
              <dl className="run-snapshot-grid">
                <div>
                  <dt>Agent 配置</dt>
                  <dd>{snapshot.profile.id ? `${snapshot.profile.name || '未命名配置'} · v${snapshot.profile.revision}` : '未绑定配置'}</dd>
                </div>
                <div>
                  <dt>适配器</dt>
                  <dd>{runtimeInfo?.label || snapshot.profile.adapterId}</dd>
                </div>
                <div>
                  <dt>实际模型</dt>
                  <dd>{modelLabel}</dd>
                </div>
                <div>
                  <dt>岗位权限</dt>
                  <dd>{snapshot.permissions.roleTitle} · {snapshotSandbox(snapshot.permissions.sandboxMode)} · {snapshotTools(snapshot.permissions.allowedTools)}</dd>
                </div>
                <div className="run-snapshot-wide">
                  <dt>适配器权限</dt>
                  <dd>{snapshot.permissions.adapterPolicy}</dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="run-snapshot-legacy">
              <Info size={13} /> 这轮早于运行快照功能，只保留了适配器 {runtimeInfo?.label || run.runtime || '未知'}，配置版本和权限没有记录。
            </p>
          )}
          {run.status === 'failed' ? (
            <div className="run-error">
              <AlertCircle size={18} />
              <div>
                <strong>这一轮没有完成</strong>
                <p>{run.error || '进程没有返回更详细的原因。展开工作过程看看发生了什么。'}</p>
                {diagnosis ? (
                  <div className="run-diagnosis">
                    <Wrench size={14} />
                    <div>
                      <strong>{diagnosis.title}</strong>
                      <p>{diagnosis.detail}</p>
                      <ul>
                        {diagnosis.suggestions.map((suggestion) => <li key={suggestion}>{suggestion}</li>)}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
          {run.status === 'cancelled' ? (
            <div className="run-cancelled-note">
              <Square size={13} /> 这一轮被叫停了，任务已回到待办。
            </div>
          ) : null}
          {run.summary ? (
            <div className="run-summary">
              <div className="run-section-label">
                {species ? (
                  <span className="run-author-portrait">
                    <AnimalPortrait species={species.id} size={28} />
                  </span>
                ) : null}
                <span>交付说明</span>
              </div>
              <Prose text={run.summary} />
            </div>
          ) : !isLive && run.status === 'succeeded' ? (
            <p className="muted-note">这一轮没有留下文字交付说明。</p>
          ) : null}
          {processEvents.length > 0 ? (
            <div className="run-process">
              <button
                type="button"
                className="run-process-toggle"
                onClick={() => setShowProcess((v) => !v)}
                aria-expanded={showProcess}
              >
                <Terminal size={14} />
                {showProcess ? '收起工作过程' : `查看工作过程 · ${processEvents.length} 条记录`}
                <ChevronDown size={14} className={showProcess ? 'chevron-open' : ''} />
              </button>
              {showProcess ? (
                <ol className="process-events">
                  {processEvents.map((event) => (
                    <ProcessEvent key={event.id} event={event} />
                  ))}
                  {isLive ? (
                    <li className="process-waiting">
                      <span className="typing-dots"><i /><i /><i /></span>
                      正在继续工作
                    </li>
                  ) : null}
                </ol>
              ) : null}
            </div>
          ) : null}
          <footer className="run-foot">
            <span>{formatDateTime(run.startedAt || run.createdAt)}</span>
            {run.numTurns ? <span>{run.numTurns} 个回合</span> : null}
            <span className="run-id">RUN · {run.id.slice(0, 8)}</span>
          </footer>
        </div>
      ) : null}
    </article>
  );
}
