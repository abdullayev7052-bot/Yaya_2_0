import { existsSync, readFileSync } from 'node:fs';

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
const agentApp = (config) => {
  const a = JSON.parse(readFileSync('./agent.json', 'utf8'));
  const here = "Marshrutdagi do'konlargacha masofani ko'rsatish va do'kon joyini belgilash uchun joylashuv kerak.";
  const native = existsSync('./node_modules/expo-notifications');
  // Firebase (push messages that reach a closed app at once): mobile/google-services-agent.json,
  // downloaded from the Firebase console (docs/FIREBASE.md). Without it the app asks the server itself.
  const google = existsSync('./google-services-agent.json') ? { googleServicesFile: './google-services-agent.json' } : {};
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
      ...(native ? ['expo-notifications', 'expo-background-task', ['expo-image-picker', { photosPermission: "Do'kon rasmini tanlash uchun", cameraPermission: false, microphonePermission: false }]] : []),
    ],
    experiments: { ...config.experiments, baseUrl: '/agent' },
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
