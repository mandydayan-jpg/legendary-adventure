"""Sounds of the game. Recordings in the public domain (CC0) are cut, cleaned and layered. Engine, tyres, wind, rain, rounds that fly past
and the weight below blasts and steps are calculated, nothing else comes from anywhere.

    python tools/sounds.py fetch          downloads the recordings -> tools/.cache/audio (the licence of every page is checked again)
    python tools/sounds.py [name ...]     all sounds, or only these -> public/assets/sound/sounds.bin
    python tools/sounds.py sheet [name]   pictures of the spectra and a table of levels -> tools/.cache/out/sound

Every sound is one channel, 48 kHz, MP3, because every browser can decode that. A short click stands 25 ms before each sound: decoders
add a silence of their own at the start, and the click shows where the sound really begins. "loud" is the loudest tenth of a second,
weighted like the ear (ITU-R BS.1770), so the game can give every sound the level it should have.
"""
import glob
import json
import os
import re
import struct
import subprocess
import sys
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

import numpy as np
from scipy import signal

HERE = os.path.dirname(os.path.abspath(__file__))
REC = os.path.join(HERE, '.cache', 'audio')
OUT = os.path.join(HERE, '.cache', 'out', 'sound')
DST = os.path.join(HERE, '..', 'public', 'assets', 'sound', 'sounds.bin')
FFMPEG = os.environ.get('FFMPEG', 'ffmpeg')
SR = 48000
CLICK = 0.025

# Pages on opengameart.org, all CC0, and who made the recordings.
SOURCES = {
    'the-free-firearm-sound-library': 'Ben Jaszczak, Brian Nelson, Kevin Heras, Matthew Nanney',
    'door-open-door-close': 'Iwan Gabovitch (qubodup)', 'door-lock-sounds': 'Cough-E', 'creaky-door-hinge-spooky': 'named on the page',
    'fantozzis-footsteps-grasssand-stone': 'Fantozzi', 'different-steps-on-wood-stone-leaves-gravel-and-mud': 'TinyWorlds',
    'cardoorsfx': 'looneybits', 'car-engine-start-01': 'looneybits', 'car-sound-effects-pack-low-quality': 'GGBotNet', 'some-sounds-0': 'Ziph',
    '100-cc0-metal-and-wood-sfx': 'rubberduck', '75-cc0-breaking-falling-hit-sfx': 'rubberduck', '25-cc0-bang-firework-sfx': 'rubberduck', '100-cc0-sfx-2': 'rubberduck',
    'glass-break': 'Till Behrend', 'muffled-distant-explosion': 'NenadSimic', 'cave-in': 'StarNinjas', 'impact': 'qubodup',
    'mechanical-sounds': 'BMacZero (Brian MacIntosh)', 'metal-impact-sounds': 'BMacZero (Brian MacIntosh)', 'gun-reload-sound-effects': 'BMacZero (Brian MacIntosh)',
    'gun-reload-sounds': 'SpringySpringo', 'equipment-clicks-ii': 'LFA', 'metal-interactions': 'qubodup',
}


# ---------------------------------------------------------------- recordings
def fetch():
    import zipfile

    import py7zr
    site = 'https://opengameart.org'

    def get(url, to=None):
        r = subprocess.run(['curl', '-sS', '-L', '--max-time', '900', '-A', 'tactical-game-build/0.1', url] + (['-o', to] if to else []), capture_output=True, check=True)
        return r.stdout.decode('utf8', 'replace')

    for slug in SOURCES:
        guns = slug == 'the-free-firearm-sound-library'
        d = os.path.join(REC, 'guns' if guns else os.path.join('oga', slug))
        if os.path.isdir(d):
            continue
        page = get(f'{site}/content/{slug}')
        if not re.search(r"license-name'>CC0<", page):
            raise SystemExit(f'{slug}: the page does not say CC0')
        os.makedirs(d)
        for url in dict.fromkeys(re.findall(r'<a href="(' + site + r'/sites/default/files/[^"]+\.(?:wav|mp3|ogg|flac|zip|7z))"', page, re.I)):
            f = os.path.join(d, re.sub(r'[^\w.-]', '_', urllib.parse.unquote(url.rsplit('/', 1)[1])))
            get(url, f)
            if f.lower().endswith(('.zip', '.7z')):
                z = zipfile.ZipFile(f) if f.lower().endswith('.zip') else py7zr.SevenZipFile(f)
                names = z.namelist() if f.lower().endswith('.zip') else z.getnames()
                if any(n.startswith('/') or '..' in n.split('/') for n in names):
                    raise SystemExit(f'{f}: strange file names inside')
                z.extractall(d if guns else os.path.join(d, 'x'))
        print(slug, SOURCES[slug])


@lru_cache(None)
def find(name):
    """Path of a recording from "page/file". Guns: "guns/folder/file"."""
    d, f = name.rsplit('/', 1)
    base = os.path.join(REC, d if d.startswith('guns') else os.path.join('oga', d))
    if d.startswith('guns/'):
        base = os.path.join(REC, 'guns', 'Prepared SFX Library', d[5:])
    for ext in ('flac', 'wav', 'ogg', 'mp3'):
        hits = sorted(p for p in glob.glob(os.path.join(glob.escape(base), '**', glob.escape(f) + '.' + ext), recursive=True) if '__MACOSX' not in p)
        if hits:
            return hits[0]
    raise SystemExit(f'no recording {name}')


