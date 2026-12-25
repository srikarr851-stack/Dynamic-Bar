"""Generate 4 royalty-free demo WAV tracks (mono 22050 Hz) for PulseAudio.

Pure-stdlib synthesis: oscillators + simple envelopes. No external assets.
Run: python3 scripts/generate_audio.py
"""
import math
import struct
import wave
import os

SR = 22050
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "audio")
os.makedirs(OUT, exist_ok=True)

def note_freq(semi_from_a4=0):
    return 440.0 * (2 ** (semi_from_a4 / 12.0))

def render(duration, bpm, layers):
    """layers: list of callables t -> sample in [-1, 1]"""
    n = int(duration * SR)
    frames = bytearray()
    for i in range(n):
        t = i / SR
        s = sum(layer(t) for layer in layers) / len(layers)
        s = max(-1.0, min(1.0, s * 0.9))
        frames += struct.pack("<h", int(s * 32767))
    return frames

def write_wav(name, frames):
    path = os.path.join(OUT, name)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(bytes(frames))
    print(f"wrote {path} ({len(frames)/2/SR:.1f}s)")

def kick(t, bpm):
    beat = 60.0 / bpm
    phase = t % beat
    if phase < 0.12:
        f = 150 * math.exp(-phase * 30) + 45
        return math.sin(2 * math.pi * f * phase) * math.exp(-phase * 22)
    return 0.0

def hat(t, bpm):
    beat = 60.0 / bpm
    phase = t % (beat / 2)
    if phase < 0.03:
        return (math.sin(2 * math.pi * 8000 * t) * 0.3) * math.exp(-phase * 90)
    return 0.0

def bass_line(t, bpm, semis, wave_type="sine"):
    beat = 60.0 / bpm
    step = int(t / (beat / 2)) % len(semis)
    phase = t % (beat / 2)
    f = note_freq(semis[step])
    env = math.exp(-phase * 6)
    if wave_type == "sine":
        s = math.sin(2 * math.pi * f * t)
    else:
        s = 2 * ((f * t) % 1.0) - 1  # saw
        s *= 0.6
    return s * env * 0.7

def arp(t, bpm, semis, octave=12):
    beat = 60.0 / bpm
    step = int(t / (beat / 4)) % len(semis)
    phase = t % (beat / 4)
    f = note_freq(semis[step] + octave)
    env = math.exp(-phase * 14)
    s = math.sin(2 * math.pi * f * t) + 0.4 * math.sin(2 * math.pi * f * 2 * t)
    return s * env * 0.45

def pad(t, chords, bar_dur):
    bar = int(t / bar_dur) % len(chords)
    phase = t % bar_dur
    env = min(1.0, phase / (bar_dur * 0.3)) * min(1.0, (bar_dur - phase) / (bar_dur * 0.3))
    s = 0.0
    for semi in chords[bar]:
        f = note_freq(semi)
        s += math.sin(2 * math.pi * f * t) + 0.3 * math.sin(2 * math.pi * f * 1.005 * t)
    return s * env * 0.28

def pluck(t, bpm, semis):
    beat = 60.0 / bpm
    step = int(t / (beat / 2)) % len(semis)
    phase = t % (beat / 2)
    f = note_freq(semis[step])
    env = math.exp(-phase * 10)
    return math.sin(2 * math.pi * f * t) * env * 0.5

# ── Track 1: Signal Drift — 128 BPM, A minor arp ──
A_MIN = [0, 3, 7, 12, 15, 12, 7, 3]
write_wav("signal-drift.wav", render(36, 128, [
    lambda t: kick(t, 128),
    lambda t: hat(t, 128),
    lambda t: bass_line(t, 128, [-12, -12, -9, -12, -12, -12, -5, -7]),
    lambda t: arp(t, 128, A_MIN),
]))

# ── Track 2: Night Circuit — 112 BPM deep pulse ──
write_wav("night-circuit.wav", render(36, 112, [
    lambda t: kick(t, 112),
    lambda t: bass_line(t, 112, [-24, -24, -24, -22, -24, -24, -19, -17], "sine"),
    lambda t: pluck(t, 112, [12, 15, 19, 15, 12, 10, 12, 7]),
]))

# ── Track 3: Glass Frequency — 90 BPM ambient pads ──
CHORDS = [[-12, -5, 0, 3], [-17, -10, -5, -2], [-12, -5, 0, 7], [-14, -7, -2, 2]]
write_wav("glass-frequency.wav", render(40, 90, [
    lambda t: pad(t, CHORDS, 60.0 / 90 * 4),
    lambda t: pluck(t, 90, [24, 27, 31, 27, 24, 22, 24, 19]) * 0.5,
]))

# ── Track 4: Torque — 140 BPM techno drive ──
write_wav("torque.wav", render(36, 140, [
    lambda t: kick(t, 140),
    lambda t: hat(t, 140),
    lambda t: bass_line(t, 140, [-12, -12, -12, -12, -10, -12, -12, -7], "saw"),
    lambda t: arp(t, 140, [0, 0, 3, 0, 7, 0, 10, 7], octave=12),
]))

print("done")
