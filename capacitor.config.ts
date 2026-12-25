import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.dynamicbar.app',
  appName: 'DynamicBar',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
}

export default config
