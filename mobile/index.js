import { registerRootComponent } from 'expo';

// Two apps from one project: Yaya 2.0 and, built with EXPO_PUBLIC_VARIANT=agent, Yaya Agent
// (src/agent). Only the chosen one gets into a build.
if (process.env.EXPO_PUBLIC_VARIANT === 'agent') registerRootComponent(require('./src/agent/App').default);
else registerRootComponent(require('./App').default);
