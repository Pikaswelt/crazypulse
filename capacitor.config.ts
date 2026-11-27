import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.crazypulse.app',
  appName: 'CrazyPulse',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#f6f4ff',
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
