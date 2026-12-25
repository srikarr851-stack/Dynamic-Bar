// Built-in royalty-free demo tracks — locally synthesized WAVs in public/audio/.
// Works fully offline inside the Android APK (no streaming dependency).

export const DEMO_TRACKS = [
  {
    id: 'signal-drift',
    title: 'Signal Drift',
    artist: 'Pulse Lab',
    album: 'Synth Series',
    src: '/audio/signal-drift.wav',
    nativePath: 'audio/signal-drift.wav',
    art: '/art/signal-drift.svg',
    bpm: '128',
    key: 'A MIN',
    fmt: 'WAV',
    seed: 7,
  },
  {
    id: 'night-circuit',
    title: 'Night Circuit',
    artist: 'Voltage Club',
    album: 'After Hours',
    src: '/audio/night-circuit.wav',
    nativePath: 'audio/night-circuit.wav',
    art: '/art/night-circuit.svg',
    bpm: '112',
    key: 'C MIN',
    fmt: 'WAV',
    seed: 23,
  },
  {
    id: 'glass-frequency',
    title: 'Glass Frequency',
    artist: 'Mono Signal',
    album: 'Static Bloom',
    src: '/audio/glass-frequency.wav',
    nativePath: 'audio/glass-frequency.wav',
    art: '/art/glass-frequency.svg',
    bpm: '90',
    key: 'F MAJ',
    fmt: 'WAV',
    seed: 41,
  },
  {
    id: 'torque',
    title: 'Torque',
    artist: 'Heavy Machinery',
    album: 'Industrial',
    src: '/audio/torque.wav',
    nativePath: 'audio/torque.wav',
    art: '/art/torque.svg',
    bpm: '140',
    key: 'D MIN',
    fmt: 'WAV',
    seed: 59,
  },
]

export function formatTime(sec) {
  if (!isFinite(sec) || sec == null || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}
