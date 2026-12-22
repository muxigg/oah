import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Activity, Archive, BarChart3, BookOpen, ClipboardList, DatabaseBackup, Home, MessageSquareText, Plug, Plus, Settings2, TreePine } from 'lucide-react';
import { useBootstrap } from '../data';
import { useUi } from '../ui-context';
import { SproutMark } from './FieldStamp';
import { NotificationToggle } from './NotificationToggle';
import { ThemeSwitcher } from './ThemeSwitcher';

const NAV = [
  { to: '/', label: '栖息地', hint: '今日的林地', icon: Home, end: true },
  { to: '/group', label: '群聊', hint: '大雁与同事', icon: MessageSquareText, end: false },
  { to: '/tasks', label: '任务板', hint: '安排与验收', icon: ClipboardList, end: false },
  { to: '/archive', label: '归档架', hint: '收好的旧任务', icon: Archive, end: false },
  { to: '/usage', label: '用量账本', hint: '轮次与耗时', icon: BarChart3, end: false },
  { to: '/runtimes', label: '运行方式', hint: '工具与连接', icon: Plug, end: false },
  { to: '/roles', label: '角色图鉴', hint: '林地岗位志', icon: BookOpen, end: false },
];

const UTILITY_NAV = [
  { to: '/backups', label: '备份与恢复', icon: DatabaseBackup },
  { to: '/settings', label: '项目设置', icon: Settings2 },
  { to: '/diagnostics', label: '系统诊断', icon: Activity },
];

function SidebarFern() {
  return (
    <svg className="sidebar-fern" viewBox="0 0 260 340" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
        <path d="M12 335 C51 282 92 220 118 116 C124 94 134 57 152 22" />
        <path d="M47 302 C25 294 15 278 18 258 C38 264 52 280 47 302Z" />
        <path d="M56 285 C78 283 94 268 98 251 C78 252 61 265 56 285Z" />
        <path d="M72 255 C51 247 42 233 45 215 C64 222 77 238 72 255Z" />
        <path d="M82 231 C102 226 117 212 119 196 C102 198 86 211 82 231Z" />
        <path d="M94 199 C78 188 71 173 77 157 C92 167 101 183 94 199Z" />
        <path d="M104 171 C122 163 133 150 135 136 C120 139 108 151 104 171Z" />
        <path d="M113 141 C100 129 96 114 103 99 C117 109 122 125 113 141Z" />
        <path d="M128 103 C142 94 150 80 149 65 C135 70 126 85 128 103Z" />
        <path d="M139 71 C128 59 125 46 134 32 C146 43 149 57 139 71Z" />
        <path d="M153 38 C160 25 168 18 179 14 M154 37 C148 25 149 13 156 3" />
        <path d="M161 303 C188 280 210 264 238 258 M184 274 C174 257 174 244 183 232 M208 296 C226 290 239 276 242 260" opacity=".7" />
        <path d="M211 285 C222 270 224 256 216 243" opacity=".7" />
      </g>
    </svg>
  );
}

export function Sidebar() {
  const bootstrap = useBootstrap();
  const { currentProjectId, setCurrentProjectId, openDialog } = useUi();
  const navigate = useNavigate();
  const location = useLocation();
  const projects = bootstrap.data?.projects ?? [];
  const current = projects.find((p) => p.id === currentProjectId);

  return (
    <aside className="sidebar">
      <div className="sidebar-texture" aria-hidden="true" />
      <SidebarFern />
      <div className="sidebar-inner">
        <NavLink to="/" className="brand" aria-label="回到栖息地">
          <span className="brand-mark">
            <SproutMark size={31} color="#F4E8D0" />
          </span>
          <span className="brand-words">
            <span className="brand-cn">林地</span>
            <span className="brand-en">WOODLAND</span>
          </span>
        </NavLink>
        <p className="sidebar-motto">把每位同事，放在适合它的树梢上。</p>

        <nav className="sidebar-nav" aria-label="主导航">
          <div className="sidebar-section-label">巡林</div>
          {NAV.map(({ to, label, hint, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `nav-item ${isActive ? 'is-active' : ''}`}
            >
              <span className="nav-icon">
                <Icon size={18} strokeWidth={1.7} />
              </span>
              <span className="nav-text">
                <span className="nav-label">{label}</span>
                <span className="nav-hint">{hint}</span>
              </span>
              {to === '/tasks' && current && current.openCount > 0 ? <span className="nav-count">{current.openCount}</span> : null}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-projects">
          <div className="sidebar-section-row">
            <div className="sidebar-section-label">栖息地</div>
            <button
              type="button"
              className="sidebar-add-project"
              aria-label="连接一个新的 Git 仓库"
              title="连接新的 Git 仓库"
              onClick={() => openDialog({ type: 'add-project' })}
            >
              <Plus size={15} />
            </button>
          </div>
          {projects.length === 0 ? (
            <p className="sidebar-empty-projects">还没有栖息地。连上一个仓库，把第一把椅子摆好。</p>
          ) : (
            <ul className="project-list">
              {projects.map((p) => {
                const active = p.id === currentProjectId;
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      className={`project-item ${active ? 'is-active' : ''}`}
                      onClick={() => {
                        if (!active) {
                          setCurrentProjectId(p.id);
                          if (
                            location.pathname.startsWith('/colleagues') ||
                            location.pathname.startsWith('/archive') ||
                            location.pathname.startsWith('/usage') ||
                            location.pathname.startsWith('/runtimes') ||
                            location.pathname.startsWith('/backups') ||
                            location.pathname.startsWith('/settings') ||
                            location.pathname.startsWith('/diagnostics') ||
                            /^\/tasks\/.+/.test(location.pathname)
                          ) {
                            navigate('/');
                          }
                        }
                      }}
                    >
                      <span className="project-leaf">
                        <TreePine size={14} strokeWidth={1.8} />
                      </span>
                      <span className="project-name">{p.name}</span>
                      {p.isDemo ? <span className="project-demo">示例</span> : null}
                      <span className="project-open">{p.openCount > 0 ? `${p.openCount} 项在途` : '安静'}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="sidebar-foot">
          <div className="sidebar-utility-nav" role="group" aria-label="工具与设置">
            {UTILITY_NAV.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) => `sidebar-tool-item ${isActive ? 'is-active' : ''}`}
                aria-label={label}
                title={label}
              >
                <Icon size={16} strokeWidth={1.7} />
              </NavLink>
            ))}
          </div>
          <ThemeSwitcher />
          <NotificationToggle />
          <div className="local-status">
            <span className="local-pulse" />
            <span>
              <strong>本地林地</strong>
              <small>数据只留在这台电脑</small>
            </span>
          </div>
          <div className="sidebar-version">FIELD KIT · v{bootstrap.data?.app.version || '0.1.0'}</div>
        </div>
      </div>
    </aside>
  );
}
