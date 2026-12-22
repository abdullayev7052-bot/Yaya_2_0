// Notifications. With Firebase (FCM) connected on the server, Google brings each push message at
// once, even to a closed app. Without it (or when Google did not take it) the phone itself asks the
// server for the news — every half a minute while the app is open, and about every 15 minutes in
// the background (Android's WorkManager decides the moment) — and shows what came. The same
// background moment sends the actions that wait for the internet.
// The sounds are the ones the leader chose in the panel (Agent → Push xabarlar → Tovush): a general
// one and an own one for any kind of message. Each is downloaded once into its own notification
// channel by modules/yaya-sound (a channel's sound never changes); a message plays on its kind's.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { getServerUrl, getSession, request } from '../api';
import { get, onNotices, put, sync } from './core';
import { t } from './t';

const TASK = 'yaya-agent-news';
const Sound = requireOptionalNativeModule('YayaSound');
Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });

// every sound's channel, downloaded once; the ones the panel no longer has are removed.
// Answers the channels that are ready (a message whose channel is not ready plays on 'news').
async function channels(push) {
  const ready = new Set(['news']);
  if (Platform.OS !== 'android' || !Sound) return ready;
  const list = push?.channels ?? (push?.channel && push.channel !== 'news' ? [{ channel: push.channel, type: '', name: null }] : []);
  for (const c of list) {
    try {
      if (!Sound.has(c.channel)) {
        const q = c.type ? `?type=${encodeURIComponent(c.type)}` : '';
        await Sound.install(c.channel, c.name ? `Yaya Agent: ${String(c.name).replace(/\.mp3$/i, '')}` : 'Yaya Agent', `${getServerUrl()}/api/erp/sales/my/push/sound${q}`, `Bearer ${getSession()?.token ?? ''}`);
      }
      ready.add(c.channel);
    } catch { /* not downloaded: the ordinary sound */ }
  }
  try { if (push?.channels) Sound.prune(list.map((c) => c.channel)); } catch { /* an older module */ }
  return ready;
}
// the phone's Google address, so the server can send to it (only when the server has Firebase)
async function register(push) {
  if (Platform.OS !== 'android' || !push?.fcm) return;
  try {
    const { data } = await Notifications.getDevicePushTokenAsync();
    if (!data || get('fcmToken', null) === data) return;
    await request('POST', '/api/erp/sales/my/push/token', { token: data }, { timeoutMs: 15000 });
    put('fcmToken', data);
  } catch { /* no Google services in this build or on this phone: the phone asks the server itself */ }
}

// each message once; on the first sign-in only the fresh unread ones (old app answer: notices)
async function show(snap) {
  if (!getSession()) return;
  const push = snap?.push ?? null;
  const ready = await channels(push);
  const chOf = (n) => (n.channel && ready.has(n.channel) ? n.channel : push?.channel && ready.has(push.channel) ? push.channel : 'news');
  register(push);
  const seen = get('seen', null);
  const list = push ? push.items.filter((n) => !n.read).map((n) => ({ ...n, id: `p${n.id}` })) : (snap?.notices ?? []);
  const day = Date.now() - 864e5;
  const fresh = list.filter((n) => (seen ? !seen.includes(n.id) : push ? Date.parse(n.at) > day : n.go === 'load'));
  put('seen', [...list.map((n) => n.id), ...(seen ?? [])].filter((x, i, a) => a.indexOf(x) === i).slice(0, 300));
  // what Google already brought is not shown twice
  for (const n of fresh.filter((x) => !(x.fcm && get('fcmToken', null))).slice(0, 5).reverse()) {
    try { await Notifications.scheduleNotificationAsync({ identifier: n.id, content: { title: t(n.title), body: t(n.text), data: { go: n.go }, sound: true }, trigger: Platform.OS === 'android' ? { channelId: chOf(n) } : null }); } catch { /* not allowed */ }
  }
}
let shown = Promise.resolve();
onNotices((snap) => { shown = shown.then(() => show(snap)).catch(() => {}); });

TaskManager.defineTask(TASK, async () => {
  try { await sync(); await shown; return BackgroundTask.BackgroundTaskResult.Success; } catch { return BackgroundTask.BackgroundTaskResult.Failed; }
});

export async function startNotify(onOpen) {
  try {
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('news', { name: 'Yaya Agent', importance: Notifications.AndroidImportance.HIGH, sound: 'default', vibrationPattern: [0, 250, 150, 250] });
    await Notifications.requestPermissionsAsync();
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 });
  } catch { /* the app works without them */ }
  const open = (r) => { const go = r?.notification?.request?.content?.data?.go; if (go) onOpen(go); };
  try { const last = Notifications.getLastNotificationResponse(); if (last) { open(last); Notifications.clearLastNotificationResponse(); } } catch { /* none */ }
  const sub = Notifications.addNotificationResponseReceivedListener(open);
  return () => sub.remove();
}
export async function notifyAllowed() { try { return (await Notifications.getPermissionsAsync()).granted; } catch { return false; } }
