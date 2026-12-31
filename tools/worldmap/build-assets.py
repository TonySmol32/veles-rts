#!/usr/bin/env python3
"""Сборка ассетов карты «Земли Велеса» из четырёх исходных картинок 3840×2560 (1 2 / 3 4).

Использование:  python3 tools/worldmap/build-assets.py путь/к/папке/с/1.png,2.png,3.png,4.png [полная_склейка.png] [--width N]
Нужно: pip install pillow numpy opencv-python-headless

Части могут быть любого размера (png / jpg / webp), с теми же пропорциями 3:2 (оригиналы — 3840×2560, 1 2 / 3 4: левый верх, правый верх, левый низ, правый низ):
все размеры (перекрытие 128 px, ширина подгонки цвета и т. д.) пересчитываются автоматически.
--width N — итоговая ширина карты (по умолчанию — как получилась склейка: из оригиналов 7552). Если N больше склейки, карта увеличивается
(Lanczos + мягкая резкость) — так собрана временная версия из превью 900×600 (--width 3540). Когда появятся оригиналы 3840×2560, запустите без --width
и поправьте IMG_W / IMG_H в src/ui/worldmap/data.ts на то, что напечатает скрипт в конце.

Что делает
 1. Склеивает четыре куска в одну карту без видимых швов: края подгоняются по цвету (плавная поправка вдоль шва),
    а сам стык — перекрытие 128 px с «дрожащей» маской, чтобы линия перехода не была прямой.   Итог 7552×4992.
 2. Режет её на 4 HD-плитки (с запасом 8 px под стык) — veles-map-hd-{tl,tr,bl,br}.webp.
    Средняя копия veles-map.webp (3776×2496) показывается сразу, плитки проявляются поверх неё; мини-копия — миникарта и заставка.
 3. Строит маски для живых слоёв: вода, дымка внизу/вверху, водопад.
Размеры и координаты в src/ui/worldmap/data.ts (IMG_W/IMG_H/FALL) должны совпадать с тем, что напечатает скрипт.
"""
import sys, os
import numpy as np
import cv2
from PIL import Image

cv2.setNumThreads(2)
ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
TARGET_W = None
if '--width' in sys.argv:
    TARGET_W = int(sys.argv[sys.argv.index('--width') + 1])
    ARGS = [a for a in ARGS if a != str(TARGET_W)]
SRC = ARGS[0]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'map')
os.makedirs(OUT, exist_ok=True)
OV = 128  # перекрытие кусков (px оригинала 3840×2560)
SC = 1.0  # во сколько раз части меньше оригинала; считается при загрузке (stitch)
DESIGN_W, DESIGN_H = 7552, 4992  # размер склейки из оригиналов: в этих пикселях заданы рамка водопада и т. п.