@lru_cache(None)
def whole(name):
    b = subprocess.run([FFMPEG, '-v', 'error', '-nostdin', '-i', find(name), '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(b, np.float32).reshape(-1, 2).astype(np.float64)


def rec(name, a=0.0, sec=None, ch=None):
    """Part of a recording. ch: 0 or 1 = only this microphone, else both together."""
    x = whole(name)
    x = x[int(a * SR):None if sec is None else int((a + sec) * SR)]
    return x.mean(1) if ch is None else x[:, ch].copy()


def take(name, at, sec, ch=None, lead=0.0015):
    """Part of a recording that starts exactly where the noise near "at" starts."""
    x = rec(name, max(0, at - 0.06), sec + 0.2, ch)
    first = int(np.argmax(np.abs(x) > 0.08 * np.abs(x[:int(0.16 * SR)]).max()))
    first = max(0, first - int(lead * SR))
    return fade(x[first:first + int(sec * SR)], 0.0008, min(0.35 * sec, 0.4))


# ---------------------------------------------------------------- tools of the workshop
def t_of(sec):
    return np.arange(int(sec * SR)) / SR


def db(v):
    return 10 ** (v / 20)


def unit(x):
    return x / (np.abs(x).max() + 1e-12)


def fade(x, a=0.002, b=0.05):
    x = x.copy()
    na, nb = min(len(x), int(a * SR)), min(len(x), int(b * SR))
    if na:
        x[:na] *= np.linspace(0, 1, na)
    if nb:
        x[-nb:] *= np.cos(np.linspace(0, np.pi / 2, nb)) ** 2
    return x


def lp(x, f, n=2):
    return signal.sosfilt(signal.butter(n, min(f, SR * 0.49), 'low', fs=SR, output='sos'), x)


def hp(x, f, n=2):
    return signal.sosfilt(signal.butter(n, f, 'high', fs=SR, output='sos'), x)


def bell(x, f, gain, q=1.0):
    """Raises or lowers the surroundings of one frequency."""
    a = db(gain / 2)
    w = 2 * np.pi * f / SR
    k = np.sin(w) / (2 * q)
    b = np.array([1 + k * a, -2 * np.cos(w), 1 - k * a])
    c = np.array([1 + k / a, -2 * np.cos(w), 1 - k / a])
    return signal.lfilter(b / c[0], c / c[0], x)


def speed(x, r):
    """Plays r times as fast, so everything also becomes r times as high."""
    return signal.resample(np.concatenate([x, np.zeros(256)]), int((len(x) + 256) / r))[:int(len(x) / r)]


def drive(x, k):
    """Dense and loud, like a microphone that is close to its limit."""
    return np.tanh(k * unit(x)) / np.tanh(k)


def lay(sec, *parts):
    """Layers: (sound, seconds, level in dB). Every sound is brought to the same height first and ends softly."""
    out = np.zeros(int(sec * SR))
    for x, at, level in parts:
        i = int(at * SR)
        n = min(len(x), len(out) - i)
        if n > 0:
            out[i:i + n] += fade(unit(x)[:n], 0, 0.02) * db(level)
    return out


def clean(x, k=1.6, floor=0.06):
    """Takes the steady noise of the microphone out of a recording: what is there even in the quietest moments."""
    f, t, s = signal.stft(x, SR, nperseg=1024, noverlap=768)
    a = np.abs(s)
    still = np.sort(a, axis=1)[:, :max(2, a.shape[1] // 8)].mean(1, keepdims=True)
    g = np.clip(1 - (k * still / (a + 1e-12)) ** 2, floor ** 2, 1) ** 0.5
    g = signal.convolve2d(g, np.ones((3, 3)) / 9, 'same', 'symm')
    return signal.istft(s * g, SR, nperseg=1024, noverlap=768)[1][:len(x)]


def noise(sec, seed):
    return np.random.default_rng(seed).normal(0, 1, int(sec * SR))


def sweep(sec, centre, width, level, seed):
    """Noise around a frequency that moves. centre in Hz, width in octaves and level are functions of the time in seconds."""
    f, t, s = signal.stft(noise(sec, seed), SR, nperseg=512, noverlap=448)
    f = np.maximum(f, 20)[:, None]
    s = s * np.exp(-0.5 * (np.log2(f / centre(t)[None]) / width(t)[None]) ** 2) * level(t)[None]
    return signal.istft(s, SR, nperseg=512, noverlap=448)[1][:int(sec * SR)]


def thump(f0, sec, seed=1, air=0.35):
    """The weight of something that comes down: a low tone that falls, and dull noise."""
    t = t_of(sec * 7)
    ph = 2 * np.pi * np.cumsum(f0 * (1 + 0.7 * np.exp(-t / (sec * 0.35)))) / SR
    return fade(np.sin(ph) * np.exp(-t / sec) + air * lp(noise(sec * 7, seed), f0 * 4)[:len(t)] * np.exp(-t / (sec * 0.6)), 0.001, sec)


def rustle(sec, seed, soft=False):
    """Cloth and webbing that rub on each other."""
    g = np.random.default_rng(seed)
    t = t_of(sec)
    e = np.zeros(len(t))
    for i in range(int(3 + 4 * sec)):
        # One stroke: it starts fast and runs out.
        u = (t - (g.uniform(0.05, 0.75) if i else 0.01) * sec) / g.uniform(0.05, 0.16)
        e += g.uniform(0.35, 1) * np.where(u > 0, np.clip(u / 0.25, 0, 1) * np.exp(-u), 0)
    fibre = np.abs(lp(noise(sec, seed + 9), 90, 1))
    x = hp(noise(sec, seed + 7), 350)
    x = lp(x, 1700 if soft else 4200) + 0.6 * bell(lp(x, 900), 420, 9)
    return fade(x * e * (fibre / fibre.mean()) ** 1.3, 0.004, 0.05)


def crumbs(sec, seed, many, high=1.0, dense=0.45):
    """Stones and splinters that rain down after something broke."""
    g = np.random.default_rng(seed)
    names = [f'75-cc0-breaking-falling-hit-sfx/bfh1_rock_falling_{i:02d}' for i in range(1, 10)] + [f'100-cc0-sfx-2/sfx100v2_stones_{i:02d}' for i in range(1, 4)]
    parts = []
    for _ in range(many):
        at = min(sec - 0.3, g.exponential(dense) + g.uniform(0, 0.25))
        parts.append((speed(rec(names[g.integers(len(names))]), g.uniform(0.55, 1.2) * high), at, -g.uniform(0, 14) - 9 * at / sec))
    return fade(lay(sec, *parts), 0.01, 0.4)


# ---------------------------------------------------------------- weapons
SHOTS = {
    # name: (recording, microphone, seconds of the shots), how fast it is played, weight, cut of the low end
    'm4': ('guns/AR-15/D_32P', [(0.70, 0), (5.66, 1), (0.70, 1)], 1.0, -17, 85),
    'negev': ('guns/AR-15/D_32P', [(5.66, 0), (0.70, 1), (5.66, 1)], 0.93, -15, 72),
    'mag': ('guns/Mosin Nagant/M_21P', [(1.03, 0), (5.03, 1), (9.18, 0)], 0.97, -12, 62),
    'ak': ('guns/AK-47/C_28P', [(0.61, 0), (3.26, 1), (6.03, 0)], 1.0, -15, 78),
    'carlo': ('guns/Carl Gustav M45/G_31P', [(0.31, 0), (3.50, 1), (6.74, 0)], 1.0, -19, 95),
    'pistol': ('guns/Walther PPQ/X_39P', [(1.41, 0), (6.46, 1), (10.68, 0)], 1.0, -19, 95),
}
AFAR = {
    'm4': ('guns/AR-15/D_24P', [(0.55, 0), (3.92, 1)]), 'mag': ('guns/Mosin Nagant/M_26P', [(None, 0), (None, 1)]),
    'ak': ('guns/AK-47/C_31P', [(0.34, 0), (4.41, 1)]), 'smg': ('guns/Carl Gustav M45/G_20P', [(0.35, 0), (2.26, 1)]),
}


def shots():
    for name, (file, strokes, rate, weight, low) in SHOTS.items():
        for i, (at, ch) in enumerate(strokes):
            x = speed(take(file, at, 1.5, ch), rate)
            t = t_of(len(x) / SR)
            # The echo of the open range is lifted a little: that is what makes a shot sound big.
            x = unit(hp(x, low)) * (1 + 1.1 * np.clip((t - 0.06) / 0.1, 0, 1))
            x = drive(bell(bell(x, 900, -4, 0.9), 230, 6, 0.8), 2.1)
            bolt = hp(rec('gun-reload-sounds/assaultriflereload1_0', 1.265 if i != 1 else 1.20, 0.09), 900)
            x = lay(1.35, (x, 0, 0), (thump(78 if weight > -14 else 96, 0.03, i + 3), 0.001, weight), (fade(bolt, 0.001, 0.04), 0.045 + 0.004 * i, -21))
            yield f'{name}.{i}', fade(x, 0, 0.55), 128


def far():
    for name, (file, strokes) in AFAR.items():
        for i, (at, ch) in enumerate(strokes):
            if at is None:
                w = np.abs(rec(file))
                at = float(np.argmax(w > 0.5 * w.max())) / SR
            x = take(file, at, 2.4, ch)
            yield f'{name}_far.{i}', fade(drive(lp(hp(x, 60), 6500), 1.4), 0.001, 1.0), 96


def launcher():
    x = speed(take('guns/Model 12/K_22P', 0.84, 1.1, 0), 0.6)
    tube = bell(lp(x, 1500, 3), 190, 12, 3.0)
    yield 'launch.0', fade(lay(1.1, (tube, 0, 0), (thump(92, 0.045), 0, -14), (hp(take('guns/Model 12/K_22P', 0.84, 0.25, 1), 500), 0, -9), (speed(rec('mechanical-sounds/lightclunk1', 0.09, 0.2), 0.9), 0.01, -17)), 0.001, 0.5), 112
    y = speed(rec('25-cc0-bang-firework-sfx/cannon_04'), 0.85)
    gas = sweep(1.5, lambda t: 2600 * np.exp(-t / 0.9) + 500, lambda t: 0 * t + 1.1, lambda t: np.exp(-t / 0.42), 5)
    yield 'rocket.0', fade(drive(lay(1.6, (y, 0, 0), (gas, 0.02, -5), (thump(70, 0.06), 0, -12)), 1.8), 0.001, 0.5), 112


# ---------------------------------------------------------------- blasts
def burst(seed, kind):
    """The blast itself: a crack, the body, a deep push, and the roar of the hot gas. Stones come from crumbs()."""
    sec = {'frag': 3.0, 'charge': 2.6, 'stun': 1.9}[kind]
    hard = kind == 'stun'
    r = 1.0 + 0.07 * (seed % 3 - 1)
    t = t_of(sec)
    crack = hp(take('guns/AR-15/D_32P', 0.70 if seed % 2 else 5.66, 0.35, seed % 2), 300)
    body = [
        (speed(take('guns/Nova/O_21P', 0.43 if seed % 2 else 3.47, 1.3, seed % 2), (0.72 if hard else 0.40) * r), 0.0, 0),
        (speed(rec('25-cc0-bang-firework-sfx/bang_10'), 0.62 * r), 0.004, -4 if not hard else -12),
        (speed(rec(f'25-cc0-bang-firework-sfx/{"cannon_02" if kind == "frag" else "cannon_01"}'), (0.9 if hard else 0.55) * r), 0.006, -3),
        (speed(rec('25-cc0-bang-firework-sfx/bang_03', 0.06), 0.8 * r), 0.012, -9 if not hard else -20),
    ]
    low = np.sin(2 * np.pi * np.cumsum(31 + 62 * np.exp(-t / 0.075)) / SR) * np.exp(-t / (0.12 if hard else 0.38)) * (1 - np.exp(-t / 0.004))
    roar = sweep(sec, lambda t: 420 * np.exp(-t / 0.5) + 70, lambda t: 0 * t + 1.2, lambda t: (1 - np.exp(-t / 0.02)) * np.exp(-t / (0.16 if hard else 0.62)), seed)
    tear = sweep(sec, lambda t: 2600 * np.exp(-t / 0.16) + 330, lambda t: 0 * t + 1.0, lambda t: (1 - np.exp(-t / 0.002)) * (np.exp(-t / 0.07) + 0.22 * np.exp(-t / 0.5)), seed + 5)
    parts = [(crack, 0, 0), (low, 0, -9 if not hard else -16), (roar, 0.01, -7 if not hard else -14), (tear, 0.0, -1 if not hard else -3), *body]
    if not hard:
        parts.append((rec('muffled-distant-explosion/NenadSimic_-_Muffled_Distant_Explosion', 0, sec), 0.02, -17))
    x = lay(sec, *parts)
    x = drive(hp(x, 24), 3.4 if not hard else 2.6)
    return fade(x * (1 + 0.25 * np.clip(t / 0.4, 0, 1)), 0.0005, sec * 0.45)


def blasts():
    for i in (0, 1):
        yield f'blast.{i}', burst(i + 1, 'frag'), 128
    yield 'charge.0', lay(2.8, (burst(4, 'charge'), 0, 0), (speed(rec('75-cc0-breaking-falling-hit-sfx/bfh1_rock_breaking_01'), 0.7), 0.03, -8), (speed(rec('100-cc0-metal-and-wood-sfx/wood_breaking_01'), 0.75), 0.05, -12), (fade(rec('cave-in/cave_in_-_starninjas_0', 0.3, 2.5), 0.1, 1.6), 0.12, -17)), 128
    yield 'stun.0', burst(3, 'stun'), 128
    deep = rec('muffled-distant-explosion/NenadSimic_-_Muffled_Distant_Explosion', 0, 4.2)
    roll = lp(rec('100-cc0-sfx-2/sfx100v2_thunder_01', 0.72, 4.2), 700)
    body = speed(burst(2, 'frag'), 0.85)
    yield 'blast_far.0', fade(drive(lay(4.0, (lp(body, 420), 0, 0), (deep, 0, -3), (roll, 0.12, -6)), 1.6), 0.002, 1.6), 96
    for i in (0, 1):
        yield f'debris.{i}', crumbs(2.6, 11 + i, 26, 0.8), 96
    pop = lay(0.5, (speed(rec('25-cc0-bang-firework-sfx/shot_03'), 0.7), 0, 0), (thump(95, 0.03), 0, -4))
    yield 'pop.0', fade(pop, 0.001, 0.2), 96


# ---------------------------------------------------------------- what rounds do
def hits():
    p = '75-cc0-breaking-falling-hit-sfx/bfh1_'
    dust = lambda s: sweep(0.32, lambda t: 1500 * np.exp(-t / 0.2) + 400, lambda t: 0 * t + 1.3, lambda t: np.exp(-t / 0.05), s)
    for i, (a, b, r) in enumerate([('rock_hit_01', 'rock_falling_05', 0.8), ('rock_falling_04', 'rock_falling_06', 0.75), ('rock_breaking_03', 'rock_falling_08', 0.7), ('rock_hit_01', 'rock_falling_07', 0.62)]):
        yield f'hit_stone.{i}', fade(drive(lay(0.6, (speed(rec(p + a), r), 0, 0), (speed(rec(p + b), 0.9), 0.05, -11), (dust(i), 0, -5), (thump(150, 0.012), 0, -5)), 1.6), 0.0005, 0.2), 96
    for i, (a, r) in enumerate([('metal_hit_01', 0.8), ('metal_hit_03', 1.05), ('metal_hit_06', 1.1)]):
        yield f'hit_metal.{i}', fade(drive(lay(0.55, (speed(rec(p + a), r), 0, 0), (hp(rec('metal-impact-sounds/clink3', 0.025), 1500), 0, -10), (thump(170, 0.012), 0, -8)), 1.5), 0.0005, 0.2), 96
    for i, a in enumerate(['wood_hit_01', 'wood_hit_02']):
        yield f'hit_wood.{i}', fade(lay(0.45, (rec('100-cc0-metal-and-wood-sfx/' + a), 0, 0), (dust(i + 9), 0, -14)), 0.0005, 0.15), 96
    for i in (0, 1):
        yield f'hit_sand.{i}', fade(lay(0.45, (lp(dust(i + 20), 2600), 0, 0), (thump(120, 0.02, i), 0, -4), (lp(rec(f'fantozzis-footsteps-grasssand-stone/Fantozzi-SandR{i + 1}'), 4000), 0.01, -9)), 0.0005, 0.2), 80
    for i, a in enumerate(['glass_hit_01', 'glass_hit_02']):
        yield f'hit_glass.{i}', fade(lay(0.35, (rec(p + a), 0, 0)), 0.0005, 0.15), 80
    for i, a in enumerate(['qubodupImpactMeat01', 'qubodupImpactMeat02']):
        yield f'hit_body.{i}', fade(lay(0.4, (lp(rec('impact/' + a, 0, 0.4), 3500), 0, 0), (thump(110, 0.02), 0, -6)), 0.0005, 0.15), 80
    for i, r in enumerate([0.92, 1.06]):
        yield f'plate.{i}', fade(lay(1.1, (speed(rec('metal-impact-sounds/bong1', 0.028), 1.75 * r), 0, 0), (speed(rec('metal-impact-sounds/bing1', 0.028), 0.8 * r), 0, -8), (thump(190, 0.01), 0, -6)), 0.0005, 0.6), 96
    for i, (a, b) in enumerate([('glass_breaking_01', 'glass_falling_02'), ('glass_breaking_06', 'glass_falling_04')]):
        yield f'glass.{i}', fade(drive(lay(1.5, (rec('glass-break/glass_breaking', 0.03) if i == 0 else speed(rec('glass-break/glass_breaking', 0.03), 1.13), 0, 0), (rec(p + a), 0.0, -4), (rec(p + b), 0.32 + 0.1 * i, -9)), 1.4), 0.0005, 0.4), 112
    for i, (f0, f1, s) in enumerate([(5200, 1300, 0.10), (4300, 1000, 0.13), (6000, 1700, 0.085)]):
        # A round that passes faster than sound: a hard snap, then the air that closes behind it.
        n = np.zeros(int(0.42 * SR))
        n[0:10], n[10:20] = 1, -0.85
        snap = lp(n, 9000) * 1.0
        air = sweep(0.42, lambda t, f0=f0, f1=f1, s=s: f1 + (f0 - f1) * np.exp(-t / s), lambda t: 0 * t + 0.55, lambda t, s=s: (1 - np.exp(-t / 0.004)) * np.exp(-t / s), 40 + i)
        yield f'whiz.{i}', fade(lay(0.42, (snap, 0.002, 0), (hp(noise(0.02, i) * np.exp(-t_of(0.02) / 0.003), 1500), 0.002, -5), (air, 0.003, -8)), 0.0005, 0.15), 96


# ---------------------------------------------------------------- on foot
def steps():
    f = 'fantozzis-footsteps-grasssand-stone/Fantozzi-'
    six = ['L1', 'R1', 'L2', 'R2', 'L3', 'R3']
    for i, s in enumerate(six):
        x = hp(rec(f + 'Stone' + s), 90)
        yield f'step_stone.{i}', fade(lay(0.36, (bell(x, 3200, -3, 0.7), 0, 0), (thump(92, 0.018, i), 0.002, -5), (hp(rec(f + 'Sand' + s), 1200), 0.02, -17)), 0.001, 0.12), 80
        x = hp(rec(f + 'Sand' + s), 110)
        yield f'step_sand.{i}', fade(lay(0.42, (lp(speed(x, 0.92), 6500), 0, 0), (thump(74, 0.022, i + 9), 0.004, -9)), 0.002, 0.14), 80
    for i in range(4):
        x = lp(hp(speed(rec(f + 'Sand' + six[(i * 2 + 1) % 6]), 0.84), 100), 2600)
        yield f'step_dirt.{i}', fade(lay(0.42, (x, 0, 0), (thump(82, 0.024, i + 21), 0.002, -3), (rec(f + 'Stone' + six[i]), 0, -13)), 0.002, 0.14), 80
        g = np.random.default_rng(50 + i)
        x = hp(rec('different-steps-on-wood-stone-leaves-gravel-and-mud/gravel', 0.0, 0.55), 160)
        stones = [(speed(rec(f'100-cc0-sfx-2/sfx100v2_stones_{k:02d}'), g.uniform(0.75, 1.1)), g.uniform(0.0, 0.1), -9 - 4 * j) for j, k in enumerate(g.permutation(3) + 1)]
        yield f'step_gravel.{i}', fade(lay(0.45, (speed(x, [1.0, 1.14, 0.9, 1.24][i]), 0, 0), *stones, (thump(84, 0.02, i), 0.002, -7), (rec(f + 'Sand' + six[i]), 0, -7)), 0.002, 0.16), 80
        x = hp(rec(f + 'Stone' + six[(i * 2) % 6]), 140)
        yield f'step_tile.{i}', fade(lay(0.32, (bell(speed(x, 1.08), 2600, 4, 1.0), 0, 0), (thump(120, 0.012, i), 0.001, -8)), 0.001, 0.12), 80
    kit = 'equipment-clicks-ii/equipmentclicks'
    for i, (a, s) in enumerate([(0.14, 1), (2.07, 2), (3.80, 3)]):
        # Webbing, magazines and buckles that move with every fast step.
        yield f'kit.{i}', fade(lay(0.34, (rustle(0.3, s), 0, 0), (lp(take(kit, a, 0.12), 5000), 0.05, -13), (rec('mechanical-sounds/rattle1', 0.1 * i, 0.25), 0.03, -15)), 0.004, 0.12), 80


def over():
    f = 'fantozzis-footsteps-grasssand-stone/Fantozzi-Stone'
    slap = lp(rec('75-cc0-breaking-falling-hit-sfx/bfh1_hit_08'), 3800)
    scuff = lambda s, r: lp(speed(rec(f + s), r), 5200)
    for i, (a, b) in enumerate([('L2', 'R3'), ('R1', 'L3')]):
        yield f'vault.{i}', fade(lay(0.95, (slap, 0, 0), (speed(slap, 1.12), 0.07, -5), (rustle(0.8, 30 + i), 0.02, -7), (scuff(a, 0.7), 0.17, -5), (scuff(b, 0.82), 0.34, -9), (rec('mechanical-sounds/rattle1', 0, 0.6), 0.12, -13), (thump(88, 0.03, i), 0, -4)), 0.001, 0.25), 96
        yield f'hoist.{i}', fade(lay(1.35, (slap, 0, 0), (speed(slap, 0.94), 0.09, -3), (rustle(1.2, 40 + i), 0.04, -7), (scuff(a, 0.66), 0.28, -6), (scuff(b, 0.74), 0.55, -5), (scuff(a, 0.9), 0.86, -9), (rec('mechanical-sounds/rattle1', 0, 0.7), 0.3, -13), (thump(84, 0.03, i), 0, -4)), 0.001, 0.3), 96
        # Quiet: the hands feel for the edge, the cloth is pressed instead of rubbed, the soles are set down.
        yield f'creep.{i}', fade(lay(1.4, (rustle(1.3, 60 + i, True), 0, 0), (lp(slap, 700), 0.02, -9), (lp(scuff(a, 0.6), 1300), 0.42, -10), (lp(scuff(b, 0.64), 1300), 0.86, -12)), 0.02, 0.4), 80
        yield f'land.{i}', fade(lay(0.6, (thump(66, 0.04, i), 0, 0), (rustle(0.45, 70 + i), 0.01, -9), (rec('mechanical-sounds/rattle1', 0.02, 0.5), 0.015, -10), (lp(rec('mechanical-sounds/lightclunk1', 0.08, 0.2), 3500), 0.03, -14)), 0.001, 0.2), 96


# ---------------------------------------------------------------- doors of the houses
def doors():
    d = 'door-open-door-close/door-'
    creak = clean(rec('creaky-door-hinge-spooky/creaky_door_hinge'), 2.2, 0.03)
    for i, (a, at, r) in enumerate([('03', 0.25, 0.8), ('09', 0.92, 0.72), ('02', 1.42, 0.86)]):
        hinge = fade(hp(speed(creak[int(at * SR):int((at + 0.42) * SR)], r), 220), 0.04, 0.15)
        yield f'door_open.{i}', fade(lay(0.95, (rec(d + a), 0, 0), (hinge, 0.13, -14), (sweep(0.6, lambda t: 0 * t + 260, lambda t: 0 * t + 0.9, lambda t: np.exp(-0.5 * ((t - 0.22) / 0.12) ** 2), i), 0.05, -21)), 0.001, 0.25), 96
    for i, (a, at) in enumerate([('01', 0.13), ('07', 0.165), ('08', 0.12)]):
        yield f'door_shut.{i}', fade(drive(lay(0.75, (rec(d + a, at), 0, 0), (thump(72, 0.045, i), 0.012, -9)), 1.3), 0.003, 0.25), 96
    for i, (a, at) in enumerate([('DoorLock', 1.75), ('UnlockDoor', 2.6)]):
        # With care: the latch is held back, and the hinge hardly moves.
        hinge = fade(lp(hp(speed(creak[int(at * SR):int((at + 0.5) * SR)], 0.6), 200), 1700), 0.15, 0.3)
        yield f'door_ease.{i}', fade(lay(1.05, (lp(rec('door-lock-sounds/' + a), 2600), 0, 0), (hinge, 0.2, -13)), 0.004, 0.3), 80
        yield f'door_click.{i}', fade(lay(0.45, (lp(rec('door-lock-sounds/DoorLock', 0.1 * i, 0.2), 2400), 0, 0), (thump(105, 0.02, i), 0, -4)), 0.002, 0.15), 80


# ---------------------------------------------------------------- hands
def hands():
    r = 'gun-reload-sounds/assaultriflereload1_0'
    yield 'mag_out.0', fade(take(r, 0.26, 0.32), 0.001, 0.1), 96
    yield 'mag_in.0', fade(lay(0.3, (take(r, 1.04, 0.15), 0, 0), (rec('gun-reload-sound-effects/clipload1', 0.08, 0.17), 0.0, -5)), 0.001, 0.1), 96
    yield 'bolt.0', fade(lay(0.32, (take(r, 1.21, 0.3), 0, 0)), 0.001, 0.1), 96
    yield 'cover_up.0', fade(lay(0.5, (speed(rec('100-cc0-metal-and-wood-sfx/metal_open_01', 0.06, 0.6), 1.25), 0, 0), (rec('mechanical-sounds/lightclunk1', 0.09, 0.25), 0.0, -4)), 0.001, 0.2), 96
    yield 'belt.0', fade(lay(0.8, (rec('mechanical-sounds/rattle1'), 0, 0), (speed(rec('gun-reload-sound-effects/singlebullet1', 0.12), 0.9), 0.1, -4), (rec('gun-reload-sound-effects/singlebullet1', 0.12), 0.26, -6), (speed(rec('gun-reload-sound-effects/singlebullet1', 0.12), 1.1), 0.37, -8)), 0.004, 0.2), 96
    yield 'cover_down.0', fade(lay(0.5, (speed(rec('100-cc0-metal-and-wood-sfx/metal_close_01', 0.05, 0.6), 1.2), 0, 0), (thump(150, 0.02), 0.01, -6)), 0.001, 0.2), 96
    yield 'cock.0', fade(lay(0.5, (speed(rec('gun-reload-sounds/shotguncock_0', 0.04), 0.86), 0, 0)), 0.002, 0.15), 96
    yield 'tube.0', fade(lay(0.35, (speed(rec('mechanical-sounds/mechanical1', 0.3, 0.3), 0.85), 0, 0), (thump(170, 0.015), 0, -8)), 0.001, 0.12), 96
    yield 'shell.0', fade(lay(0.3, (speed(rec('gun-reload-sound-effects/clipload1', 0.07), 0.8), 0, 0), (thump(200, 0.012), 0.02, -5)), 0.001, 0.1), 96
    yield 'empty.0', fade(lay(0.12, (rec('mechanical-sounds/typewriter'), 0, 0)), 0.001, 0.04), 96
    yield 'pin.0', fade(lay(0.45, (hp(rec('metal-impact-sounds/clink2', 0.03), 1800), 0, 0), (rec('mechanical-sounds/squeakyclick1', 0.1, 0.25), 0.05, -5), (speed(hp(rec('metal-impact-sounds/clink3', 0.025), 2000), 1.3), 0.2, -11)), 0.001, 0.15), 96
    yield 'throw.0', fade(lay(0.5, (sweep(0.4, lambda t: 500 + 900 * np.exp(-0.5 * ((t - 0.14) / 0.06) ** 2), lambda t: 0 * t + 0.8, lambda t: np.exp(-0.5 * ((t - 0.14) / 0.055) ** 2), 3), 0, 0), (rustle(0.35, 81), 0, -6), (speed(hp(rec('metal-impact-sounds/clink1_0', 0.025), 1500), 1.25), 0.15, -10)), 0.004, 0.15), 96
    for i, r in enumerate([0.95, 1.15]):
        yield f'bounce_hard.{i}', fade(lay(0.4, (speed(rec('metal-impact-sounds/thud3', 0.01), 1.25 * r), 0, 0), (speed(hp(rec('metal-impact-sounds/clink1_0', 0.025), 1200), 0.8 * r), 0, -7), (thump(180, 0.012, i), 0, -6)), 0.0005, 0.15), 96
        yield f'bounce_soft.{i}', fade(lay(0.4, (thump(110, 0.022, i + 5), 0, 0), (lp(rec(f'fantozzis-footsteps-grasssand-stone/Fantozzi-SandL{i + 1}'), 3500), 0, -4)), 0.001, 0.15), 80
    yield 'place.0', fade(lay(0.6, (rec('metal-interactions/metal_button_press2', 0, 0.5), 0, 0), (rustle(0.4, 90), 0.02, -9)), 0.001, 0.2), 96
    t = t_of(0.085)
    tone = np.sign(np.sin(2 * np.pi * 2730 * t)) * 0.4 + np.sin(2 * np.pi * 2730 * t)
    yield 'beep.0', fade(lp(tone, 7000), 0.002, 0.02), 80


# ---------------------------------------------------------------- vehicle
def car():
    a, b = 'cardoorsfx/door_opening', 'cardoorsfx/door_closing'
    phone = 'car-sound-effects-pack-low-quality/Car_'
    yield 'car_handle.0', fade(lay(0.4, (hp(rec(a, 0.06, 0.32), 90), 0, 0), (rec('mechanical-sounds/lightclunk1', 0.09, 0.2), 0.02, -9)), 0.002, 0.15), 96
    yield 'car_open.0', fade(lay(0.75, (hp(rec(a, 0.46, 0.5), 80), 0, 0), (lp(clean(rec(phone + 'Door_Open', 0.05)), 2500), 0, -7), (sweep(0.6, lambda t: 0 * t + 340, lambda t: 0 * t + 1, lambda t: np.exp(-0.5 * ((t - 0.2) / 0.1) ** 2), 2), 0, -12)), 0.002, 0.25), 96
    yield 'car_shut.0', fade(drive(lay(0.8, (rec(b, 0.05), 0, 0), (lp(clean(rec(phone + 'Door_Close', 0.06)), 900), 0.0, -4), (thump(58, 0.055), 0.01, -3), (hp(rec('mechanical-sounds/lightclunk1', 0.09, 0.2), 700), 0.012, -13)), 1.5), 0.001, 0.3), 112
    foam = lp(noise(0.8, 4), 700) * np.exp(-0.5 * ((t_of(0.8) - 0.22) / 0.1) ** 2)
    yield 'car_sit.0', fade(lay(0.95, (rustle(0.8, 95), 0, 0), (foam, 0, -1), (thump(48, 0.06), 0.16, -8), (lp(speed(rec('100-cc0-metal-and-wood-sfx/wood_squeak_02'), 0.55), 1500), 0.2, -18)), 0.01, 0.3), 96
    x = rec('car-engine-start-01/generic_car_startengine_1', 0.05, 0.92)
    yield 'crank.0', fade(lay(0.92, (hp(x, 60), 0, 0), (lp(x, 260), 0, 2)), 0.004, 0.12), 96
    yield 'handbrake.0', fade(rec('some-sounds-0/handbrake', 0.05, 0.6), 0.002, 0.2), 96
    yield 'catch.0', turning(lambda t: 230 + 1250 * (1 - np.exp(-t / 0.11)) * np.exp(-np.maximum(t - 0.25, 0) / 0.55) + 560 * np.clip((t - 0.3) / 0.6, 0, 1), lambda t: np.clip(1 - t / 0.9, 0.1, 1), 1.2, 5, 0.01, 0.45), 112
    yield 'stall.0', lay(1.0, (turning(lambda t: np.maximum(60, 800 - 1050 * t), lambda t: 0 * t + 0.05, 0.85, 6, 0.005, 0.2), 0, 0), (lp(clean(rec(phone + 'Trunk_Open', 0.05)), 700), 0.62, -10)), 96
    m = '100-cc0-metal-and-wood-sfx/'
    p = '75-cc0-breaking-falling-hit-sfx/bfh1_'
    yield 'crash_small.0', fade(drive(lay(0.7, (rec(m + 'metal_slam_01', 0.03), 0, 0), (thump(85, 0.035), 0, -2), (rec(p + 'metal_hit_04'), 0, -5)), 1.5), 0.0005, 0.25), 112
    yield 'crash_small.1', fade(drive(lay(0.7, (lp(clean(rec(phone + 'Hood_Close', 0.1, 0.6)), 3200), 0, 0), (thump(78, 0.04), 0, -2), (rec(p + 'metal_hit_02'), 0, -5)), 1.5), 0.0005, 0.25), 112
    big = [(speed(rec(m + 'metal_slam_01', 0.03), 0.72), 0, 0), (thump(52, 0.09), 0, 0), (speed(rec(p + 'metal_falling_02'), 0.8), 0.0, -3), (speed(rec(m + 'metal_sheet_02'), 0.8), 0.02, -6), (rec(p + 'metal_falling_01'), 0.12, -7), (rec(p + 'glass_falling_01'), 0.05, -9), (rec(p + 'glass_breaking_04'), 0.1, -9), (speed(rec('25-cc0-bang-firework-sfx/bang_08', 0.06), 0.7), 0, -6)]
    yield 'crash_big.0', fade(drive(lay(1.6, *big), 2.2), 0.0005, 0.5), 128
    yield 'bump.0', fade(lay(0.6, (thump(46, 0.07), 0, 0), (lp(rec(p + 'hit_07'), 900), 0, -5), (lp(rec(p + 'metal_hit_05'), 1500), 0.01, -13)), 0.001, 0.25), 96
    yield 'climb_kerb.0', fade(lay(0.35, (thump(70, 0.03), 0, 0), (lp(rec(p + 'hit_06'), 1200), 0, -5)), 0.001, 0.15), 80


REVS = [800, 1150, 1600, 2150, 2850, 3700, 4700]


def cylinders(phase, load, seed, sec):
    """Pulses of a four-cylinder diesel along the crank: pressure at the exhaust, pull at the intake, blows on the block. phase counts firings."""
    g = np.random.default_rng(seed)
    late, strong = np.array([0, 0.013, -0.010, 0.007]), np.array([0, 0.08, -0.06, 0.04])
    n = len(phase)
    out, draw, hit = np.zeros(n), np.zeros(n), np.zeros(n)
    first, last = phase[0], phase[-1]
    ring = sec is not None
    many = round(last + (last - first) / (n - 1) - first) if ring else int(last) + 2
    rate = np.gradient(phase) * SR
    for i in range(many):
        c = i % 4
        at = i + late[c] + g.normal(0, 0.008)
        q = float(np.interp(at, phase, load)) if not ring else load
        a = 1 + strong[c] + g.normal(0, 0.16 - 0.1 * q)
        u = phase - at
        if ring:
            u = u % many
        on = (u >= 0) & (u < 3.2)
        v = u[on]
        s = v / rate[on]
        blow = (1 - np.exp(-s / 0.00035)) * np.exp(-v / 0.21)
        push = np.sin(np.pi * np.clip((v - 0.15) / 1.1, 0, 1)) ** 2
        out[on] += a * ((0.22 + 0.78 * q) * blow + 0.2 * push)
        draw[on] += (0.3 + 0.7 * q) * np.sin(np.pi * np.clip((v - 1.05) / 1.15, 0, 1)) ** 2
        for lag, k in ((0.0, 1.0), (0.31, 0.16), (0.56, 0.22), (0.83, 0.12)):
            j = int(np.searchsorted(phase, (at + lag) % many if ring else at + lag))
            if j < n:
                hit[j] += k * (0.55 + 0.45 * q) * (1 + g.normal(0, 0.3))
    return out, draw, hit


def voiced(out, draw, hit, load, rpm, seed):
    """Sends the pulses through pipes, silencer, air box and block. Everything goes around in a ring, so a loop has no seam."""
    n = len(out)
    f = np.fft.rfftfreq(n, 1 / SR)
    w = 2j * np.pi * f
    g = np.random.default_rng(seed + 99)
    pipe = lambda sec, back, dull: 1 / (1 - back * np.exp(-f / dull) * np.exp(-w * sec))
    low = lambda c, k=1: 1 / (1 + (f / c) ** (2 * k)) ** 0.5
    peak = lambda c, q: 1 / (1 + 1j * q * (f / c - c / np.maximum(f, 1e-3)))
    through = lambda x, h: np.fft.irfft(np.fft.rfft(x) * h, n)
    tail = pipe(0.0108, -0.52, 700) * pipe(0.0034, -0.38, 1600) * low(230) * low(620 + 900 * load, 2) * (f / 90) / (1 + (f / 90) ** 2) ** 0.5
    x = through(out, tail)
    hiss = through(g.normal(0, 1, n) * np.sqrt(np.clip(out / (out.max() + 1e-9), 0, 1)), low(3200) * (f / 700) / (1 + (f / 700) ** 2) ** 0.5)
    box = through(draw, (peak(96, 2.2) + 0.8 * peak(215, 3) + 0.35 * peak(430, 4)) * low(900, 2) * (f / 60) / (1 + (f / 60) ** 2) ** 0.5)
    block = sum(a * peak(c, q) for c, q, a in ((640, 7, 0.8), (1010, 9, 1.0), (1480, 11, 0.9), (1960, 12, 0.75), (2700, 13, 0.55), (3600, 14, 0.4), (4900, 14, 0.22)))
    knock = through(hit, block * np.exp(-((f / 4200) ** 2)))
    turns = rpm / 60
    fan = through(g.normal(0, 1, n), low(1500) * (f / 260) / (1 + (f / 260) ** 2) ** 0.5)
    e = lambda y: y / (np.sqrt((y ** 2).mean()) + 1e-12)
    high = (turns / 60) ** 0.8
    return e(x) + e(box) * (0.1 + 0.42 * load) + e(hiss) * (0.03 + 0.16 * load * high) + e(knock) * (0.46 + 0.1 * load) * (0.9 + 0.3 * high) + e(fan) * 0.15 * high


def engine(rpm, load, seed=3, sec=1.3):
    """One loop of the running engine at a steady speed, whole turns only."""
    fire = 30 / rpm
    many = 4 * max(3, round(sec / (4 * fire)))
    n = round(many * fire * SR)
    phase = np.arange(n) / n * many
    a, b, c = cylinders(phase, load, seed, sec)
    return voiced(a, b, c, load, rpm, seed)


def turning(revs, load, sec, seed, a, b):
    """The engine while its speed changes: starting and dying."""
    t = t_of(sec + 0.3)
    r = revs(t)
    phase = np.cumsum(r / 30) / SR
    q = load(t)
    x = voiced(*cylinders(phase, q, seed, None), float(q.mean()), float(r.mean()), seed)
    return fade((x * np.clip(r / 700, 0.15, 1.2) ** 0.7)[:int(sec * SR)], a, b)


# ---------------------------------------------------------------- what goes on and on
def ring(sec, shape, seed):
    """Noise with a given spectrum that joins up with its own beginning."""
    n = int(sec * SR)
    f = np.fft.rfftfreq(n, 1 / SR)
    g = np.random.default_rng(seed)
    s = shape(np.maximum(f, 1)) * np.exp(2j * np.pi * g.uniform(size=len(f)))
    s[f < 18] = 0
    return np.fft.irfft(s, n) * n ** 0.5


def breath(sec, seed, amount, fast=0.8):
    """Slow changes of the strength, also in a ring."""
    y = ring(sec, lambda f: 1 / (1 + (f / 400) ** 4), seed)
    n = len(y)
    f = np.fft.rfftfreq(n, 1 / SR)
    g = np.random.default_rng(seed + 1)
    k = np.exp(2j * np.pi * g.uniform(size=len(f))) * (f > 0) * np.exp(-(f / fast) ** 2)
    y = np.fft.irfft(k, n)
    return np.exp(amount * y / (y.std() + 1e-12))


def sprinkle(sec, seed, per_sec, make):
    """Small sounds at random places of a ring."""
    n = int(sec * SR)
    out = np.zeros(n)
    g = np.random.default_rng(seed)
    for _ in range(int(per_sec * sec)):
        x, a = make(g)
        i = (int(g.uniform(0, n)) + np.arange(len(x))) % n
        out[i] += x * a
    return out


def loops():
    hum = lambda f, c, w: np.exp(-0.5 * (np.log2(f / c) / w) ** 2)
    e = lambda y: y / (np.sqrt((y ** 2).mean()) + 1e-12)
    # Tyres on a rough road: most of it lies around 900 Hz, with the tread as a soft tone below it.
    yield 'road', e(ring(3.0, lambda f: hum(f, 850, 0.75) + 0.8 * hum(f, 210, 0.8) + 0.25 * hum(f, 2600, 0.9), 1)) * breath(3.0, 2, 0.1, 3), 3.0, 80
    grain = lambda g: (hp(g.normal(0, 1, int(0.012 * SR)), 700 * g.uniform(0.8, 2.5)) * np.exp(-np.arange(int(0.012 * SR)) / SR / g.uniform(0.0008, 0.0035)), g.exponential(0.5))
    yield 'loose', e(lp(sprinkle(3.0, 3, 900, grain), 3800)) + 0.55 * e(ring(3.0, lambda f: hum(f, 420, 1.1), 4)) * breath(3.0, 5, 0.25, 4), 3.0, 96
    # Rubber that slides on asphalt sticks and slips a thousand times a second: a few rough tones close to each other.
    n = int(2.4 * SR)
    t = np.arange(n) / SR
    howl = np.zeros(n)
    for i, (f0, a) in enumerate([(845, 1), (962, 0.8), (1105, 0.6)]):
        wob = np.log(breath(2.4, 60 + i, 1.0, 9))
        ph = 2 * np.pi * round(f0 * 2.4) * t / 2.4
        turn = np.cumsum(wob) / SR * 2 * np.pi * f0 * 0.018
        ph = ph + turn - turn[-1] * t / 2.4
        howl += a * breath(2.4, 70 + i, 0.35, 7) * sum(np.sin(k * ph) * d for k, d in ((1, 1), (2, 0.42), (3, 0.2), (4, 0.1)))
    yield 'squeal', e(howl) + 0.32 * e(ring(2.4, lambda f: hum(f, 1500, 0.9) + 0.4 * hum(f, 400, 1), 6)), 2.4, 96
    yield 'plough', e(lp(sprinkle(2.4, 7, 2600, grain), 3300)) * breath(2.4, 9, 0.3, 6) + 0.9 * e(ring(2.4, lambda f: hum(f, 330, 1.2) + 0.4 * hum(f, 1800, 1), 8)), 2.4, 96
    yield 'gust', e(ring(4.0, lambda f: hum(f, 190, 1.0) + 0.35 * hum(f, 700, 1.0), 10)) * breath(4.0, 11, 0.12, 2), 4.0, 64
    yield 'wind', e(ring(7.0, lambda f: hum(f, 240, 0.9) + 0.22 * hum(f, 900, 0.8) + 0.05 * hum(f, 3000, 1), 12)) * breath(7.0, 13, 0.55, 0.6), 7.0, 64
    drop = lambda g: (np.sin(2 * np.pi * np.cumsum(g.uniform(1800, 6500) * (1 + 0.5 * np.arange(300) / 300)) / SR) * np.exp(-np.arange(300) / g.uniform(20, 70)), g.exponential(0.6))
    yield 'rain', e(ring(4.0, lambda f: hum(f, 5200, 1.0) + 0.45 * hum(f, 1400, 1.1), 14)) + 0.7 * e(sprinkle(4.0, 15, 420, drop)), 4.0, 96
    crack = lambda g: (hp(g.normal(0, 1, int(0.02 * SR)), 500) * np.exp(-np.arange(int(0.02 * SR)) / SR / g.uniform(0.0006, 0.004)), min(g.exponential(1.0), 2.2))
    x = rec('some-sounds-0/fire seamless')
    sec = len(x) / SR
    fire = np.fft.irfft(np.fft.rfft(x) * (np.fft.rfftfreq(len(x), 1 / SR) > 45), len(x))
    yield 'fire', 0.8 * e(fire) + 0.75 * e(sprinkle(sec, 16, 26, crack))[:len(x)] + 0.5 * e(ring(sec, lambda f: hum(f, 900, 1.3), 17))[:len(x)], sec, 96
    yield 'hiss', e(ring(3.0, lambda f: hum(f, 6200, 0.8) + 0.3 * hum(f, 2300, 0.9) + 0.12 * hum(f, 300, 0.8), 18)) * breath(3.0, 19, 0.08, 5), 3.0, 80
    for i, rpm in enumerate(REVS):
        for name, load in (('on', 1.0), ('off', 0.12)):
            yield f'{name}{i}', engine(rpm, load), 0, 96


# ---------------------------------------------------------------- levels and files
def ear(x):
    y = signal.lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x)
    return signal.lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], y)


def loudness(x, sec=0.1):
    """The loudest tenth of a second in dB, 0 = as loud as numbers go."""
    y = ear(np.concatenate([x, np.zeros(int(sec * SR))])) ** 2
    w = np.convolve(y, np.ones(int(sec * SR)) / (sec * SR), 'valid')
    return float(-0.691 + 10 * np.log10(w.max() + 1e-12))


def mp3(x, kbps):
    a = subprocess.run([FFMPEG, '-v', 'error', '-nostdin', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', f'{kbps}k', '-map_metadata', '-1', '-id3v2_version', '0', '-write_id3v1', '0', '-f', 'mp3', '-'],
                       input=x.astype(np.float32).tobytes(), capture_output=True, check=True)
    return a.stdout


def decoded(b):
    r = subprocess.run([FFMPEG, '-v', 'error', '-nostdin', '-f', 'mp3', '-i', '-', '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], input=b, capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.float32).astype(np.float64)


def start_of(x):
    """Where the sound begins, found by the click in front of it, the same way as the game does it (src/client/audio.ts)."""
    head = np.abs(x[:int(0.12 * SR)])
    return int(np.argmax(head > 0.45)) + int(CLICK * SR)


def packed(x, kbps, sec=None):
    """Puts the click in front and, for a loop, a little more of the same behind it."""
    x = x / np.abs(x).max() * 0.86
    if sec is not None:
        n = len(x)
        x = np.concatenate([x[-int(0.02 * SR):], x, x[:int(0.12 * SR)]]) if n > int(0.12 * SR) else x
        x[:int(0.004 * SR)] *= np.linspace(0, 1, int(0.004 * SR))
        lead = CLICK - 0.02
    else:
        x = np.concatenate([x, np.zeros(int(0.03 * SR))])
        lead = CLICK
    head = np.zeros(int(0.012 * SR) + int(lead * SR))
    head[int(0.012 * SR)] = 0.98
    return mp3(np.concatenate([head, x]), kbps)


def everything(only=()):
    want = lambda n: not only or any(n.split('.')[0].startswith(o) for o in only)
    for make in (shots, far, launcher, blasts, hits, steps, over, doors, hands, car):
        for name, x, kbps in make():
            if want(name):
                yield name, x, kbps, None
    for name, x, sec, kbps in loops():
        if want(name):
            yield name, x, kbps, sec


def build(only=()):
    items = list(everything(only))
    with ThreadPoolExecutor(4) as ex:
        files = list(ex.map(lambda q: packed(q[1], q[2], q[3]), items))
    meta, rows = {}, []
    for (name, x, _, sec), b in zip(items, files):
        y = decoded(b)
        i = start_of(y)
        n = len(x) if sec is not None else len(y) - i
        body = y[i:i + n]
        meta[name] = [round(loudness(body) if sec is None else float(-0.691 + 10 * np.log10((ear(np.tile(body, 2))[n:] ** 2).mean())), 1), round(n / SR, 7 if sec is not None else 3)] + ([1] if sec is not None else [])
        rows.append((name, body, sec, len(b), y[i + n:i + n + 64] if sec is not None else None))
    return meta, files, items, rows


def save(meta, files, items):
    os.makedirs(os.path.dirname(DST), exist_ok=True)
    toc, at = [], 0
    for (name, *_), b in zip(items, files):
        toc.append([name, at, len(b)])
        at += len(b)
    h = json.dumps({'meta': {'rate': SR, 'click': CLICK, 'revs': REVS, 'sounds': meta}, 'files': toc}, separators=(',', ':')).encode()
    with open(DST, 'wb') as f:
        f.write(b'TGB1' + struct.pack('<I', len(h)) + h)
        for b in files:
            f.write(b)
    print(f'{len(files)} sounds, {sum(m[1] for m in meta.values()):.1f} s, {os.path.getsize(DST) / 1e6:.2f} MB -> {os.path.relpath(DST)}')


def table(rows, meta, picture=None):
    for name, x, sec, size, after in rows:
        f, p = signal.welch(x, SR, nperseg=min(8192, len(x)))
        s = np.array([p[(f >= a) & (f < b)].sum() for a, b in ((0, 120), (120, 500), (500, 2000), (2000, 6000), (6000, 24000))])
        seam = f'  seam {np.abs(after[:64] - x[:64]).max() / np.abs(x).max():.3f}' if after is not None else ''
        print(f'{name:16s} {len(x) / SR:5.2f} s {size / 1024:6.1f} KB  loud {meta[name][0]:6.1f} dB  bands {np.round(s / s.sum() * 100).astype(int)}{seam}')
    if not picture:
        return
    from PIL import Image, ImageDraw
    W, H, C = 380, 120, 5
    im = Image.new('RGB', (W * C, (H + 15) * ((len(rows) + C - 1) // C)), (18, 18, 18))
    d = ImageDraw.Draw(im)
    for k, (name, x, *_ ) in enumerate(rows):
        f, _, s = signal.spectrogram(x, SR, nperseg=512, noverlap=512 - 96)
        q = np.clip((10 * np.log10(s + 1e-13) + 115) / 80, 0, 1)
        g = q[np.clip(np.searchsorted(f, np.geomspace(40, 20000, H)), 0, len(f) - 1)][::-1]
        wide = max(8, min(W - 6, int((W - 6) * len(x) / SR / 2.0)))
        g = np.asarray(Image.fromarray((g * 255).astype(np.uint8)).resize((wide, H)))
        X, Y = (k % C) * W, (k // C) * (H + 15)
        im.paste(Image.fromarray(np.stack([g, (g.astype(float) ** 1.5 / 16).clip(0, 255).astype(np.uint8), 90 - g // 3], -1)), (X, Y + 15))
        d.text((X + 3, Y + 1), f'{name}  {len(x) / SR:.2f} s', fill=(230, 230, 230))
    os.makedirs(OUT, exist_ok=True)
    im.save(os.path.join(OUT, picture))


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[:1] == ['fetch']:
        fetch()
    elif a[:1] == ['sheet']:
        m, _, _, r = build(a[1:])
        table(r, m, f'{a[1] if a[1:] else "all"}.png')
    else:
        m, fs, it, r = build(a)
        table(r, m)
        if not a:
            save(m, fs, it)
