import { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { useUi } from '../ui-context';
import {
  NOTIFICATION_CHANGED_EVENT,
  browserNotificationsEnabled,
  browserNotificationsSupported,
  notificationPermissionState,
  requestBrowserNotificationPermission,
  setBrowserNotificationsEnabled,
} from '../notifications';

export function NotificationToggle() {
  const { toast } = useUi();
  const [permission, setPermission] = useState(notificationPermissionState());
  const [enabled, setEnabled] = useState(browserNotificationsEnabled());

  useEffect(() => {
    const sync = () => {
      setPermission(notificationPermissionState());
      setEnabled(browserNotificationsEnabled());
    };
    window.addEventListener(NOTIFICATION_CHANGED_EVENT, sync);
    window.addEventListener('focus', sync);
    return () => {
      window.removeEventListener(NOTIFICATION_CHANGED_EVENT, sync);
      window.removeEventListener('focus', sync);
    };
  }, []);

  const supported = browserNotificationsSupported();
  const active = supported && enabled && permission === 'granted';

  async function toggle() {
    if (!supported) return;
    if (active) {
      setBrowserNotificationsEnabled(false);
      toast('浏览器通知已关闭。', 'info');
      return;
    }
    if (permission === 'denied') {
      toast('浏览器已禁用这个站点的通知，请在地址栏的站点设置里重新允许。', 'error');
      return;
    }
    let result: NotificationPermission | 'unsupported' = permission;
    if (result !== 'granted') result = await requestBrowserNotificationPermission();
    setPermission(result);
    if (result === 'granted') {
      setBrowserNotificationsEnabled(true);
      toast('浏览器通知已开启：新交付、运行失败或预算提醒时会通知你。', 'success');
    } else {
      setPermissionsState(result);
      toast('没有获得浏览器通知权限，可以稍后再试。', 'error');
    }
  }

  function setPermissionsState(result: NotificationPermission | 'unsupported') {
    setPermission(result);
    setEnabled(false);
  }

  const label = !supported
    ? '浏览器不支持系统通知'
    : active
      ? '浏览器通知已开启'
      : permission === 'denied'
        ? '通知已被浏览器禁用'
        : '开启浏览器通知';

  return (
    <button
      type="button"
      className={`notification-toggle ${active ? 'is-on' : ''}`}
      aria-pressed={active}
      title="只有这个页面开着时才能发出提醒；点击后才会请求通知权限。"
      disabled={!supported}
      onClick={() => void toggle()}
    >
      {active ? <Bell size={14} /> : <BellOff size={14} />}
      <span>{label}</span>
    </button>
  );
}
