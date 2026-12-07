import { Component, useCallback, useEffect, useState } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as api from './src/api';
import * as lock from './src/lock';
import Login from './src/screens/Login';
import Home from './src/screens/Home';
import Splash from './src/screens/Splash';
import { LockScreen } from './src/screens/Lock';
import { KioskPair, KioskPicker } from './src/screens/Kiosk';
import { KioskKeys, isPhone, useKioskInset } from './src/components';
import { isDark, onThemeChange, s, setTheme } from './src/ui';

// Catches any render error anywhere in the app and shows a recover screen
// instead of letting the app close. Nothing the user entered is lost — it is
// already saved on the phone and will still sync.
class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { /* kept on screen; could be logged later */ }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 16 }}>
        <Text style={s.h1}>Nimadir xato ketdi</Text>
        <Text style={s.muted}>Ma'lumotlaringiz telefonda saqlangan va yo'qolmaydi. "Qayta urinish" ni bosing.</Text>
        <Pressable style={s.btn} onPress={() => this.setState({ error: null })}>
          <Text style={s.btnText}>Qayta urinish</Text>
        </Pressable>
      </View>
    );
  }
}

// Apply the signed-in user's saved night-mode preference before the first paint.
api.applySavedTheme();

// Web (the desktop Yaya.exe, the browser tester): the service worker keeps the app and the
// last answers on the device, so it opens and works with no internet and fast on a slow one.
if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.serviceWorker && globalThis.location?.pathname?.startsWith('/app')) {
  navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => { /* not over https / blocked: works online only */ });
}

// Web (desktop Yaya.exe): a new version deployed while the app is open — or an old page kept by the
// service worker — is noticed by comparing the page's bundle with the server's; then a bar offers
// "Yangilash" (on the sign-in / name list screen it reloads by itself).
const BUNDLE_RE = /index-[0-9a-f]+\.js/;
const loadedBundle = () => { try { return [...document.scripts].map((x) => x.src.match(BUNDLE_RE)?.[0]).find(Boolean) ?? null; } catch { return null; } };
function UpdateBar() {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
    const mine = loadedBundle();
    if (!mine) return undefined;
    const check = async () => {
      try {
        const html = await (await fetch(`/app/?v=${Date.now()}`, { cache: 'no-store' })).text();
        const srv = html.match(BUNDLE_RE)?.[0];
        if (!srv || srv === mine) return;
        if (!api.getSession()) { globalThis.location.reload(); return; }
        setFresh(true);
      } catch { /* no internet: next time */ }
    };
    check();
    const t = setInterval(check, 3 * 60000);
    const vis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, []);
  if (!fresh) return null;
  const go = async () => {
    try { const r = await navigator.serviceWorker?.getRegistration('/app/'); await r?.update(); } catch { /* reload anyway */ }
    globalThis.location.reload();
  };
  return (
    <Pressable onPress={go} style={{ backgroundColor: '#B45309', paddingVertical: 10, paddingHorizontal: 16, flexDirection: 'row', justifyContent: 'center', gap: 12 }}>
      <Text style={{ color: '#fff', fontWeight: '600' }}>Yaya'ning yangi versiyasi tayyor</Text>
      <Text style={{ color: '#fff', fontWeight: '800', textDecorationLine: 'underline' }}>Yangilash</Text>
    </Pressable>
  );
}

export default function App() {
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick((t) => t + 1)), []);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.screen} edges={['top', 'bottom']} key={themeTick}>
        <StatusBar style={isDark() ? 'light' : 'dark'} />
        <ErrorBoundary>
          <UpdateBar />
          <Root />
        </ErrorBoundary>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Root() {
  const [session, setSession] = useState(api.getSession());
  // Starting the app with a PIN set always asks for it.
  const [locked, setLocked] = useState(() => !!api.getSession() && lock.lockEnabled());
  const [splash, setSplash] = useState(false);
  // Shared monoblock: paired once; then the name list replaces the login screen. Never on a
  // phone: a personal phone shows no other people's profiles (no monoblock mode, no switching).
  const phone = isPhone();
  const [kiosk, setKiosk] = useState(() => !phone && !!api.getKiosk());
  const [pairing, setPairing] = useState(false);
  const [tick, setTick] = useState(0);
  const inset = useKioskInset(); // the number keypad in its corner shortens the screen
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => api.onSession((sx) => { setSession(sx); if (!sx) setTheme('light'); }), []);
  // a phone paired as a monoblock before this rule: the pairing and its PIN sign-in go
  useEffect(() => {
    if (!phone) return;
    if (api.getKiosk()) api.leaveKiosk();
    if (api.getSession()?.kiosk) api.logout();
  }, [phone]);

  useEffect(() => {
    if (!session) return undefined;
    api.startAutoSync();
    return api.onSyncState(refresh);
  }, [session, refresh]);

  // On a monoblock the idle timer signs the person out and brings the name list back.
  useEffect(() => {
    if (!session?.kiosk) return undefined;
    const minutes = api.getKiosk()?.idleMinutes ?? 2;
    lock.touch();
    const t = setInterval(() => { if (lock.idleFor() > minutes * 60000) api.logout(); }, 5000);
    return () => clearInterval(t);
  }, [session]);

  // Auto-lock after the chosen idle time, also counting time in the background.
  useEffect(() => {
    if (!session || session.kiosk) return undefined;
    const check = () => { if (lock.shouldLock()) setLocked(true); };
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') check();
      else lock.touch();
    });
    const t = setInterval(check, 15000);
    return () => { sub.remove(); clearInterval(t); };
  }, [session]);

  const logout = (reason) => { api.logout(reason); setLocked(false); setSplash(false); };

  if (!session && kiosk) {
    return <KioskPicker onSignedIn={() => { lock.touch(); api.applySavedTheme(); setSession(api.getSession()); setLocked(false); }} onLeft={() => setKiosk(false)} />;
  }
  if (!session && pairing) return <KioskPair onDone={() => { setPairing(false); setKiosk(true); }} onBack={() => setPairing(false)} />;
  if (!session) {
    return <Login onKiosk={phone ? null : () => setPairing(true)} onDone={() => { lock.touch(); api.applySavedTheme(); setSession(api.getSession()); setLocked(false); setSplash(true); }} />;
  }
  // The entry animation plays once, right after signing in.
  if (splash) return <Splash onDone={() => setSplash(false)} />;
  if (locked) {
    return <LockScreen user={session.user} onUnlock={() => { lock.touch(); setLocked(false); }} onForgot={logout} />;
  }
  return (
    // Any touch counts as activity for the auto-lock timer.
    <View style={{ flex: 1 }} onStartShouldSetResponderCapture={() => { lock.touch(); return false; }}>
      <View style={{ flex: 1, paddingBottom: inset }}><Home tick={tick} refresh={refresh} onLogout={() => logout()} /></View>
      {session.kiosk && <KioskKeys />}
    </View>
  );
}
