import { Link } from 'react-router-dom';
import { Activity, BarChart3, Clock3, RefreshCw, Sparkles } from 'lucide-react';
import { useBootstrap, useDocumentTitle, useProjectBundle, useUsageReport } from '../data';
import { useUi } from '../ui-context';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { StatusPill } from '../components/StatusPill';
import { roleForAgent } from '../lib/agents';
import { formatCost, formatDateTime, formatDuration } from '../lib/format';
import type { UsageCounts } from '../../shared/types';

function finishedCount(counts: UsageCounts): number {
  return counts.succeeded + counts.failed + counts.cancelled;
}

function percentLabel(rate: number, finished: number): string {
  if (finished === 0) return '—';
  return `${Math.round(rate * 100)}%`;
}

export default function UsagePage() {
  useDocumentTitle('用量账本');
  const { currentProjectId } = useUi();
  const bootstrap = useBootstrap();
  const bundle = useProjectBundle(currentProjectId);
  const usage = useUsageReport(currentProjectId);

  if (usage.isLoading || bundle.isLoading || bootstrap.isLoading) {
    return (
      <div className="page usage-page" aria-busy="true">
        <div className="skeleton skeleton-title w-50" />
        <div className="skeleton skeleton-line w-35" />
        <div className="skeleton skeleton-panel" style={{ marginTop: 28 }} />
      </div>
    );
  }
  if (usage.isError || !usage.data || !bundle.data || !bootstrap.data) {
    return (
      <div className="page error-page">
        <h1>账本暂时没有回应。</h1>
        <p>确认本地服务正在运行，然后刷新页面。</p>
      </div>
    );
  }

  const report = usage.data;
  const { totals, byAgent, byModel, recentRuns } = report;
  const roles = bootstrap.data.roles;
  const agents = bundle.data.agents;
  const project = bundle.data.project;
  const finished = finishedCount(totals);
  const maxAgentRuns = Math.max(1, ...byAgent.map((agent) => agent.runs));
  const keyCards = [
    { label: '总运行', value: String(totals.runs), note: `${totals.running} 轮还在路上`, icon: Activity },
    { label: '成功交付', value: String(totals.succeeded), note: finished ? `完成率 ${percentLabel(totals.successRate, finished)}` : '还没有结束的运行', icon: Sparkles },
    { label: '总轮次', value: String(totals.numTurns), note: '所有运行累计回合', icon: BarChart3 },
    { label: '总耗时', value: formatDuration(totals.durationMs), note: '所有运行累计耗时', icon: Clock3 },
  ];

  return (
    <div className="page usage-page">
      <header className="usage-header reveal">
        <div>
          <div className="eyebrow">WOODLAND LEDGER · {project.name}</div>
          <h1 className="page-title">
            每一轮工作，<br />
            <em>都算数。</em>
          </h1>
          <p className="page-lede">
            这里是林地的用量账本：看看每位同事跑了多少轮、花了多少时间、交付是否顺利。所有数字来自本机保存的真实运行记录。
          </p>
        </div>
        <button type="button" className="btn btn-quiet usage-refresh" onClick={() => void usage.refetch()}>
          <RefreshCw size={15} /> 刷新账本
        </button>
      </header>

      <div className="usage-stats-grid reveal reveal-delay-1">
        {keyCards.map(({ label, value, note, icon: Icon }) => (
          <div className="usage-stat-card" key={label}>
            <span className="usage-stat-icon"><Icon size={18} strokeWidth={1.6} /></span>
            <span className="usage-stat-label">{label}</span>
            <strong>{value}</strong>
            <small>{note}</small>
          </div>
        ))}
      </div>

      <div className="usage-grid reveal reveal-delay-2">
        <section className="paper-sheet usage-section usage-agent-section">
          <div className="panel-heading panel-heading-plain">
            <div>
              <div className="eyebrow">BY COLLEAGUE · 按同事</div>
              <h2>同事们的掌印</h2>
            </div>
            <span className="usage-section-note">运行次数与交付</span>
          </div>
          <div className="usage-agent-list">
            {byAgent.map((agent) => {
              const rosterAgent = agents.find((candidate) => candidate.id === agent.agentId);
              const role = rosterAgent ? roleForAgent(rosterAgent, roles) : undefined;
              const agentFinished = finishedCount(agent);
              return (
                <div className="usage-agent-row" key={agent.agentId}>
                  <div className="usage-agent-identity">
                    {rosterAgent && role ? <AnimalPortrait species={role.species} size={38} decorative /> : <span className="usage-initial">{agent.name.slice(0, 1)}</span>}
                    <div>
                      <Link to={`/colleagues/${agent.agentId}`} className="usage-agent-name">{agent.name}</Link>
                      <small>{agent.roleTitle} · {agent.modelLabel}</small>
                    </div>
                  </div>
                  <div className="usage-agent-bar" aria-hidden="true"><i style={{ width: `${agent.runs ? Math.max(6, (agent.runs / maxAgentRuns) * 100) : 0}%` }} /></div>
                  <div className="usage-agent-numbers">
                    <span><strong>{agent.runs}</strong> 次运行</span>
                    <span><strong>{percentLabel(agent.successRate, agentFinished)}</strong> 成功</span>
                    <span><strong>{formatDuration(agent.durationMs)}</strong> 耗时</span>
                    <span><strong>{agent.numTurns}</strong> 轮次</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="paper-sheet usage-section usage-model-section">
          <div className="panel-heading panel-heading-plain">
            <div>
              <div className="eyebrow">BY MODEL · 按模型</div>
              <h2>谁在出力</h2>
            </div>
          </div>
          {byModel.length === 0 ? (
            <p className="muted-note">还没有运行记录。等第一项任务开工后，这里会出现模型的用量。</p>
          ) : (
            <div className="usage-model-list">
              {byModel.map((model) => (
                <div className="usage-model-row" key={model.key}>
                  <div><strong>{model.modelLabel}</strong><small>{model.runtimeLabel} · {model.key}</small></div>
                  <div className="usage-model-numbers">
                    <span><strong>{model.runs}</strong> 次运行</span>
                    <span><strong>{formatDuration(model.durationMs)}</strong> 耗时</span>
                    <span><strong>{model.numTurns}</strong> 轮次</span>
                    <span><strong>{percentLabel(model.successRate, finishedCount(model))}</strong> 成功</span>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="usage-cost-note">
            <strong>费用</strong>
            <p>{totals.costAvailableRuns > 0 ? `已有费用数据的运行累计 ${formatCost(totals.costUsd)}（${totals.costAvailableRuns} 轮）。` : '当前运行记录还没有可用的费用数据；先看运行次数、轮次与耗时。'}</p>
            <p>DSH 目前不返回精确金额，所以这里不估算美元费用，也不会假装 token 数已经被统计。</p>
          </div>
        </section>
      </div>

      <section className="paper-sheet usage-section usage-runs-section reveal reveal-delay-2">
        <div className="panel-heading panel-heading-plain">
          <div>
            <div className="eyebrow">RECENT RUNS · 最近运行</div>
            <h2>刚刚动过的手</h2>
          </div>
          <span className="usage-section-note">最近 {recentRuns.length} 轮 · 全部历史保留在本机</span>
        </div>
        {recentRuns.length === 0 ? (
          <p className="muted-note">还没有运行记录。去任务板安排一件事吧。</p>
        ) : (
          <div className="usage-run-list">
            {recentRuns.map((run) => (
              <Link to={`/tasks/${run.taskId}`} key={run.id} className="usage-run-row">
                <span className="usage-run-code">{run.taskCode}</span>
                <span className="usage-run-title">{run.taskTitle}</span>
                <span className="usage-run-agent">{run.agentName}</span>
                <span className="usage-run-model">{run.modelLabel}</span>
                <StatusPill status={run.status} kind="run" />
                <span className="usage-run-num">{formatDuration(run.durationMs)}</span>
                <span className="usage-run-num">{run.numTurns ? `${run.numTurns} 回合` : '—'}</span>
                <span className="usage-run-date">{formatDateTime(run.createdAt)}</span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
