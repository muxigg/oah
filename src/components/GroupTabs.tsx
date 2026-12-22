import { NavLink } from 'react-router-dom';
import { useUi } from '../ui-context';

const TABS = [
  { to: '/group', label: '群聊' },
  { to: '/tasks', label: '任务' },
  { to: '/deliveries', label: '交付' },
  { to: '/usage', label: '账本' },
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
    </nav>
  );
}
