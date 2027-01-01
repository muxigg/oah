import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useBootstrap } from './data';
import { UiContext, type DialogState, type ToastItem, type UiContextValue } from './ui-context';
import { Sidebar } from './components/Sidebar';
import { SproutMark } from './components/FieldStamp';
import { DialogHost } from './dialogs/Dialogs';
import Dashboard from './pages/Dashboard';
import TaskBoard from './pages/TaskBoard';
import TaskDetailPage from './pages/TaskDetail';
import RoleGuide from './pages/RoleGuide';
import AgentProfile from './pages/AgentProfile';
import ArchivePage from './pages/Archive';
import UsagePage from './pages/Usage';
import RuntimesPage from './pages/Runtimes';
import BackupsPage from './pages/Backups';
import ProjectSettingsPage from './pages/ProjectSettings';
import DiagnosticsPage from './pages/Diagnostics';
import GroupRoom from './pages/GroupRoom';
import DeliveriesPage from './pages/Deliveries';
import NotificationWatcher from './components/NotificationWatcher';
import CommandPalette from './components/CommandPalette';
import { SERVER_EVENT } from './notifications';
import { projectDeletionRefreshesPaused } from './lib/projectDeletion';

const STORAGE_KEY = 'woodland:project';
const LEGACY_STORAGE_KEY = 'woodland-crew:project';

function BootSplash() {
  return (
    <div className="boot-splash">
      <div className="boot-splash-mark">
        <SproutMark size={42} color="#F4E8D0" />
      </div>
      <div className="boot-splash-title">林地</div>
      <div className="boot-splash-sub">WOODLAND</div>
      <p>林地正在醒来…</p>
    </div>
  );
}

function BootError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="boot-error">
      <div className="boot-splash-mark"><SproutMark size={42} color="#F4E8D0" /></div>
      <h1>没能叫醒林地。</h1>
      <p>本地工作台暂时没有回应。确认服务还在运行，再试一次。</p>
      <button type="button" className="btn btn-primary" onClick={onRetry}>再试一次</button>
    </div>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
}

function ToastStack({ items, dismiss }: { items: ToastItem[]; dismiss: (id: number) => void }) {
  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {items.map((item) => {
        const Icon = item.tone === 'error' ? AlertCircle : item.tone === 'success' ? CheckCircle2 : Info;
        return (
          <div key={item.id} className={`toast toast-${item.tone}`} role={item.tone === 'error' ? 'alert' : 'status'}>
            <span className="toast-icon"><Icon size={18} /></span>
            <span className="toast-message">{item.message}</span>
            <button type="button" className="toast-close" aria-label="关闭通知" onClick={() => dismiss(item.id)}>
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export default function App() {
  const queryClient = useQueryClient();
  const bootstrap = useBootstrap();
  const [currentProjectId, setCurrentProjectIdState] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) || window.localStorage.getItem(LEGACY_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [dialog, setDialog] = useState<DialogState>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastCounter = useRef(0);

  const setCurrentProjectId = useCallback((id: string | null) => {
    setCurrentProjectIdState(id);
    try {
      if (id) window.localStorage.setItem(STORAGE_KEY, id);
      else window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      /* private mode, not essential */
    }
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    if (!currentProjectId) return;
    try {
      if (!window.localStorage.getItem(STORAGE_KEY)) window.localStorage.setItem(STORAGE_KEY, currentProjectId);
      if (window.localStorage.getItem(LEGACY_STORAGE_KEY)) window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      /* private mode, not essential */
    }
  }, [currentProjectId]);

  const toast = useCallback(
    (message: string, tone: ToastItem['tone'] = 'success') => {
      const id = ++toastCounter.current;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      window.setTimeout(() => dismissToast(id), tone === 'error' ? 6500 : 4200);
    },
    [dismissToast],
  );

  const openDialog = useCallback((next: Exclude<DialogState, null>) => setDialog(next), []);
  const closeDialog = useCallback(() => setDialog(null), []);

  useEffect(() => {
    const projects = bootstrap.data?.projects;
    if (!projects) return;
    if (projects.length === 0) {
      if (currentProjectId !== null) setCurrentProjectIdState(null);
      return;
    }
    if (!currentProjectId || !projects.some((p) => p.id === currentProjectId)) {
      setCurrentProjectId(projects[0].id);
    }
  }, [bootstrap.data?.projects, currentProjectId, setCurrentProjectId]);

  useEffect(() => {
    const source = new EventSource('/api/stream');
    let timer: number | undefined;
    source.onmessage = (event) => {
      let data: any;
      try {
        data = JSON.parse(event.data);
        window.dispatchEvent(new CustomEvent(SERVER_EVENT, { detail: data }));
      } catch {
        /* malformed heartbeat or event: ignore for notifications */
        return;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        // A pending SSE invalidation from before the delete click must not
        // refetch a project that is currently being removed.
        if (projectDeletionRefreshesPaused()) return;
        if (data?.reason === 'project.deleted' && typeof data.projectId === 'string') {
          // Project-scoped components may still be mounted until the selection
          // updates. Refreshing their deleted project id would produce a 404,
          // so only refresh the bootstrap list; the selection effect then
          // swaps to another habitat (or none) and unmounts the old queries.
          void queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
          return;
        }
        queryClient.invalidateQueries();
      }, 160);
    };
    return () => {
      window.clearTimeout(timer);
      source.close();
    };
  }, [queryClient]);

  const value: UiContextValue = useMemo(
    () => ({
      currentProjectId,
      setCurrentProjectId,
      dialog,
      openDialog,
      closeDialog,
      toast,
      toasts,
      dismissToast,
    }),
    [currentProjectId, setCurrentProjectId, dialog, openDialog, closeDialog, toast, toasts, dismissToast],
  );

  if (bootstrap.isLoading) return <BootSplash />;
  if (bootstrap.isError || !bootstrap.data) {
    return <BootError onRetry={() => window.location.reload()} />;
  }

  return (
    <UiContext.Provider value={value}>
      <ScrollToTop />
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <div className="app-shell">
        <Sidebar />
        <main className="main-area" id="main-content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/group" element={<GroupRoom />} />
            <Route path="/deliveries" element={<DeliveriesPage />} />
            <Route path="/tasks" element={<TaskBoard />} />
            <Route path="/tasks/:taskId" element={<TaskDetailPage />} />
            <Route path="/archive" element={<ArchivePage />} />
            <Route path="/usage" element={<UsagePage />} />
            <Route path="/runtimes" element={<RuntimesPage />} />
            <Route path="/backups" element={<BackupsPage />} />
            <Route path="/settings" element={<ProjectSettingsPage />} />
            <Route path="/diagnostics" element={<DiagnosticsPage />} />
            <Route path="/roles" element={<RoleGuide />} />
            <Route path="/colleagues/:agentId" element={<AgentProfile />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      <NotificationWatcher />
      <CommandPalette />
      <DialogHost />
      <ToastStack items={toasts} dismiss={dismissToast} />
    </UiContext.Provider>
  );
}
