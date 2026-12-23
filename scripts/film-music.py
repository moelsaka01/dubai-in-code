"""The music of the full video: a slow lounge piece for piano, double bass, brushes and soft strings, written and played
by this script. No samples and no recordings, so there is nothing to license.

  python scripts/film-music.py <out.wav>

64 beats a minute, so a bar is 3.75 s; scripts/film-full.py cuts on the same beats. Needs numpy and scipy.
"""
import sys
from functools import cache

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

SR, BEAT, LENGTH = 48000, 60 / 64, 48.5
rng = np.random.default_rng(7)
parts = {}
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
band = lambda x, lo, hi: sosfilt(butter(2, [lo, hi], "band", fs=SR, output="sos"), x)


def put(part, sound, at, pan, room):
    """Adds a mono sound at a second, between left (-1) and right (1), with a share of it sent to the room."""
    dry, wet = parts.setdefault(part, np.zeros((2, int(SR * (LENGTH + 4)), 2), np.float32))
    i = max(0, int(at * SR))
    n = min(len(sound), len(dry) - i)
    a = (pan + 1) * np.pi / 4
    both = sound[:n, None] * [np.cos(a), np.sin(a)]
    dry[i:i + n] += both
    wet[i:i + n] += both * room


@cache
def struck(midi, force):
    """A note with the damper up, at one of a few strengths."""
    f, t = hz(midi), np.arange(SR * 6, dtype=np.float32) / SR
    stiff = 0.00035 * 2 ** ((midi - 60) / 9)  # real strings ring a little sharp, more so the higher the partial
    slow = 5.5 * 2 ** (-(midi - 48) / 16)     # seconds the fundamental takes to fall away
    out = np.zeros_like(t)
    for n in range(1, 40):
        fn = n * f * np.sqrt(1 + stiff * n * n)
        if fn > 11000:
            break
        # struck at an eighth of the string; a soft hammer leaves out the bright partials
        level = abs(np.sin(np.pi * n / 8.3)) / n * np.exp(-fn / (900 + 3600 * force ** 1.5))
        tau = slow / (1 + 0.32 * (n - 1) + (fn / 5000) ** 2)
        if level < 1e-4:
            continue
        u = t[:int(SR * tau * 6)]  # by then it cannot be heard
        shape = level * (0.72 * np.exp(-u / np.float32(tau * 0.28)) + 0.28 * np.exp(-u / np.float32(tau)))
        for cents, share in ((-0.7, 0.36), (0.1, 0.36), (0.9, 0.28)):  # three strings, not quite in tune
            out[:len(u)] += share * shape * np.sin(np.float32(2 * np.pi * fn * 2 ** (cents / 1200)) * u + np.float32(rng.uniform(0, 0.5)))
    out *= np.minimum(1, t / (0.0045 - 0.002 * force))
    n = int(SR * 0.05)
    out[:n] += band(rng.standard_normal(n), 120, 900) * np.exp(-np.arange(n) / SR / 0.009) * 0.035 * force
    return out


def piano(midi, at, length, force):
    ring = 0.35
    out = struck(int(midi), round(force * 8) / 8)[:int(SR * (length + ring * 4))]
    t = np.arange(len(out)) / SR
    damper = np.where(t < length, 1, np.exp(-(t - length) / ring)) * np.clip((t[-1] - t) / 0.05, 0, 1)
    put('piano', out * damper * force * 0.62, at, np.clip((midi - 64) / 42, -0.55, 0.55), 0.55)


def bass(midi, at, length, force):
    f = hz(midi)
    t = np.arange(int(SR * (length + 0.3))) / SR
    out = sum(a * np.sin(2 * np.pi * f * n * t) * np.exp(-t / d) for n, a, d in ((1, 1, 1.5), (2, 0.55, 0.9), (3, 0.3, 0.55), (4, 0.14, 0.35), (5, 0.07, 0.25)))
    out *= np.minimum(1, t / 0.012) * np.where(t < length, 1, np.exp(-(t - length) / 0.07))
    put('bass', out * force * 0.3, at, 0.05, 0.12)


