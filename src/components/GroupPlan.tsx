import type { Agent, PlanDraft, Task } from '../../shared/types';

interface Props {
  plan: PlanDraft;
  tasks: Task[];
  agents: Agent[];
  busy: boolean;
  decide: (plan: PlanDraft, approve: boolean) => void;
}

export function GroupPlan({ plan, tasks, agents, busy, decide }: Props) {
  const adoption = plan.adoption;
  return (
    <article className="group-workorder-card group-plan" id={`plan-${plan.id}`}>
      <div className="group-workorder-kicker">{plan.agentName} · {adoption ? '核对已有任务' : '待确认计划'}</div>
      <h3>{plan.title}</h3>
      {plan.summary && <p className="group-workorder-summary">{plan.summary}</p>}
      {adoption && <p className="group-plan-warning">
        {adoption.length ? '已有一组相似任务。请展开核对，接管将保留实际任务的说明、验收标准和已有成果，并从当前进度继续。'
          : '找到多组相似任务。请先核对任务板，避免重复派工。'}
      </p>}
      {plan.tasks.map((spec, i) => {
        const existing = tasks.find(t => t.id === adoption?.[i]?.id);
        const owner = agents.find(a => a.id === spec.assigneeAgentId);
        return (
          <details key={spec.key} className="group-plan-step">
            <summary><strong>{existing?.code || i + 1} · {owner?.name || '未指定'}</strong> {existing?.title || spec.title}</summary>
            {existing && <div><b>保留现有任务</b><p>{existing.brief}</p><p>验收要求　{existing.acceptance || '未填写'}</p></div>}
            <div><b>{existing ? '原草案 · ' + spec.title : '工作内容'}</b>
              <p>{spec.brief || spec.title}</p><p>验收要求　{spec.acceptance || '未填写'}</p>
              {!!spec.dependsOn.length && <p>前置任务　{spec.dependsOn.map(k => plan.tasks.find(t => t.key === k)?.title || k).join('、')}</p>}
            </div>
          </details>
        );
      })}
      {plan.schedules.map((spec, i) => <p key={i}>定时计划 · {spec.name} · {spec.cadence.type} {spec.cadence.time || spec.cadence.intervalHours + ' 小时'}</p>)}
      <div className="group-workorder-actions">
        <span>{plan.tasks.length} 项任务 · {plan.schedules.length} 条定时计划</span>
        <button className="btn btn-quiet" disabled={busy} onClick={() => decide(plan, false)}>忽略</button>
        <button className="btn btn-primary" disabled={busy || adoption?.length === 0} onClick={() => decide(plan, true)}>
          {adoption ? '接管已有任务' : '确认启用'}
        </button>
      </div>
    </article>
  );
}
