import type { Agent, Role, TaskSummary } from '../../shared/types';
import { SPECIES, type SpeciesId } from '../../shared/species';

export interface AgentNow {
  kind: 'working' | 'review' | 'blocked' | 'todo' | 'idle' | 'empty';
  label: string;
  tone: 'moss' | 'amber' | 'rust' | 'quiet';
  task: TaskSummary | null;
  taskLabel: string;
}

const PRIORITY_WEIGHT: Record<string, number> = { high: 0, normal: 1, low: 2 };

export function agentNow(agentId: string, tasks: TaskSummary[]): AgentNow {
  const mine = tasks
    .filter((t) => t.assigneeAgentId === agentId)
    .sort((a, b) => {
      const aLive = a.status === 'in_progress' ? 0 : 1;
      const bLive = b.status === 'in_progress' ? 0 : 1;
      if (aLive !== bLive) return aLive - bLive;
      const p = (PRIORITY_WEIGHT[a.priority] ?? 1) - (PRIORITY_WEIGHT[b.priority] ?? 1);
      if (p !== 0) return p;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  const working = mine.find((t) => t.status === 'in_progress');
  if (working) return { kind: 'working', label: '工作中', tone: 'moss', task: working, taskLabel: '正在做' };
  const review = mine.find((t) => t.status === 'awaiting_review');
  if (review) return { kind: 'review', label: '待你验收', tone: 'amber', task: review, taskLabel: '交回了' };
  const blocked = mine.find((t) => t.status === 'blocked');
  if (blocked) return { kind: 'blocked', label: '卡住了', tone: 'rust', task: blocked, taskLabel: '卡在' };
  const todo = mine.find((t) => t.status === 'todo');
  if (todo) return { kind: 'todo', label: '待开工', tone: 'quiet', task: todo, taskLabel: '待开始' };
  if (mine.length > 0) return { kind: 'idle', label: '在林间休息', tone: 'quiet', task: null, taskLabel: '' };
  return { kind: 'empty', label: '等待任务', tone: 'quiet', task: null, taskLabel: '' };
}

export function roleForAgent(agent: Agent | null | undefined, roles: Role[]): Role | null {
  if (!agent) return null;
  return roles.find((r) => r.id === agent.roleId) ?? null;
}

export function speciesMeta(role: Role | null | undefined) {
  if (!role) return null;
  return SPECIES[role.species as SpeciesId] ?? null;
}

export function agentSpecies(agent: Agent, roles: Role[]) {
  const role = roleForAgent(agent, roles);
  return role ? SPECIES[role.species] : null;
}

export function roleOrder(role: Role): number {
  const order = ['goose', 'beaver', 'bowerbird', 'woodpecker', 'owl', 'crow', 'bee', 'squirrel'];
  const index = order.indexOf(role.species);
  return index < 0 ? 99 : index;
}
