#!/usr/bin/env python3
"""
Нарезка ОДИНОЧНЫХ ударов молотка из записей стройки (tools/sfx/src/stroika_a.mp3, stroika_b.mp3).

Зачем: раньше на стройплощадке крутилась общая «петля» в усреднённой точке — настоящего 3D не получалось.
Теперь каждый рабочий бьёт в собственном ритме, а каждый удар рождается в точке, где стоит этот рабочий
(см. src/game/sfx/index.ts → constructionSounds). Для этого нужны отдельные удары.

Алгоритм: огибающая → резкие нарастания (onset) → оставляем только «чистые» удары, перед которыми почти тихо
(хвост предыдущего удара не должен попасть в нарезку) → вырезаем [-6 мс … +0.30 с], плавный вход 1.5 мс,
плавное затухание ≤ 70 мс (нарезка не доходит до начала следующего удара), пик −2 дБFS → public/audio/sfx/hit1.mp3 … hitN.mp3 (моно, 32 кГц).

Запуск: python3 tools/sfx/slice_hits.py   (нужны numpy и ffmpeg; FFMPEG=/путь/к/ffmpeg, если ffmpeg не в PATH)
"""
import os, subprocess, shutil, sys, numpy as np

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
SRC = os.path.join(ROOT, 'tools', 'sfx', 'src')
OUT = os.path.join(ROOT, 'public', 'audio', 'sfx')
FF = os.environ.get('FFMPEG') or shutil.which('ffmpeg')
if not FF:
    try:
        import imageio_ffmpeg; FF = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        sys.exit('ffmpeg не найден (задайте FFMPEG=...)')
SR = 32000
MAXN = 10

def load(p):
    r = subprocess.run([FF, '-v', 'quiet', '-i', p, '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True)
    return np.frombuffer(r.stdout, dtype=np.float32).copy()

def db(v): return 20 * np.log10(max(float(v), 1e-9))

def onsets(x):
    hop = int(SR * 0.002)
    n = len(x) // hop
    env = np.abs(x[:n * hop]).reshape(n, hop).max(1)
    out, i, gmax = [], 3, env.max()
    while i < n - 2:
        # резкий рост: пик в ближайших 6 мс втрое выше, чем средний уровень за 12 мс до него
        before = env[max(0, i - 6):i].mean() + 1e-5
        peak = env[i:i + 3].max()
        if peak > 0.22 * gmax and peak > before * 3.2:
            # точка начала — первый отсчёт, где сигнал превышает 25% от пика этого удара
            seg = np.abs(x[i * hop - hop: i * hop + 6 * hop]); thr = 0.25 * seg.max()
            k = int(np.argmax(seg > thr)); out.append(max(0, i * hop - hop + k))
            i += int(0.09 / 0.002)  # не ищем новый удар раньше, чем через 90 мс
        else:
            i += 1
    return out

cands = []
for name in ['stroika_a', 'stroika_b']:   # stroika_sel — вырезка из stroika_a, дубли не нужны
    p = os.path.join(SRC, name + '.mp3')
    if not os.path.exists(p): continue
    x = load(p)
    ons = onsets(x)
    for idx, o in enumerate(ons):
        if o < int(0.12 * SR): continue   # начало файла — плавный вход записи, удар «смазан»
        nxt = ons[idx + 1] if idx + 1 < len(ons) else len(x)
        a = max(0, o - int(0.006 * SR))
        b = min(len(x), o + int(0.30 * SR), nxt - int(0.014 * SR))   # не захватываем начало следующего удара
        seg = x[a:b].copy()
        if len(seg) < int(0.17 * SR): continue
        pre = x[max(0, o - int(0.040 * SR)):max(1, o - int(0.004 * SR))]
        hit = np.sqrt((seg[:int(0.08 * SR)] ** 2).mean()) + 1e-9
        iso = db(hit) - db(np.sqrt((pre ** 2).mean()) if len(pre) else 1e-6)   # во сколько дБ удар тише «фона» до него
        cands.append((iso, name, o, seg))

cands.sort(key=lambda c: -c[0])
good = [c for c in cands if c[0] >= 14][:MAXN]
if len(good) < 6: good = cands[:MAXN]
good.sort(key=lambda c: (c[1], c[2]))
print(f'найдено ударов: {len(cands)}, взято: {len(good)}')

os.makedirs(OUT, exist_ok=True)
for old in os.listdir(OUT):
    if old.startswith('hit') and old.endswith('.mp3'): os.remove(os.path.join(OUT, old))
for i, (iso, name, o, seg) in enumerate(good, 1):
    n = len(seg)
    fi = int(0.0015 * SR); fo = min(int(0.070 * SR), n // 3)
    seg[:fi] *= np.linspace(0, 1, fi)
    seg[-fo:] *= 0.5 * (1 + np.cos(np.linspace(0, np.pi, fo)))
    seg *= 10 ** (-2 / 20) / max(np.abs(seg).max(), 1e-6)
    tmp = os.path.join(OUT, f'_hit{i}.wav')
    import wave
    with wave.open(tmp, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(seg, -1, 1) * 32767).astype('<i2').tobytes())
    dst = os.path.join(OUT, f'hit{i}.mp3')
    subprocess.run([FF, '-v', 'quiet', '-y', '-i', tmp, '-codec:a', 'libmp3lame', '-q:a', '3', '-ac', '1', dst], check=True)
    os.remove(tmp)
    print(f'hit{i}.mp3  из {name:12s} t={o / SR:5.2f}с  чистота {iso:5.1f} дБ  {os.path.getsize(dst)} байт')
