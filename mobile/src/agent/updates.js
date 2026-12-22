// Avto yangilanish (server/src/updates.js). The APK asks our server for new JS on every start
// (app.config.js "updates"); here: what the phone runs, a check by hand (Sozlama) and on coming
// back to the app, and the switch to a downloaded update. Old APKs without expo-updates: nothing.
import { AppState } from 'react-native';
import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo-modules-core';

const has = !!requireOptionalNativeModule('ExpoUpdates');
const U = has ? require('expo-updates') : null;
let ready = false; const subs = new Set();
const tell = () => subs.forEach((f) => f(ready));
export const onUpdate = (fn) => { subs.add(fn); return () => subs.delete(fn); };
export const updateReady = () => ready;

// version | runtime | update id: told to the server with each sync (the panel shows it)
export function appInfo() {
  const on = !!U?.isEnabled;
  return { on, version: Constants.expoConfig?.version ?? '', runtime: on ? U.runtimeVersion ?? '' : '', update: on && !U.isEmbeddedLaunch ? U.updateId ?? '' : '',
    at: on && !U.isEmbeddedLaunch && U.createdAt ? U.createdAt.toISOString() : null };
}
export const appHeader = () => { const a = appInfo(); return `${a.version}|${a.runtime}|${a.update}`; };

// true: a new one is downloaded and runs after "Qayta ishga tushirish" (or the next start)
export async function checkUpdate() {
  if (!U?.isEnabled) return false;
  const r = await U.checkForUpdateAsync();
  if (!r.isAvailable && !r.isRollBackToEmbedded) return ready;
  const f = await U.fetchUpdateAsync();
  if (f.isNew || f.isRollBackToEmbedded) { ready = true; tell(); }
  return ready;
}
export const applyUpdate = () => U?.reloadAsync();

let last = 0;
export function startUpdates() {
  if (!U?.isEnabled) return () => {};
  // the start already asked; back in the app after half an hour: ask again
  last = Date.now();
  const sub = AppState.addEventListener('change', (s) => {
    if (s !== 'active' || Date.now() - last < 30 * 60e3) return;
    last = Date.now(); checkUpdate().catch(() => {});
  });
  // what the start downloaded in the background
  const off = U.addUpdatesStateChangeListener?.((e) => { if (e?.context?.isUpdatePending) { ready = true; tell(); } });
  return () => { sub.remove(); off?.remove?.(); };
}
