"""Synthesize a ~3 min 'song' with clear sections, for the loudness-waveform spike (#73).

Writes an unmastered 16-bit WAV (`--quiet`: a sparse solo piece instead). Master it (brick-wall limit, like a loud commercial master) with:
  ffmpeg -i premaster.wav -af "volume=14dB,alimiter=limit=0.97:attack=1:release=50:level=disabled" -c:a pcm_s24le master.wav
Only numpy is needed. Deterministic (fixed seed).
"""
import sys
import wave

import numpy as np

SR = 44100
BPM = 124
rng = np.random.default_rng(73)
beat = 60 / BPM

# (name, seconds, layers)
SECTIONS = [
    ("intro", 16, {"pad"}),
    ("verse", 31, {"pad", "kick", "hat", "bass"}),
    ("build", 15.5, {"pad", "kick", "hat", "bass", "snare", "riser"}),
    ("chorus", 31, {"pad", "kick", "hat", "bass", "snare", "lead", "wash"}),
    ("breakdown", 15.5, {"pad", "hat"}),
    ("verse2", 23, {"pad", "kick", "hat", "bass"}),
    ("chorus2", 31, {"pad", "kick", "hat", "bass", "snare", "lead", "wash"}),
    ("outro", 15.5, {"pad", "kick", "fade"}),
]


def env(n, attack, decay):
    t = np.arange(n) / SR
    return np.minimum(1, t / max(attack, 1e-4)) * np.exp(-t / decay)


def place(buf, hit, at):
    end = min(len(buf), at + len(hit))
    if at < len(buf):
        buf[at:end] += hit[: end - at]


def kick():
    n = int(0.35 * SR)
    t = np.arange(n) / SR
    f = 50 + 90 * np.exp(-t / 0.03)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, 0.001, 0.12)


def snare():
    n = int(0.25 * SR)
    return (rng.standard_normal(n) * 0.6 + np.sin(2 * np.pi * 190 * np.arange(n) / SR) * 0.5) * env(n, 0.001, 0.07)


def hat():
    n = int(0.06 * SR)
    x = rng.standard_normal(n)
    x = np.diff(x, prepend=0)  # crude high-pass
    return x * env(n, 0.0005, 0.015) * 0.3


CHORDS = [[220, 277.2, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [196, 246.9, 293.7]]


def section(name, seconds, layers):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = np.zeros((n, 2))
    bar = 4 * beat
    chord_idx = (t // bar).astype(int) % 4
    if "pad" in layers:
        pad = np.zeros(n)
        for k in range(3):
            freqs = np.array([c[k] for c in CHORDS])[chord_idx]
            pad += np.sin(2 * np.pi * np.cumsum(freqs) / SR + k)
        pad *= 0.06
        out[:, 0] += pad
        out[:, 1] += np.roll(pad, 300)
    if "bass" in layers:
        freqs = np.array([c[0] / 2 for c in CHORDS])[chord_idx]
        ph = np.cumsum(freqs) / SR
        saw = 2 * (ph % 1) - 1
        gate = ((t / (beat / 2)) % 1 < 0.7).astype(float)
        out += (saw * gate * 0.22)[:, None]
    if "lead" in layers:
        notes = np.array([659, 587, 523, 587, 659, 784, 659, 587])
        f = notes[((t / (beat * 2)).astype(int)) % 8]
        ph = np.cumsum(f) / SR
        lead = (2 * (ph % 1) - 1 + 2 * ((ph * 1.007) % 1) - 1) * 0.08
        out[:, 0] += lead
        out[:, 1] += np.roll(lead, 600)
    if "wash" in layers:
        w = np.diff(rng.standard_normal((n + 1, 2)), axis=0)  # bright noise, like a cymbal wash
        out += w * 0.012
    if "riser" in layers:
        r = rng.standard_normal(n) * (t / seconds) ** 2 * 0.25
        out += r[:, None]
    beats = int(seconds / beat)
    for b in range(beats):
        at = int(b * beat * SR)
        if "kick" in layers:
            place(out[:, 0], kick() * 0.9, at)
            place(out[:, 1], kick() * 0.9, at)
        if "snare" in layers and b % 2 == 1:
            s = snare() * 0.6
            place(out[:, 0], s, at)
            place(out[:, 1], s, at)
        if "hat" in layers:
            for half in (0, 1):
                h = hat()
                place(out[:, 0], h, at + int(half * beat / 2 * SR))
                place(out[:, 1], h * 0.8, at + int(half * beat / 2 * SR))
    if "fade" in layers:
        out *= np.linspace(1, 0, n)[:, None] ** 1.5
    return out


def quiet_piece():
    """Sparse solo plucked notes over a -60 dBFS noise floor, with a 6 s pause: the 'don't stretch noise' case."""
    n = int(60 * SR)
    out = rng.standard_normal((n, 2)) * 0.001
    notes = [196, 247, 294, 392, 330, 294, 247, 220]
    t = 1.0
    while t < 58:
        if 28 <= t < 34:  # pause: room noise only
            t += 0.5
            continue
        f = notes[int(t * 2) % len(notes)]
        period = int(SR / f)
        m = int(2.5 * SR)
        buf = rng.uniform(-1, 1, period)
        pluck = np.empty(m)
        for i in range(m):  # Karplus-Strong
            pluck[i] = buf[i % period]
            buf[i % period] = 0.498 * (buf[i % period] + buf[(i + 1) % period])
        vel = 0.05 + 0.04 * rng.random()
        place(out[:, 0], pluck * vel, int(t * SR))
        place(out[:, 1], pluck * vel * 0.8, int(t * SR) + 200)
        t += 0.75 if t < 28 else 1.5  # second half sparser and softer
    return out


if "--quiet" in sys.argv:
    sys.argv.remove("--quiet")
    song = quiet_piece()
    SECTIONS = [("quiet piece", 60, set())]
else:
    song = np.concatenate([section(*s) for s in SECTIONS])
    song /= np.max(np.abs(song)) * 1.12  # premaster peaks around -1 dBFS
path = sys.argv[1] if len(sys.argv) > 1 else "premaster.wav"
with wave.open(path, "wb") as w:  # 16-bit premaster; mastering step writes 24-bit
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((song * 32767).astype("<i2").tobytes())
t = 0
for name, sec, _ in SECTIONS:
    print(f"{t:6.1f}s {name}")
    t += sec
print(f"{t:6.1f}s end -> {path}")
