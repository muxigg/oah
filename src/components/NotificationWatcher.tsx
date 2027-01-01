import { useEffect } from 'react';
import type { Bootstrap, ProjectBundle, UsageReport, GroupChatReport } from '../../shared/types';
import {
  NOTIFICATION_CHANGED_EVENT,
  SERVER_EVENT,
  browserNotificationsEnabled,
  notificationPermissionState,
  readSeenNotificationKeys,
  showBrowserNotification,
  writeSeenNotificationKeys,
  type BrowserNotificationPayload,
} from '../notifications';
import { projectDeletionRefreshesPaused } from '../lib/projectDeletion';

const IGNORED_EVENTS = new Set(['run.event']);

function compact(text: string | null | undefined, limit = 120): string {
  const value = (text || '').replace(/\s+/g, ' ').trim();
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

async function collectNotifications(): Promise<BrowserNotificationPayload[]> {
  if (projectDeletionRefreshesPaused()) return [];
  const bootstrapResponse = await fetch('/api/bootstrap');
  if (!bootstrapResponse.ok) return [];
  const bootstrap = (await bootstrapResponse.json()) as Bootstrap;
  const items: BrowserNotificationPayload[] = [];
  for (const project of bootstrap.projects) {
    if (projectDeletionRefreshesPaused()) return items;
    const bundleResponse = await fetch(`/api/projects/${project.id}`);
    if (!bundleResponse.ok) continue;
    const bundle = (await bundleResponse.json()) as ProjectBundle;
    for (const task of bundle.tasks) {
      const run = task.latestRun;
      if (!run) continue;
      if (task.status === 'awaiting_review' && !task.workOrderId) {
        items.push({
          tag: `review:${task.id}:${run.id}`,
          title: '交付等你验收',
          body: `${task.code}「${task.title}」已交回，等你过目。`,
          url: `/tasks/${task.id}`,
        });
      } else if (task.status === 'blocked' && run.status === 'failed') {
        const reason = compact(run.error, 110);
        items.push({
          tag: `failed:${run.id}`,
          title: `「${task.code}」这一轮没走完`,
          body: reason ? `${task.title}：${reason}` : `${task.title} 卡住了，去任务页看看原因。`,
          url: `/tasks/${task.id}`,
        });
      }
    }
    if ([...bundle.tasks, ...bundle.archivedTasks].some(t => t.workOrderId)) {
      const response = await fetch(`/api/projects/${project.id}/group-chat`);
      if (response.ok) {
        const chat = await response.json() as GroupChatReport;
        for (const order of chat.workOrders.filter(o => o.status === 'delivered')) {
          items.push({ tag: `delivery:${order.deliveryMessageId}`, title: '最终交付等你验收',
            body: `${order.leadAgentName} 已汇总「${order.title}」。`, url: `/group#message-${order.deliveryMessageId}` });
        }
      }
    }
    const usageResponse = await fetch(`/api/projects/${project.id}/usage`);
    if (usageResponse.ok) {
      const usage = (await usageResponse.json()) as UsageReport;
      for (const alert of usage.budget.alerts) {
        if (alert.level !== 'warn' && alert.level !== 'over') continue;
        items.push({
          tag: `budget:${project.id}:${alert.metric}:${alert.level}`,
          title: `预算提醒 · ${project.name}`,
          body: alert.message,
          url: '/usage',
        });
      }
    }
  }
  return items;
}

/**
 * Turns server SSE activity into occasional browser notifications. It never
 * asks for permission; the sidebar toggle does that after an explicit click.
 */
export default function NotificationWatcher() {
  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let busy = false;
    let queued = false;

    async function refresh(seed: boolean) {
      if (!browserNotificationsEnabled() || notificationPermissionState() !== 'granted') return;
      if (projectDeletionRefreshesPaused()) return;
      if (busy) {
        queued = true;
        return;
      }
      busy = true;
      try {
        const items = await collectNotifications();
        const previous = readSeenNotificationKeys();
        const activeKeys = new Set(items.map((item) => item.tag));
        // Forget resolved alerts so a new warning after clearing can notify again.
        const next = new Set([...previous].filter((key) => activeKeys.has(key)));
        for (const item of items) {
          if (!previous.has(item.tag) && !seed) showBrowserNotification(item);
          next.add(item.tag);
        }
        writeSeenNotificationKeys(next);
      } catch {
        /* notifications are a convenience; never break the app on a failed poll */
      } finally {
        busy = false;
        if (queued && !disposed) {
          queued = false;
          schedule(false);
        }
      }
    }

    function schedule(seed = false) {
      if (disposed || !browserNotificationsEnabled() || notificationPermissionState() !== 'granted') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(seed), 350);
    }

    const onServerEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ reason?: string }>).detail;
      if (detail?.reason && IGNORED_EVENTS.has(detail.reason)) return;
      schedule(false);
    };
    const onNotificationChanged = () => {
      window.clearTimeout(timer);
      if (browserNotificationsEnabled() && notificationPermissionState() === 'granted') schedule(true);
    };

    window.addEventListener(SERVER_EVENT, onServerEvent);
    window.addEventListener(NOTIFICATION_CHANGED_EVENT, onNotificationChanged);
    if (browserNotificationsEnabled() && notificationPermissionState() === 'granted') schedule(false);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener(SERVER_EVENT, onServerEvent);
      window.removeEventListener(NOTIFICATION_CHANGED_EVENT, onNotificationChanged);
    };
  }, []);

  return null;
}
