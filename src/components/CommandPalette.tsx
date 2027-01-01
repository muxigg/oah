import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { SPECIES } from '../../shared/species';
import type { TaskStatus } from '../../shared/types';
import { useBootstrap, useProjectBundle } from '../data';
import { runtimeShort } from '../lib/format';
import { useUi } from '../ui-context';

export const OPEN_COMMAND_PALETTE_EVENT = 'woodland:open-command-palette';

type PaletteKind = 'page' | 'action' | 'task' | 'person' | 'role';

interface PaletteItem {
  id: string;
  kind: PaletteKind;
  label: string;
  sub: string;
  keywords: string;
  to?: string;
  run?: () => void;
}

const KIND_LABEL: Record<PaletteKind, string> = {
  page: '页面',
  action: '操作',
  task: '任务',
  person: '同事',
  role: '岗位',
};

const TASK_STATUS: Record<TaskStatus, string> = {
  todo: '待办',
  in_progress: '进行中',
  awaiting_review: '待验收',
  done: '已完成',
  blocked: '卡住',
};

const PAGE_ITEMS: Array<{ label: string; sub: string; to: string }> = [
  { label: '栖息地', sub: '今日的林地', to: '/' },
  { label: '群聊', sub: '和大雁、同事说话，或 @ 直接派任务', to: '/group' },
  { label: '交付', sub: '待你验收的交付与最近已完成', to: '/deliveries' },
  { label: '任务板', sub: '安排与验收', to: '/tasks' },
  { label: '归档架', sub: '收好的旧任务', to: '/archive' },
  { label: '用量账本', sub: '轮次、Token 与预算', to: '/usage' },
  { label: 'Agent 配置', sub: '模型与运行方式', to: '/runtimes' },
  { label: '备份与恢复', sub: '数据与快照', to: '/backups' },
  { label: '项目设置', sub: '测试与命令、工作树清理', to: '/settings' },
  { label: '系统诊断', sub: '环境与检查', to: '/diagnostics' },
  { label: '角色图鉴', sub: '林地岗位志', to: '/roles' },
];

export default function CommandPalette() {
  const navigate = useNavigate();
  const bootstrap = useBootstrap();
  const { currentProjectId, openDialog } = useUi();
  const bundle = useProjectBundle(currentProjectId);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((current) => !current);
        setQuery('');
      } else if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    const onOpen = () => {
      setOpen(true);
      setQuery('');
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previous;
    };
  }, [open]);

  const items = useMemo(() => {
    const all: PaletteItem[] = PAGE_ITEMS.map((page, index) => ({
      id: `page-${index}`,
      kind: 'page',
      label: page.label,
      sub: page.sub,
      keywords: `${page.label} ${page.sub}`,
      to: page.to,
    }));
    all.push(
      {
        id: 'action-new-task',
        kind: 'action',
        label: '安排新任务',
        sub: '打开一张新的委托书',
        keywords: '安排 新建 创建 任务 new task',
        run: () => openDialog({ type: 'new-task' }),
      },
      {
        id: 'action-hire',
        kind: 'action',
        label: '招募一位同事',
        sub: '从岗位图鉴请一位新同事',
        keywords: '招募 新同事 录用 加入 hire',
        run: () => openDialog({ type: 'hire' }),
      },
    );
    if (bundle.data) {
      const agents = bundle.data.agents;
      const roles = bootstrap.data?.roles ?? [];
      for (const task of [...bundle.data.tasks, ...bundle.data.archivedTasks]) {
        const assignee = agents.find((agent) => agent.id === task.assigneeAgentId);
        all.push({
          id: `task-${task.id}`,
          kind: 'task',
          label: `${task.code} · ${task.title}`,
          sub: `${assignee?.name ?? '未指派'} · ${TASK_STATUS[task.status] ?? task.status}${task.archivedAt ? ' · 已归档' : ''}`,
          keywords: `${task.code} ${task.title} ${task.brief} ${task.acceptance} ${assignee?.name ?? ''}`,
          to: `/tasks/${task.id}`,
        });
      }
      for (const agent of agents) {
        const role = roles.find((candidate) => candidate.id === agent.roleId);
        const species = role ? SPECIES[role.species] : null;
        all.push({
          id: `agent-${agent.id}`,
          kind: 'person',
          label: `同事 · ${agent.name}`,
          sub: `${species?.callName ?? '物种'} · ${role?.title ?? '未分配岗位'} · ${runtimeShort(agent.runtime)}${agent.retiredAt ? ' · 已离职' : ''}`,
          keywords: `${agent.name} ${species?.callName ?? ''} ${role?.title ?? ''} ${runtimeShort(agent.runtime)}`,
          to: `/colleagues/${agent.id}`,
        });
      }
      for (const role of roles) {
        const species = SPECIES[role.species];
        all.push({
          id: `role-${role.id}`,
          kind: 'role',
          label: `${species?.callName ?? role.species} · ${role.title}`,
          sub: role.isBuiltin ? '岗位图鉴 · 内置岗位' : '岗位图鉴 · 自定义岗位',
          keywords: `${role.title} ${species?.callName ?? ''} ${role.tagline} ${role.mission} ${role.isBuiltin ? '内置' : '自定义'}`,
          to: '/roles',
        });
      }
    }
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? all.filter((item) => `${item.label} ${item.sub} ${item.keywords}`.toLowerCase().includes(needle))
      : all;
    return filtered.slice(0, 60);
  }, [bootstrap.data?.roles, bundle.data, openDialog, query]);

  useEffect(() => {
    setSelected(0);
  }, [open, query]);

  function choose(item: PaletteItem | undefined) {
    if (!item) return;
    setOpen(false);
    setQuery('');
    if (item.run) item.run();
    else if (item.to) navigate(item.to);
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((index) => Math.min(index + 1, Math.max(0, items.length - 1)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(items[Math.min(selected, Math.max(0, items.length - 1))]);
    }
  }

  if (!open) return null;
  const activeIndex = Math.min(selected, Math.max(0, items.length - 1));
  return (
    <div
      className="command-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <section className="command-palette" role="dialog" aria-modal="true" aria-label="快速跳转">
        <div className="command-search-row">
          <Search size={18} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="跳转到任务、同事、岗位或页面…"
            aria-label="搜索跳转目标"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="command-results" role="listbox" aria-label="跳转结果">
          {items.length === 0 ? (
            <div className="command-empty">
              <Search size={22} strokeWidth={1.4} />
              <p>没有找到「{query.trim()}」。试试任务编号、同事名字或页面名称。</p>
            </div>
          ) : (
            items.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                className={`command-item ${index === activeIndex ? 'is-selected' : ''}`}
                onMouseEnter={() => setSelected(index)}
                onClick={() => choose(item)}
              >
                <span className={`command-kind is-${item.kind}`}>{KIND_LABEL[item.kind]}</span>
                <span className="command-copy">
                  <strong>{item.label}</strong>
                  <small>{item.sub}</small>
                </span>
                <span className="command-enter" aria-hidden="true">↵</span>
              </button>
            ))
          )}
        </div>
        <div className="command-foot">
          <span>↑ ↓ 选择</span>
          <span>Enter 打开</span>
          <span>Esc 关闭</span>
          <span className="command-foot-hint">Ctrl K 随时唤起</span>
        </div>
      </section>
    </div>
  );
}
