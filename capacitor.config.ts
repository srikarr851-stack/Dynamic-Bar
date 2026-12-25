import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.pulseaudio.app',
  appName: 'PulseAudio',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    NativeAudio: {
      // Foreground-service playback via Media3/ExoPlayer on Android.
      // Keeps audio alive when the app is backgrounded or the screen locks.
      audioFocus: true,
    },
  },
}

export default config
