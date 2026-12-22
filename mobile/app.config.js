import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

// Server the app talks to. Can be overridden at build time (YAYA_API_URL) or on
// the phone itself (tap the logo/name 5 times on the login screen).
const DEFAULT_API_URL = 'https://yaya2-production.up.railway.app';

// If the company logo was fetched before the build (see .github/workflows/android.yml),
// it becomes the launcher icon. Otherwise the default Yaya icon is used.
const BRAND_ICON = './assets/brand-icon.png';
const BRAND_FG = './assets/brand-foreground.png';

// Yaya Agent (EXPO_PUBLIC_VARIANT=agent): the same project, its own name, package, version
// (agent.json) and native parts. Those parts (agent.json "dependencies") are installed only by
// .github/workflows/android-agent.yml, so the Yaya 2.0 build does not change because of them.
// Avto yangilanish (server/src/updates.js): the runtime is the fingerprint of the APK's native parts.
// A phone gets the JS of a deploy only when its APK has the same runtime; another runtime = a new
// APK is needed ("Yangi versiya bor"). It changes by itself when a native package, the local modules
// or the Firebase file change; raise "runtime" in agent.json for any other native change (app.json
// plugins, permissions). Line ends are left out, so Windows and Linux get the same value.
// the sources only: what Gradle writes there while building (build, .gradle, .cxx, .kotlin) never counts
const SKIP = new Set(['build', '.gradle', '.cxx', '.kotlin', 'node_modules']);
const filesOf = (d) => readdirSync(d, { withFileTypes: true }).filter((e) => !SKIP.has(e.name))
  .flatMap((e) => (e.isDirectory() ? filesOf(`${d}/${e.name}`) : [`${d}/${e.name}`])).sort();
const agentRuntime = (a) => {
  const h = createHash('sha256');
  const deps = { ...JSON.parse(readFileSync('./package.json', 'utf8')).dependencies };
  for (const k of Object.keys(a.dependencies ?? {})) delete deps[k]; // the agent build writes them into package.json
  h.update(JSON.stringify([deps, a.dependencies ?? {}, a.runtime ?? 1]));
  for (const f of [...(existsSync('./modules') ? filesOf('./modules') : []), ...(existsSync('./google-services-agent.json') ? ['./google-services-agent.json'] : [])]) {
    h.update(f).update(readFileSync(f, 'utf8').replace(/\r/g, ''));
  }
  return `a${a.runtime ?? 1}-${h.digest('hex').slice(0, 10)}`;
};

const agentApp = (config) => {
  const a = JSON.parse(readFileSync('./agent.json', 'utf8'));
  const here = "Marshrutdagi do'konlargacha masofani ko'rsatish va do'kon joyini belgilash uchun joylashuv kerak.";
  const native = existsSync('./node_modules/expo-notifications');
  // Firebase (push messages that reach a closed app at once): mobile/google-services-agent.json,
  // downloaded from the Firebase console (docs/FIREBASE.md). Without it the app asks the server itself.
  const google = existsSync('./google-services-agent.json') ? { googleServicesFile: './google-services-agent.json' } : {};
  // the app asks this server for a new JS on every start (downloads in the background, runs it next start)
  const ota = existsSync('./node_modules/expo-updates');
  const apiUrl = process.env.YAYA_API_URL || DEFAULT_API_URL;
  const updates = ota ? { runtimeVersion: agentRuntime(a), updates: { enabled: true, url: `${apiUrl}/api/updates/agent`, checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0 } } : {};
  return {
    ...config, name: 'Yaya Agent', slug: 'yaya-agent', version: a.version,
    ios: { ...config.ios, bundleIdentifier: 'uz.yaya2.agent', infoPlist: { NSLocationWhenInUseUsageDescription: here } },
    android: { ...config.android, ...google, package: 'uz.yaya2.agent', versionCode: a.versionCode,
      adaptiveIcon: { foregroundImage: './assets/agent-foreground.png', backgroundColor: '#000000' } },
    // its own logo (black and gold), whatever the admin panel's logo is
    icon: './assets/agent-icon.png', web: { ...config.web, favicon: './assets/agent-logo.png' },
    plugins: [
      ...config.plugins.filter((p) => ![].concat(p)[0].match(/expo-location|local-authentication/)),
      ['expo-location', { locationWhenInUsePermission: here, isAndroidBackgroundLocationEnabled: false }],
      ...(ota ? ['expo-updates'] : []),
      ...(native ? ['expo-notifications', 'expo-background-task', ['expo-image-picker', { photosPermission: "Do'kon rasmini tanlash uchun", cameraPermission: false, microphonePermission: false }]] : []),
    ],
    experiments: { ...config.experiments, baseUrl: '/agent' },
    ...updates,
  };
};

export default ({ config: yaya }) => {
  const config = process.env.EXPO_PUBLIC_VARIANT === 'agent' ? agentApp(yaya) : yaya;
  if (process.env.EXPO_PUBLIC_VARIANT === 'agent') return { ...config, extra: { ...config.extra, apiUrl: process.env.YAYA_API_URL || DEFAULT_API_URL } };
  const branded = existsSync(BRAND_ICON) && existsSync(BRAND_FG);
  return {
    ...config,
    icon: branded ? BRAND_ICON : config.icon,
    android: {
      ...config.android,
      adaptiveIcon: branded
        ? { foregroundImage: BRAND_FG, backgroundColor: '#FFFFFF' }
        : config.android.adaptiveIcon,
    },
    extra: { ...config.extra, apiUrl: process.env.YAYA_API_URL || DEFAULT_API_URL },
  };
};