def strings(notes, at, length, force):
    t = np.arange(int(SR * (length + 1.6))) / SR
    swell = np.clip(t / 1.3, 0, 1) ** 1.5 * np.clip((length + 1.6 - t) / 1.6, 0, 1) ** 1.5
    for m in notes:
        for k, cents in enumerate((-7, -2, 3, 8)):
            f = hz(m) * 2 ** (cents / 1200)
            phase = 2 * np.pi * f * t + 0.012 * f / 5 * np.sin(2 * np.pi * (4.6 + 0.3 * k) * t + k)
            out = sum(np.sin(n * phase + k * n) / n ** 1.5 * np.exp(-n * f / 1500) for n in range(1, 9))
            put('strings', out * swell * force * 0.022, at, (-0.8, -0.3, 0.3, 0.8)[k], 0.9)


def brush(at, length, force, bright):
    t = np.arange(int(SR * length)) / SR
    out = band(rng.standard_normal(len(t)), 1800, bright) * np.sin(np.pi * np.clip(t / length, 0, 1) ** 0.6) ** 2
    put('brushes', out * force * 0.02, at, 0.25, 0.3)


# chord name: bass note, left hand, strings
CHORDS = {
    "D": (38, (54, 57, 61, 64), (57, 66, 73)), "Bm": (35, (57, 61, 62, 66), (59, 66, 73)), "G": (43, (54, 57, 59, 62), (59, 66, 69)),
    "Asus": (33, (55, 59, 62, 64), (59, 62, 67)), "A13": (33, (55, 59, 61, 66), (59, 61, 67)), "F#m": (42, (52, 57, 61, 64), (57, 64, 69)),
    "B7": (35, (51, 57, 60, 66), (57, 63, 66)), "Em": (40, (55, 59, 62, 66), (59, 66, 67)),
}
# each bar: its chords, then the melody as (beat, note, beats), then its beats if not four
SONG = [
    (["D"], [(1, 69, .5), (1.5, 73, .5), (2, 78, 1.5), (3.5, 76, .5)]),
    (["Bm"], [(0, 74, 1.5), (1.5, 73, .5), (2, 69, 2)]),
    (["G"], [(1, 71, .5), (1.5, 74, .5), (2, 78, 1), (3, 81, 1)]),
    (["Asus", "A13"], [(0, 79, 1.5), (1.5, 78, .5), (2, 76, 2)]),
    (["F#m", "B7"], [(.5, 73, .5), (1, 76, .5), (1.5, 81, 1.5), (3, 78, .5), (3.5, 75, .5)]),
    (["Em"], [(0, 78, 1.5), (1.5, 76, .5), (2, 74, 1), (3, 71, 1)]),
    (["Em", "A13"], [(.5, 71, .5), (1, 74, .5), (1.5, 78, .5), (2, 76, 1), (3, 73, 1)]),
    (["D"], [(0, 76, 3)]),
    # part two starts here, at 30 s
    (["G"], [(1, 78, .5), (1.5, 81, .5), (2, 83, 1.5), (3.5, 81, .5)]),
    (["F#m", "B7"], [(0, 81, 1), (1, 76, 1), (2, 78, 1), (3, 75, 1)]),
    (["Em"], [(0, 74, 1.5), (1.5, 78, .5), (2, 79, 1), (3, 83, 1)]),
    (["A13"], [(0, 76, 1), (1, 73, 1)], 2),  # half a bar, leaning into the last chord
]
swing = lambda b: b + 0.09 if b % 1 == 0.5 else b  # the off-beats come a touch late
start = 0
for bar, (names, tune, *beats) in enumerate(SONG):
    beats = beats[0] if beats else 4
    share = beats / len(names)
    for k, name in enumerate(names):
        low, hand, high = CHORDS[name]
        s = start + k * share
        when = lambda b: (s + swing(b)) * BEAT + rng.uniform(0.004, 0.016)
        for j, m in enumerate(hand):  # the chord, rolled a little, then broken upwards
            piano(m, when(0) + j * 0.022, share * BEAT * 0.97, 0.3 + rng.uniform(-.02, .02))
        for j, b in enumerate(np.arange(1, share, 0.5)):
            if b != 2 or share == 2:
                piano(hand[(1, 2, 3, 2, 1, 2)[j]], when(b), (share - b) * BEAT, 0.2 + rng.uniform(-.03, .03))
        if bar > 0:
            bass(low, when(0), share * BEAT * 0.62, 0.9)
            bass(low + (7 if low < 40 else -5), when(share - (1 if share == 4 else .5)), BEAT * (0.8 if share == 4 else .4), 0.6)
        if bar > 1:
            strings(high, s * BEAT - 0.3, share * BEAT, 0.8 if bar < 8 else 1.05)
    for b, m, d in tune:
        at = (start + swing(b)) * BEAT + rng.uniform(0.006, 0.022)
        piano(m, at, d * BEAT * 1.05, 0.56 + 0.05 * (b == 2) + rng.uniform(-.04, .04))
        if bar in (8, 10) and b >= 2:
            piano(m - 12, at + 0.01, d * BEAT, 0.3)
    if 2 <= bar:
        for b in range(beats):
            brush((start + b) * BEAT, BEAT * 0.95, 0.5, 7000)
            if b % 2:
                brush((start + b) * BEAT - 0.01, 0.16, 1.1, 9500)
    start += beats
