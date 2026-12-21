export const NOTIFICATION_STORAGE_KEY = 'woodland:browser-notifications';
export const NOTIFICATION_SEEN_KEY = 'woodland:notification-seen';
export const NOTIFICATION_CHANGED_EVENT = 'woodland:notifications-changed';
export const SERVER_EVENT = 'woodland:server-event';

export interface BrowserNotificationPayload {
  tag: string;
  title: string;
  body: string;
  url: string;
}

export function browserNotificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function browserNotificationsEnabled(): boolean {
  try {
    return window.localStorage.getItem(NOTIFICATION_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setBrowserNotificationsEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(NOTIFICATION_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    /* private mode: notifications simply stay off */
  }
  window.dispatchEvent(new Event(NOTIFICATION_CHANGED_EVENT));
}

export function notificationPermissionState(): NotificationPermission | 'unsupported' {
  if (!browserNotificationsSupported()) return 'unsupported';
  try {
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!browserNotificationsSupported()) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    window.dispatchEvent(new Event(NOTIFICATION_CHANGED_EVENT));
    return result;
  } catch {
    return 'denied';
  }
}

export function readSeenNotificationKeys(): Set<string> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(NOTIFICATION_SEEN_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((key: unknown): key is string => typeof key === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeSeenNotificationKeys(keys: Set<string>): void {
  try {
    window.localStorage.setItem(NOTIFICATION_SEEN_KEY, JSON.stringify([...keys].slice(-300)));
  } catch {
    /* seen-state persistence is best effort */
  }
}

export function showBrowserNotification(payload: BrowserNotificationPayload): boolean {
  if (!browserNotificationsEnabled() || notificationPermissionState() !== 'granted') return false;
  try {
    const notification = new Notification(payload.title, { body: payload.body, tag: payload.tag });
    notification.onclick = () => {
      window.focus();
      window.location.assign(payload.url);
      notification.close();
    };
    return true;
  } catch {
    return false;
  }
}
