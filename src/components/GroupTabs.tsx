import { NavLink } from 'react-router-dom';
import { useUi } from '../ui-context';

const TABS = [
  { to: '/group', label: '群聊' },
  { to: '/tasks', label: '任务' },
  { to: '/deliveries', label: '交付' },
  { to: '/usage', label: '账本' },
];

const TOOL_TABS = [
  { to: '/roles', label: '成员' },
  { to: '/runtimes', label: '运行' },
];

export function GroupTabs() {
  const { currentProjectId } = useUi();
  if (!currentProjectId) return null;
  return (
    <nav className="group-tabs" aria-label="群内页面">
      {TABS.map((tab) => (
        <NavLink key={tab.to} to={tab.to} className={({ isActive }) => `group-tab ${isActive ? 'is-active' : ''}`}>
          {tab.label}
        </NavLink>
      ))}
      <span className="group-tab-divider" aria-hidden="true" />
      {TOOL_TABS.map((tab) => (
        <NavLink key={tab.to} to={tab.to} className={({ isActive }) => `group-tab group-tab-utility ${isActive ? 'is-active' : ''}`}>
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
