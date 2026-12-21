import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CalendarClock, Check, LoaderCircle, Pause, Play, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { Agent, PlanDraft, Priority, Schedule, ScheduleCadence, ScheduleOccurrence } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useScheduling } from '../data';
import { formatDateTime } from '../lib/format';
import { useUi } from '../ui-context';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const PRIORITY_LABEL: Record<string, string> = { high: '要紧', normal: '寻常', low: '从容' };
const STATUS_LABEL: Record<string, string> = {
  started: '已创建并开工',
  created: '已创建任务',
  skipped: '已跳过',
  error: '没有成功',
  pending: '处理中',
};

function cadenceLabel(cadence: ScheduleCadence): string {
  const time = cadence.time || '09:00';
  if (cadence.type === 'interval') return `每隔 ${cadence.intervalHours ?? 1} 小时`;
  if (cadence.type === 'weekdays') return `工作日 ${time}`;
  if (cadence.type === 'weekly') return `每周${WEEKDAYS[cadence.weekday ?? 1]} ${time}`;
  return `每天 ${time}`;
}

interface ScheduleForm {
  name: string;
  title: string;
  brief: string;
  acceptance: string;
  assigneeAgentId: string;
  priority: Priority;
  cadenceType: ScheduleCadence['type'];
  time: string;
  weekday: number;
  intervalHours: string;
  autoStart: boolean;
}

function initialForm(agents: Agent[]): ScheduleForm {
  return {
    name: '',
    title: '',
    brief: '',
    acceptance: '',
    assigneeAgentId: agents.find((agent) => !agent.retiredAt)?.id ?? '',
    priority: 'normal',
    cadenceType: 'daily',
    time: '09:00',
    weekday: 1,
    intervalHours: '4',
    autoStart: true,
  };
}