end = start * BEAT  # 43.125 s, where the title card comes up
bass(38, end, 5.4, 0.8)
strings((57, 62, 66, 73), end - 0.3, 3.4, 1.0)
for j, m in enumerate((45, 54, 59, 64, 69, 74, 78)):
    piano(m, end + 0.01 + j * 0.085, 6, 0.42 + 0.02 * j)
piano(86, end + 2 * BEAT, 4, 0.3)

# The room: a hall of about two seconds, the highs dying first, different in each ear.
t = np.arange(int(SR * 2.6)) / SR
hall = np.zeros((len(t), 2))
for lo, hi, decay in ((150, 500, 2.1), (500, 2000, 1.8), (2000, 6500, 1.0)):
    for ear in (0, 1):
        hall[:, ear] += band(rng.standard_normal(len(t)), lo, hi) * 10 ** (-3 * t / decay)
hall *= np.clip((t - 0.018) / 0.03, 0, 1)[:, None]
hall /= np.sqrt((hall ** 2).sum(0))
LEVEL = {"piano": 0, "strings": -11, "bass": -9, "brushes": -21}  # decibels beside the piano, as the ear weighs them
ear = butter(2, [250, 9000], "band", fs=SR, output="sos")
mix = 0
for part, gain in LEVEL.items():
    dry, wet = parts[part]
    sound = dry + 0.5 * np.stack([fftconvolve(wet[:, c], hall[:, c])[:len(dry)] for c in (0, 1)], 1)
    weigh = lambda x: np.sqrt((sosfilt(ear if part != "bass" else butter(2, [60, 9000], "band", fs=SR, output="sos"), x, axis=0) ** 2).mean())
    print(part, round(20 * np.log10(weigh(sound)), 1))
    mix = mix + sound / weigh(sound) * 10 ** (gain / 20)
mix = sosfilt(butter(2, 32, "high", fs=SR, output="sos"), mix, axis=0)[:int(SR * LENGTH)]
# The last chord dies away by itself; this only takes the end of it down to nothing, too slowly to be heard as a cut.
mix *= np.sin(np.pi / 2 * np.clip((LENGTH - 0.05 - np.arange(len(mix)) / SR) / 3.2, 0, 1))[:, None] ** 2
wavfile.write(sys.argv[1], SR, (mix / abs(mix).max() * 0.7).astype(np.float32))
