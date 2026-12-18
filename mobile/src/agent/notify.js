// Notifications with no Google push: the phone itself asks the server for the news — every half
// a minute while the app is open, and about every 15 minutes in the background (Android's own
// WorkManager decides the moment, and may put it off to save the battery). The same background
// moment sends the actions that wait for the internet.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { getSession } from '../api';
import { get, onNotices, put, sync } from './core';
import { t } from './t';

const TASK = 'yaya-agent-news';
Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });

// each notice once; on the first sign-in only what still waits for an answer
async function show(list) {
  if (!getSession()) return;
  const seen = get('seen', null);
  const fresh = list.filter((n) => (seen ? !seen.includes(n.id) : n.go === 'load'));
  put('seen', [...list.map((n) => n.id), ...(seen ?? [])].filter((x, i, a) => a.indexOf(x) === i).slice(0, 200));
  for (const n of fresh.slice(0, 5).reverse()) {
    try { await Notifications.scheduleNotificationAsync({ identifier: n.id, content: { title: t(n.title), body: t(n.text), data: { go: n.go }, sound: true }, trigger: Platform.OS === 'android' ? { channelId: 'news' } : null }); } catch { /* not allowed */ }
  }
}
let shown = Promise.resolve();
onNotices((list) => { shown = shown.then(() => show(list)).catch(() => {}); });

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
