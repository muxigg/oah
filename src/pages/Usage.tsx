import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Activity, AlertCircle, BarChart3, Clock3, PencilLine, RefreshCw, Sparkles } from 'lucide-react';
import { api, errorMessage } from '../api';
import { useBootstrap, useDocumentTitle, useProjectBundle, useUsageReport } from '../data';
import { useUi } from '../ui-context';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { StatusPill } from '../components/StatusPill';
import { UsageRings } from '../components/UsageRings';
import { GroupTabs } from '../components/GroupTabs';
import { roleForAgent } from '../lib/agents';
import { formatCost, formatDateTime, formatDuration } from '../lib/format';
import type { Project, UsageCounts } from '../../shared/types';

type RangePreset = 'all' | '7d' | '30d' | 'month' | 'custom';

const RANGE_OPTIONS: Array<{ value: RangePreset; label: string }> = [
  { value: 'all', label: '全部' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'month', label: '本月' },
  { value: 'custom', label: '自定义' },
];

function finishedCount(counts: UsageCounts): number {
  return counts.succeeded + counts.failed + counts.cancelled;
}

function percentLabel(rate: number, finished: number): string {
  if (finished === 0) return '—';
  return `${Math.round(rate * 100)}%`;
}

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

function parseOptionalNumber(value: string, label: string, integer: boolean): number | null {
  const raw = value.trim();
  if (!raw) return null;
  const number = Number(raw);
  if (!Number.isFinite(number) || number < 0 || (integer && !Number.isInteger(number))) {
    throw new Error(`${label}需要是${integer ? '非负整数' : '非负数字'}。`);
  }
  return number;
}