export function SchedulingPanel({ projectId, agents, onClose }: { projectId: string; agents: Agent[]; onClose: () => void }) {
  const query = useScheduling(projectId);
  const queryClient = useQueryClient();
  const { toast } = useUi();
  const activeAgents = agents.filter((agent) => !agent.retiredAt);
  const [busy, setBusy] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<ScheduleForm>(() => initialForm(activeAgents));

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['scheduling', projectId] }),
      queryClient.invalidateQueries({ queryKey: ['project', projectId] }),
      queryClient.invalidateQueries({ queryKey: ['bootstrap'] }),
    ]);
  }

  async function runAction(key: string, action: () => Promise<unknown>, success?: string) {
    if (busy) return;
    setBusy(key);
    try {
      await action();
      await refresh();
      if (success) toast(success, 'success');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  }

  function updateConfig(patch: Record<string, unknown>, success?: string) {
    return runAction('config', () => api('PATCH', `/api/projects/${projectId}/scheduling-config`, patch), success);
  }

  function toggleSchedule(schedule: Schedule) {
    return runAction(`toggle-${schedule.id}`, () => api('PATCH', `/api/schedules/${schedule.id}`, { enabled: !schedule.enabled }), schedule.enabled ? '定时计划已暂停。' : '定时计划已恢复。');
  }

  function deleteSchedule(schedule: Schedule) {
    if (!window.confirm(`删除定时计划「${schedule.name}」吗？已创建过的任务会保留。`)) return Promise.resolve();
    return runAction(`delete-${schedule.id}`, async () => {
      await api('DELETE', `/api/schedules/${schedule.id}`);
    }, '定时计划已删除。');
  }

  function runNow(schedule: Schedule) {
    return runAction(`now-${schedule.id}`, () => api('POST', `/api/schedules/${schedule.id}/run-now`, {}), '定时计划已立即运行一次。');
  }

  async function createSchedule(event: FormEvent) {
    event.preventDefault();
    const cadence: ScheduleCadence =
      form.cadenceType === 'interval'
        ? { type: 'interval', intervalHours: Math.max(0.001, Number(form.intervalHours) || 1) }
        : form.cadenceType === 'weekly'
          ? { type: 'weekly', time: form.time || '09:00', weekday: form.weekday }
          : { type: form.cadenceType, time: form.time || '09:00' };
    await runAction(
      'create',
      async () => {
        await api('POST', `/api/projects/${projectId}/schedules`, {
          name: form.name,
          title: form.title,
          brief: form.brief,
          acceptance: form.acceptance,
          assigneeAgentId: form.assigneeAgentId,
          priority: form.priority,
          autoStart: form.autoStart,
          cadence,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local',
        });
        setShowForm(false);
        setForm(initialForm(activeAgents));
      },
      '定时计划已创建。',
    );
  }

  async function approveDraft(draft: PlanDraft) {
    if (busy) return;
    setBusy(`approve-${draft.id}`);
    try {
      const result = await api<{ applied: { tasks: unknown[]; schedules: unknown[] } }>('POST', `/api/plan-drafts/${draft.id}/approve`, {});
      await refresh();
      toast(`已确认启用「${draft.title}」：新增 ${result.applied.tasks.length} 项任务、${result.applied.schedules.length} 条定时计划。`, 'success');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  }

  function dismissDraft(draft: PlanDraft) {
    return runAction(`dismiss-${draft.id}`, () => api('POST', `/api/plan-drafts/${draft.id}/dismiss`, {}), '已忽略这份计划草案。');
  }

  const report = query.data;
  const pendingDrafts = report?.planDrafts.filter((draft) => draft.status === 'pending') ?? [];

  return (
    <section className="paper-sheet scheduling-panel" aria-label="自动调度">
      <div className="scheduling-head">
        <div>
          <div className="eyebrow">AUTO DISPATCH · 自动调度</div>
          <h2>让准备好的事，自己往下走</h2>
          <p>自动开工，但不会自动验收。到待验收就会停下来，等你过目。</p>
        </div>
        <button type="button" className="scheduling-close" aria-label="关闭自动调度" onClick={onClose}><X size={16} /></button>
      </div>

      {query.isLoading ? (
        <div className="scheduling-loading"><LoaderCircle size={18} className="spin" /> 正在读取调度状态…</div>
      ) : query.isError || !report ? (
        <div className="scheduling-loading"><AlertCircle size={17} /> 调度状态暂时没有回应。<button type="button" className="text-button" onClick={() => void query.refetch()}><RefreshCw size={13} /> 重试</button></div>
      ) : (
        <>
          <div className="scheduling-config">
            <label className="scheduling-check">
              <input
                type="checkbox"
                checked={report.config.autoDispatchEnabled}
                disabled={Boolean(busy)}
                onChange={(event) => void updateConfig({ autoDispatchEnabled: event.target.checked }, event.target.checked ? '已开启自动接力。' : '已关闭自动接力。')}
              />
              <span><strong>自动接力</strong><small>已指派、依赖全部验收通过的任务会在名额内自动开工</small></span>
            </label>
            <label className="scheduling-concurrency">
              <span>同时最多</span>
              <select
                aria-label="同时运行的自动任务上限"
                value={report.config.maxConcurrentRuns}
                disabled={Boolean(busy)}
                onChange={(event) => void updateConfig({ maxConcurrentRuns: Number(event.target.value) }, '并发上限已保存。')}
              >
                {[1, 2, 3, 4, 5].map((count) => <option key={count} value={count}>{count} 项</option>)}
              </select>
            </label>
            <button
              type="button"
              className={`btn btn-quiet scheduling-pause ${report.config.schedulerPaused ? 'is-paused' : ''}`}
              disabled={Boolean(busy)}
              onClick={() => void updateConfig({ schedulerPaused: !report.config.schedulerPaused }, report.config.schedulerPaused ? '自动调度已恢复。' : '自动调度已全部暂停。')}
            >
              {report.config.schedulerPaused ? <Play size={14} /> : <Pause size={14} />}
              {report.config.schedulerPaused ? '恢复全部调度' : '暂停全部调度'}
            </button>
          </div>
          <div className="scheduling-state">
            <span>正在运行 <strong>{report.state.activeRuns}</strong> / {report.config.maxConcurrentRuns}</span>
            <span>可接力 <strong>{report.state.readyCount}</strong> 项</span>
            {report.config.schedulerPaused ? <span className="is-warn">自动调度已暂停</span> : null}
            {report.state.budgetBlocked ? <span className="is-warn" title={report.state.budgetMessage}><AlertCircle size={12} /> 预算已到上限，自动开工已停</span> : null}
          </div>

          {pendingDrafts.length > 0 ? (
            <div className="plan-drafts">
              <div className="scheduling-section-head">
                <div><div className="eyebrow">PROPOSED PLANS · 待确认草案</div><h3>大雁递来的下一步</h3></div>
                <span className="plan-draft-count">{pendingDrafts.length} 份待确认</span>
              </div>
              {pendingDrafts.map((draft) => (
                <article key={draft.id} className="plan-draft-card">
                  <div className="plan-draft-head">
                    <strong>{draft.title}</strong>
                    <span>{draft.agentName} 提议 · {formatDateTime(draft.createdAt)}</span>
                  </div>
                  {draft.summary ? <p className="plan-draft-summary">{draft.summary}</p> : null}
                  {draft.tasks.length > 0 ? (
                    <div className="plan-draft-block">
                      <span>后续任务 · {draft.tasks.length}</span>
                      <ul>
                        {draft.tasks.map((task) => (
                          <li key={task.key}>
                            <strong>{task.title}</strong>
                            <small>
                              {agents.find((agent) => agent.id === task.assigneeAgentId)?.name ?? '未指派同事'} · {PRIORITY_LABEL[task.priority]}
                              {task.dependsOn.length > 0 ? ` · 先等 ${task.dependsOn.join('、')}` : ''}
                            </small>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {draft.schedules.length > 0 ? (
                    <div className="plan-draft-block">
                      <span>定时计划 · {draft.schedules.length}</span>
                      <ul>
                        {draft.schedules.map((schedule) => (
                          <li key={`${schedule.name}-${schedule.title}`}>
                            <strong>{schedule.name}：{schedule.title}</strong>
                            <small>
                              {cadenceLabel(schedule.cadence)} · {agents.find((agent) => agent.id === schedule.assigneeAgentId)?.name ?? '未知同事'}
                              {schedule.autoStart ? ' · 创建后立即开工' : ' · 只创建任务'}
                            </small>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  <div className="plan-draft-actions">
                    <button type="button" className="btn btn-quiet" disabled={Boolean(busy)} onClick={() => void dismissDraft(draft)}>忽略</button>
                    <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={() => void approveDraft(draft)}>
                      {busy === `approve-${draft.id}` ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />} 确认启用
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : null}

          <div className="scheduling-section-head">
            <div><div className="eyebrow">SCHEDULED TASKS · 定时任务</div><h3>按时间种下任务</h3></div>
            <button type="button" className="btn btn-quiet" onClick={() => setShowForm((value) => !value)}>
              {showForm ? <X size={14} /> : <Plus size={14} />} {showForm ? '收起' : '新建计划'}
            </button>
          </div>

          {showForm ? (
            <form className="schedule-creator" onSubmit={(event) => void createSchedule(event)}>
              <div className="schedule-form-grid">
                <label><span>计划名称</span><input required maxLength={60} placeholder="例如：每日巡检" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
                <label><span>任务标题</span><input required maxLength={100} placeholder="例如：整理昨天的交付记录" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
                <label><span>交给谁</span><select required value={form.assigneeAgentId} onChange={(event) => setForm({ ...form, assigneeAgentId: event.target.value })}>{activeAgents.length === 0 ? <option value="">还没有在岗同事</option> : null}{activeAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
                <label><span>急缓</span><select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value as Priority })}><option value="normal">寻常</option><option value="high">要紧</option><option value="low">从容</option></select></label>
                <label><span>频率</span><select value={form.cadenceType} onChange={(event) => setForm({ ...form, cadenceType: event.target.value as ScheduleCadence['type'] })}><option value="daily">每天</option><option value="weekdays">工作日</option><option value="weekly">每周</option><option value="interval">每隔几小时</option></select></label>
                {form.cadenceType === 'weekly' ? <label><span>星期几</span><select value={form.weekday} onChange={(event) => setForm({ ...form, weekday: Number(event.target.value) })}>{WEEKDAYS.map((label, index) => <option key={label} value={index}>{label}</option>)}</select></label> : null}
                {form.cadenceType === 'interval' ? <label><span>每隔几小时</span><input type="number" min="0.001" max="168" step="any" required value={form.intervalHours} onChange={(event) => setForm({ ...form, intervalHours: event.target.value })} /></label> : <label><span>时间（本机时区）</span><input type="time" required value={form.time} onChange={(event) => setForm({ ...form, time: event.target.value })} /></label>}
              </div>
              <label className="schedule-wide"><span>任务说明</span><textarea rows={2} placeholder="可选：补充背景和范围" value={form.brief} onChange={(event) => setForm({ ...form, brief: event.target.value })} /></label>
              <label className="schedule-wide"><span>验收标准</span><textarea rows={2} placeholder="可选：写清什么算完成" value={form.acceptance} onChange={(event) => setForm({ ...form, acceptance: event.target.value })} /></label>
              <div className="schedule-create-row">
                <label className="scheduling-check"><input type="checkbox" checked={form.autoStart} onChange={(event) => setForm({ ...form, autoStart: event.target.checked })} /><span><strong>创建后立即开工</strong><small>仍受并发与预算限制；项目自动接力开启时，留在待办的任务也会被自动接力</small></span></label>
                <button type="submit" className="btn btn-primary" disabled={Boolean(busy) || activeAgents.length === 0}>{busy === 'create' ? <LoaderCircle size={15} className="spin" /> : <CalendarClock size={15} />} 创建定时计划</button>
              </div>
            </form>
          ) : null}

          {report.schedules.length === 0 ? (
            <p className="schedule-empty">还没有定时计划。可以按天、按工作日、按周或每隔几小时，让一项任务自动出现在任务板上。</p>
          ) : (
            <div className="schedule-list">
              {report.schedules.map((schedule) => {
                const agent = agents.find((item) => item.id === schedule.assigneeAgentId);
                const occurrence = report.recentOccurrences.find((item: ScheduleOccurrence) => item.scheduleId === schedule.id && item.scheduledFor !== '' && !item.scheduledFor.startsWith('manual:'));
                return (
                  <article key={schedule.id} className={`schedule-card ${schedule.enabled ? '' : 'is-paused'}`}>
                    <div className="schedule-card-main">
                      <div className="schedule-card-top"><strong>{schedule.name}</strong><span className="schedule-cadence">{cadenceLabel(schedule.cadence)}</span>{!schedule.enabled ? <span className="schedule-badge">已暂停</span> : null}</div>
                      <p className="schedule-task-title">{schedule.title}</p>
                      <p className="schedule-meta">{agent?.name ?? '未指派同事'} · 下次 {formatDateTime(schedule.nextRunAt)}</p>
                      {schedule.lastStatus ? (
                        <p className={`schedule-last ${schedule.lastStatus === 'error' || schedule.lastStatus === 'skipped' ? 'is-warn' : ''}`}>
                          {STATUS_LABEL[schedule.lastStatus] ?? schedule.lastStatus}
                          {schedule.lastRunAt ? ` · ${formatDateTime(schedule.lastRunAt)}` : ''}
                          {schedule.lastError ? ` · ${schedule.lastError}` : ''}
                          {schedule.lastTaskId ? <> · <Link to={`/tasks/${schedule.lastTaskId}`} className="text-link">查看任务</Link></> : null}
                        </p>
                      ) : null}
                      {occurrence && occurrence.error && !schedule.lastError ? <p className="schedule-last is-warn">{occurrence.error}</p> : null}
                    </div>
                    <div className="schedule-actions">
                      <button type="button" className="btn btn-quiet" disabled={Boolean(busy)} onClick={() => void runNow(schedule)} title="立即创建并尝试开工一次"><Play size={13} /> 立即运行</button>
                      <button type="button" className="btn btn-quiet" disabled={Boolean(busy)} onClick={() => void toggleSchedule(schedule)}>{schedule.enabled ? '暂停' : '启用'}</button>
                      <button type="button" className="btn btn-quiet schedule-delete" disabled={Boolean(busy)} onClick={() => void deleteSchedule(schedule)} aria-label={`删除定时计划 ${schedule.name}`}><Trash2 size={14} /></button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
