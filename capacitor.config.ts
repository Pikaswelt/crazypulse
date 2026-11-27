import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.crazypulse.app',
  appName: 'CrazyPulse',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#090b10',
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