export default function UsagePage() {
  useDocumentTitle('用量账本');
  const { currentProjectId, toast } = useUi();
  const queryClient = useQueryClient();
  const bootstrap = useBootstrap();
  const bundle = useProjectBundle(currentProjectId);
  const [rangePreset, setRangePreset] = useState<RangePreset>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [editingBudget, setEditingBudget] = useState(false);
  const [budgetRuns, setBudgetRuns] = useState('');
  const [budgetTokens, setBudgetTokens] = useState('');
  const [budgetCost, setBudgetCost] = useState('');
  const [budgetError, setBudgetError] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  let from: string | undefined;
  let to: string | undefined;
  if (rangePreset === '7d' || rangePreset === '30d') {
    const start = new Date(todayStart);
    start.setDate(start.getDate() - (rangePreset === '7d' ? 6 : 29));
    from = start.toISOString();
    to = todayEnd.toISOString();
  } else if (rangePreset === 'month') {
    from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    to = todayEnd.toISOString();
  } else if (rangePreset === 'custom') {
    if (customFrom) from = new Date(`${customFrom}T00:00:00`).toISOString();
    if (customTo) to = new Date(`${customTo}T23:59:59.999`).toISOString();
  }
  const customRangeInvalid = rangePreset === 'custom' && Boolean(customFrom && customTo && customFrom > customTo);
  if (customRangeInvalid) {
    from = undefined;
    to = undefined;
  }
  const usage = useUsageReport(currentProjectId, { from, to });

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
  const { totals, byAgent, byModel, recentRuns, thisMonth, budget: monthBudget } = report;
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
    {
      label: '总 Token',
      value: totals.tokenAvailableRuns > 0 ? formatTokens(totals.totalTokens) : '—',
      note: totals.tokenAvailableRuns > 0 ? `${totals.tokenAvailableRuns} 轮有 token 记录` : '还没有 token 记录',
      icon: BarChart3,
    },
  ];
  const budgetItems = [
    { metric: 'runs', label: '运行轮次', used: thisMonth.runs, limit: monthBudget.runsLimit, available: true, format: (value: number) => `${value} 轮` },
    { metric: 'tokens', label: 'Token', used: thisMonth.totalTokens, limit: monthBudget.tokensLimit, available: thisMonth.tokenAvailableRuns > 0, format: (value: number) => value.toLocaleString('en-US') },
    { metric: 'cost', label: '费用', used: thisMonth.costUsd, limit: monthBudget.costLimitUsd, available: thisMonth.costAvailableRuns > 0, format: (value: number) => `$${value.toFixed(2)}` },
  ];
  const hasBudget = budgetItems.some((item) => item.limit !== null);
  const monthName = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' }).format(new Date(monthBudget.periodStart));

  function openBudgetEditor(current: Project) {
    setBudgetRuns(current.budgetRuns === null ? '' : String(current.budgetRuns));
    setBudgetTokens(current.budgetTokens === null ? '' : String(current.budgetTokens));
    setBudgetCost(current.budgetCostUsd === null ? '' : String(current.budgetCostUsd));
    setBudgetError('');
    setEditingBudget(true);
  }

  async function saveBudget(event: FormEvent) {
    event.preventDefault();
    if (!currentProjectId) return;
    setSavingBudget(true);
    setBudgetError('');
    try {
      const next = {
        budgetRuns: parseOptionalNumber(budgetRuns, '运行轮次预算', true),
        budgetTokens: parseOptionalNumber(budgetTokens, 'Token 预算', true),
        budgetCostUsd: parseOptionalNumber(budgetCost, '费用预算', false),
      };
      await api('PATCH', `/api/projects/${currentProjectId}/budget`, next);
      await queryClient.invalidateQueries();
      setEditingBudget(false);
      toast('本月预算已经保存。', 'success');
    } catch (error) {
      const message = errorMessage(error);
      setBudgetError(message);
      toast(message, 'error');
    } finally {
      setSavingBudget(false);
    }
  }

  return (
    <div className="page usage-page">
      <GroupTabs />
      <header className="usage-header reveal">
        <div>
          <div className="eyebrow">WOODLAND LEDGER · {project.name}</div>
          <h1 className="page-title">
            每一轮工作，<br />
            <em>都算数。</em>
          </h1>
          <p className="page-lede">
            这里是林地的用量账本：看看每位同事跑了多少轮、用了多少 token、花了多少时间、交付是否顺利。所有数字来自本机保存的真实运行记录。
          </p>
        </div>
        <button type="button" className="btn btn-quiet usage-refresh" onClick={() => void usage.refetch()}>
          <RefreshCw size={15} className={usage.isFetching ? 'spin' : ''} /> {usage.isFetching ? '刷新中…' : '刷新账本'}
        </button>
      </header>

      <div className="usage-toolbar reveal">
        <div className="usage-range" role="group" aria-label="时间范围">
          {RANGE_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.value}
              className={`usage-range-btn ${rangePreset === option.value ? 'is-selected' : ''}`}
              aria-pressed={rangePreset === option.value}
              onClick={() => {
                setRangePreset(option.value);
                if (option.value === 'custom') {
                  if (!customFrom) setCustomFrom(new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-CA'));
                  if (!customTo) setCustomTo(now.toLocaleDateString('en-CA'));
                }
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
        {rangePreset === 'custom' ? (
          <div className="usage-custom-range">
            <label>从 <input type="date" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} /></label>
            <label>到 <input type="date" value={customTo} onChange={(event) => setCustomTo(event.target.value)} /></label>
          </div>
        ) : null}
        {customRangeInvalid ? <span className="usage-range-error">开始日期不能晚于结束日期，当前仍显示全部数据。</span> : null}
      </div>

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

      <section className="paper-sheet usage-section usage-budget-section reveal reveal-delay-1">
        <div className="panel-heading panel-heading-plain">
          <div>
            <div className="eyebrow">MONTHLY BUDGET · 本月预算</div>
            <h2>{monthName}的用量尺</h2>
          </div>
          <div className="usage-budget-head-actions">
            {!editingBudget ? (
              <button type="button" className="btn btn-quiet usage-budget-edit" onClick={() => openBudgetEditor(project)}>
                <PencilLine size={14} /> {hasBudget ? '调整预算' : '设置本月预算'}
              </button>
            ) : null}
          </div>
        </div>
        {monthBudget.alerts.length > 0 ? (
          <div className="usage-budget-alerts">
            {monthBudget.alerts.map((alert) => (
              <div key={`${alert.metric}-${alert.level}`} className={`usage-budget-alert usage-budget-alert-${alert.level}`} role="status">
                <AlertCircle size={16} /> {alert.message}
              </div>
            ))}
          </div>
        ) : null}
        {editingBudget ? (
          <form className="usage-budget-editor" onSubmit={saveBudget}>
            <label>
              <span>运行轮次预算</span>
              <input type="number" min="0" step="1" placeholder="不设置" value={budgetRuns} onChange={(event) => setBudgetRuns(event.target.value)} />
            </label>
            <label>
              <span>Token 预算</span>
              <input type="number" min="0" step="1" placeholder="不设置" value={budgetTokens} onChange={(event) => setBudgetTokens(event.target.value)} />
            </label>
            <label>
              <span>费用预算（USD）</span>
              <input type="number" min="0" step="0.01" placeholder="不设置" value={budgetCost} onChange={(event) => setBudgetCost(event.target.value)} />
            </label>
            <div className="usage-budget-editor-actions">
              {budgetError ? <span className="usage-budget-error" role="alert">{budgetError}</span> : <span className="usage-budget-editor-hint">留空表示不设置该项预算。</span>}
              <button type="button" className="btn btn-quiet" disabled={savingBudget} onClick={() => setEditingBudget(false)}>先不改</button>
              <button type="submit" className="btn btn-primary" disabled={savingBudget}>{savingBudget ? '保存中…' : '保存预算'}</button>
            </div>
          </form>
        ) : hasBudget ? (
          <div className="usage-budget-grid">
            {budgetItems.map((item) => {
              const ratio = item.limit === null ? 0 : item.limit > 0 ? item.used / item.limit : item.used > 0 ? 1 : 0;
              const level = item.limit === null || !item.available ? 'quiet' : ratio >= 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok';
              const status = item.limit === null ? '未设置' : !item.available ? '尚无数据' : level === 'over' ? '超出预算' : level === 'warn' ? '接近预算' : '正常';
              return (
                <div className={`usage-budget-item usage-budget-${level}`} key={item.metric}>
                  <div className="usage-budget-item-head"><span>{item.label}</span><strong>{status}</strong></div>
                  <div className="usage-budget-numbers">
                    <strong>{item.available || item.metric === 'runs' ? item.format(item.used) : '—'}</strong>
                    <span>{item.limit === null ? '没有设置预算' : `/ ${item.format(item.limit)}`}</span>
                  </div>
                  <div className="usage-budget-track" aria-hidden="true">
                    <i style={{ width: `${item.limit === null || !item.available ? 0 : Math.min(100, Math.round(ratio * 100))}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="usage-budget-empty">
            <p>还没有设置本月预算。给运行轮次、Token 或费用定个上限，账本会在用到 80% 时提醒，超过 100% 时告警。</p>
            <span>预算按自然月统计，不受上方时间筛选影响。</span>
          </div>
        )}
        {hasBudget && !editingBudget ? <p className="usage-budget-footnote">预算按自然月统计，不受上方时间筛选影响。Token 与费用只有在已有对应数据的运行上才能计算。</p> : null}
      </section>

      <section className="paper-sheet usage-section usage-rings-section reveal reveal-delay-2">
        <div className="panel-heading panel-heading-plain">
          <div>
            <div className="eyebrow">YEAR RINGS · 林地年轮</div>
            <h2>时间留下的纹路</h2>
          </div>
          <span className="usage-section-note">当前筛选范围 · 每日运行</span>
        </div>
        <UsageRings daily={report.daily} />
      </section>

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
                    <span><strong>{agent.tokenAvailableRuns > 0 ? formatTokens(agent.totalTokens) : '—'}</strong> Token</span>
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
                    <span><strong>{model.tokenAvailableRuns > 0 ? formatTokens(model.totalTokens) : '—'}</strong> Token</span>
                    <span><strong>{percentLabel(model.successRate, finishedCount(model))}</strong> 成功</span>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="usage-cost-note">
            <strong>Token 与费用</strong>
            <p>
              {totals.tokenAvailableRuns > 0
                ? `已有 token 记录的运行累计 ${formatTokens(totals.totalTokens)} token（${totals.tokenAvailableRuns} 轮）；输入 ${formatTokens(totals.inputTokens)}、输出 ${formatTokens(totals.outputTokens)}、缓存读 ${formatTokens(totals.cacheReadTokens)}。`
                : '当前还没有 token 记录；新完成的 DSH 任务会从事件流里累计 step_end usage。'}
            </p>
            <p>{totals.costAvailableRuns > 0 ? `有费用数据的运行累计 ${formatCost(totals.costUsd)}（${totals.costAvailableRuns} 轮）。` : '当前运行记录还没有可用的费用数据。'}DSH 0.3 提供 token 用量但不返回精确金额；费用只汇总已有 cost_usd 的历史记录，不做估算。</p>
          </div>
        </section>
      </div>

      <section className="paper-sheet usage-section usage-runs-section reveal reveal-delay-2">
        <div className="panel-heading panel-heading-plain">
          <div>
            <div className="eyebrow">RECENT RUNS · 最近运行</div>
            <h2>刚刚动过的手</h2>
          </div>
          <span className="usage-section-note">当前范围内最近 {recentRuns.length} 轮 · 全部历史保留在本机</span>
        </div>
        {recentRuns.length === 0 ? (
          <p className="muted-note">这个时间范围里还没有运行记录。</p>
        ) : (
          <div className="usage-run-list">
            {recentRuns.map((run) => (
              <Link to={run.taskId ? `/tasks/${run.taskId}` : '/group'} key={run.id} className="usage-run-row">
                <span className="usage-run-code">{run.taskCode}</span>
                <span className="usage-run-title">{run.taskTitle}</span>
                <span className="usage-run-agent">{run.agentName}</span>
                <span className="usage-run-model">{run.modelLabel}</span>
                <StatusPill status={run.status} kind="run" />
                <span className="usage-run-num">{formatDuration(run.durationMs)}</span>
                <span className="usage-run-num">{run.numTurns ? `${run.numTurns} 回合` : '—'}</span>
                <span className="usage-run-num usage-run-token">{run.totalTokens !== null ? formatTokens(run.totalTokens) : '—'}</span>
                <span className="usage-run-date">{formatDateTime(run.createdAt)}</span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