def smoothstep(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def noise1d(n, wl, seed):
    wl = max(8, wl * SC)
    r = np.random.default_rng(seed)
    k = int(n / wl) + 4
    pts = r.normal(0, 1, k)
    x = np.linspace(0, k - 3, n)
    v = np.interp(x, np.arange(k), pts)
    v = cv2.GaussianBlur(v.reshape(1, -1).astype(np.float32), (0, 0), wl / 6).ravel()
    return (v / (v.std() + 1e-6)).astype(np.float32)


def merge_h(A, B, seed):
    H = A.shape[0]
    OV = OVP
    fall = round(900 * SC)
    ew = max(2, round(24 * SC))
    ea = A[:, -ew:].astype(np.float32).mean(1)
    eb = B[:, :ew].astype(np.float32).mean(1)
    d = cv2.GaussianBlur((eb - ea).reshape(H, 1, 3), (0, 0), sigmaX=0.1, sigmaY=120 * SC).reshape(H, 3)
    w = A.shape[1] + B.shape[1] - OV
    out = np.empty((H, w, 3), np.uint8)
    out[:, :A.shape[1]] = A
    out[:, A.shape[1]:] = B[:, OV:]
    wa = 0.5 * (1 + np.cos(np.pi * np.clip((fall - 1 - np.arange(fall)) / fall, 0, 1)))
    seg = A[:, -fall:].astype(np.float32) + 0.5 * d[:, None, :] * wa[None, :, None]
    out[:, A.shape[1] - fall:A.shape[1]] = np.clip(seg, 0, 255).astype(np.uint8)
    wb = 0.5 * (1 + np.cos(np.pi * np.clip(np.arange(fall) / fall, 0, 1)))
    segb = np.clip(B[:, :fall].astype(np.float32) - 0.5 * d[:, None, :] * wb[None, :, None], 0, 255)
    out[:, A.shape[1]:A.shape[1] + fall - OV] = segb[:, OV:].astype(np.uint8)
    t = np.linspace(0, 1, OV, dtype=np.float32)[None, :]
    sh = noise1d(H, 260, seed)[:, None]
    m = smoothstep((t - 0.5) / 0.9 + 0.5 + sh * 0.12)[:, :, None]
    a = out[:, A.shape[1] - OV:A.shape[1]].astype(np.float32)
    out[:, A.shape[1] - OV:A.shape[1]] = np.clip(a * (1 - m) + segb[:, :OV] * m, 0, 255).astype(np.uint8)
    return out


def merge_v(A, B, seed):
    f = lambda x: np.ascontiguousarray(x.transpose(1, 0, 2))
    return f(merge_h(f(A), f(B), seed))


def load_part(i):
    for ext in ('png', 'jpg', 'jpeg', 'webp'):
        f = os.path.join(SRC, f'{i}.{ext}')
        if os.path.exists(f):
            return cv2.imread(f)
    raise SystemExit(f'нет файла {i}.png (или .jpg / .webp) в {SRC}')


def stitch():
    global SC, OVP
    im = [load_part(i) for i in (1, 2, 3, 4)]
    SC = im[0].shape[1] / 3840
    OVP = max(4, round(OV * SC))
    print(f'части {im[0].shape[1]}×{im[0].shape[0]}, масштаб к оригиналу ×{SC:.3f}, перекрытие {OVP} px')
    r1 = merge_h(im[0], im[1], 1)
    r2 = merge_h(im[2], im[3], 2)
    del im
    return merge_v(r1, r2, 3)


full = stitch()
FH, FW = full.shape[:2]
print('склейка:', FW, 'x', FH)
if TARGET_W and TARGET_W != FW:
    nh = round(FH * TARGET_W / FW)
    up = TARGET_W > FW
    full = cv2.resize(full, (TARGET_W, nh), interpolation=cv2.INTER_LANCZOS4 if up else cv2.INTER_AREA)
    if up:  # после увеличения возвращаем резкость контуров (кисть, хвоя, камни), без ореолов
        f32 = full.astype(np.float32)
        full = np.clip(f32 + 0.55 * (f32 - cv2.GaussianBlur(f32, (0, 0), 1.6)), 0, 255).astype(np.uint8)
        del f32
    FH, FW = full.shape[:2]
    print('масштаб до', FW, 'x', FH)
if len(sys.argv) > 2:
    cv2.imwrite(sys.argv[2], full)

rgb = cv2.cvtColor(full, cv2.COLOR_BGR2RGB)


def save_webp(arr, name, q, method=4):
    Image.fromarray(arr).save(os.path.join(OUT, name), 'WEBP', quality=q, method=method)
    print(' ', name, os.path.getsize(os.path.join(OUT, name)) // 1024, 'KB')


# --- картинки ---
hw, hh, pad = FW // 2, FH // 2, max(2, round(8 * FW / DESIGN_W))  # запас на стыке плиток (в css: 50.106% / 50.16%)
for name, (x, y) in {'tl': (0, 0), 'tr': (hw, 0), 'bl': (0, hh), 'br': (hw, hh)}.items():
    save_webp(rgb[y:y + hh + (pad if y == 0 else 0), x:x + hw + (pad if x == 0 else 0)], f'veles-map-hd-{name}.webp', 88)
save_webp(cv2.resize(rgb, (FW // 2, FH // 2), interpolation=cv2.INTER_AREA), 'veles-map.webp', 82)
save_webp(cv2.resize(rgb, (700, round(700 * FH / FW)), interpolation=cv2.INTER_AREA), 'veles-map-mini.webp', 80, 6)

# --- маски (системы координат — мир 1400 × H) ---
WORLD_W = 1400
WORLD_H = round(WORLD_W * FH / FW)


def poly_mask(w, h, polys):
    m = np.zeros((h, w), np.uint8)
    for p in polys:
        pts = np.array([[x / WORLD_W * w, y / WORLD_H * h] for x, y in p], np.int32)
        cv2.fillPoly(m, [pts], 255)
    return m


def save_la(alpha, name, gray=255):
    a = np.clip(alpha, 0, 255).astype(np.uint8)
    la = np.stack([np.full_like(a, gray), a], -1)
    Image.fromarray(la, 'LA').save(os.path.join(OUT, name), optimize=True)


def small(w):
    return cv2.resize(rgb, (w, round(w * FH / FW)), interpolation=cv2.INTER_AREA)


# вода: синий цвет достаточной насыщенности (океан, река, озёра); небо и снег — не вода
s = small(840)
h, w = s.shape[:2]
hsv = cv2.cvtColor(s, cv2.COLOR_RGB2HSV).astype(np.float32)
hue, sat, val = hsv[..., 0], hsv[..., 1] / 255, hsv[..., 2] / 255
blue = ((hue > 92) & (hue < 128)).astype(np.float32)
water = blue * np.clip((sat - 0.52) / 0.12, 0, 1) * np.clip((val - 0.2) / 0.1, 0, 1)
sky = poly_mask(w, h, [[(640, 0), (1400, 0), (1400, 215), (1250, 200), (1100, 150), (900, 60), (640, 25)]]).astype(np.float32) / 255
rocks = poly_mask(w, h, [[(960, 650), (1100, 640), (1250, 565), (1400, 545), (1400, 925), (860, 925), (900, 880)]]).astype(np.float32) / 255
water = water * (1 - cv2.GaussianBlur(np.maximum(sky, rocks), (0, 0), 3))
# нарисованная рамка/компас — не вода
water = cv2.morphologyEx(water, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
water = cv2.GaussianBlur(water, (0, 0), 1.2)
save_la(water * 255, 'water-mask.png', 60)
print('  water-mask.png', w, 'x', h, ' доля воды', round(float(water.mean()), 3))


# дымка: серо-белое (малая насыщенность, светлое) внутри нарисованных областей
def fog(name, polys):
    s = small(560)
    h, w = s.shape[:2]
    hsv = cv2.cvtColor(s, cv2.COLOR_RGB2HSV).astype(np.float32)
    sat, val = hsv[..., 1] / 255, hsv[..., 2] / 255
    like = np.clip(1 - (sat - 0.12) / 0.2, 0, 1) * np.clip((val - 0.55) / 0.2, 0, 1)
    like = cv2.GaussianBlur(like, (0, 0), 1.6)
    reg = cv2.GaussianBlur(poly_mask(w, h, polys).astype(np.float32) / 255, (0, 0), 7)
    m = np.clip((like * reg - 0.06) / 0.82, 0, 1)
    m = cv2.GaussianBlur(m, (0, 0), 1.5)
    save_la(m * 255, name)
    print(' ', name, w, 'x', h, round(float(m.mean()), 3))


fog('fog-bottom.png', [[(880, 600), (960, 612), (1100, 600), (1250, 540), (1400, 470), (1400, 925), (850, 925), (900, 880),
                        (1000, 830), (1080, 760), (1010, 660)]])
fog('fog-top.png', [[(1190, 210), (1250, 120), (1320, 40), (1400, 30), (1400, 270), (1330, 260)],
                    [(640, 0), (900, 0), (900, 35), (760, 45), (640, 30)]])

# водопад (рамка в пикселях картинки; FALL в data.ts считается из тех же чисел)
WX, WY, WW, WH = 7350, 2290, 202, 250
_k = FW / DESIGN_W
wx, wy, ww, wh = round(WX * _k), round(WY * _k), round(WW * _k), round(WH * _k)
wf = rgb[wy:wy + wh, wx:wx + ww].astype(np.float32) / 255
r, g, b = wf[..., 0], wf[..., 1], wf[..., 2]
inten = (r + g + b) / 3
like = np.clip((b - r + 0.03) / 0.10, 0, 1) * np.clip((inten - 0.33) / 0.20, 0, 1)
reg = np.zeros((wh, ww), np.uint8)
cv2.fillPoly(reg, [np.array([[30 * _k, 15 * _k], [ww, 5 * _k], [ww, 225 * _k], [60 * _k, 225 * _k], [20 * _k, 150 * _k], [14 * _k, 80 * _k]], np.int32)], 255)
reg = cv2.GaussianBlur(reg.astype(np.float32) / 255, (0, 0), 2 * _k)
m = cv2.GaussianBlur(like * reg, (0, 0), max(0.5, _k))
m = np.clip((m - 0.08) / 0.62, 0, 1)
save_la(m * 255, 'waterfall-mask.png')
print(f'\nВ src/ui/worldmap/data.ts:  IMG_W = {FW}, IMG_H = {FH}   (WORLD_H = {WORLD_H}, рамка водопада в пикселях {DESIGN_W}×{DESIGN_H}: x={WX} y={WY} w={WW} h={WH})')
