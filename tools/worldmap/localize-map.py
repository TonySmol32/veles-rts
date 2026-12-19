#!/usr/bin/env python3
"""
Локализация надписей, нарисованных на карте земель Велеса.

На исходной картинке (public/map/veles-map-hd.webp, русская) нарисованы: логотип «Велес / Земли Велеса»,
подпись «Северный океан» и девиз «Туда, где начинаются новые истории». Скрипт:
  1. стирает эти надписи (заливка фоном океана + зерно), красные полосы и ромб логотипа остаются;
  2. рисует вместо них надписи на нужном языке тем же приёмом: «каменный» логотип с трещинами и курсивные подписи;
  3. сохраняет карту для каждого языка: veles-map-hd-<lang>.webp, veles-map-<lang>.webp, veles-map-mini-<lang>.webp;
  4. собирает прозрачные логотипы для заставки: public/logo/logo-<lang>.webp (ru / en / orv).

Исходная русская карта НЕ меняется — скрипт можно запускать сколько угодно раз.
Нужно:  pip install pillow numpy opencv-python-headless fonttools brotli   и   npm install (шрифты берутся из @fontsource).
Запуск (из корня проекта):  python3 tools/worldmap/localize-map.py
"""
import os, sys
import numpy as np
import cv2
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from fontTools.ttLib import TTFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FS = os.path.join(ROOT, 'node_modules', '@fontsource')
TMP = os.path.join(ROOT, '.tmp', 'ttf')
OUT = os.path.join(ROOT, 'public', 'map')
LOGO_OUT = os.path.join(ROOT, 'public', 'logo')
os.makedirs(TMP, exist_ok=True); os.makedirs(LOGO_OUT, exist_ok=True)

# ---------- шрифты: woff2 → ttf (Pillow не читает woff2) ----------
def ttf(name):
    fam, sub, w, style = name.split('/')
    src = os.path.join(FS, fam, 'files', f'{fam}-{sub}-{w}-{style}.woff2')
    dst = os.path.join(TMP, f'{fam}-{sub}-{w}-{style}.ttf')
    if not os.path.exists(dst):
        f = TTFont(src); f.flavor = None; f.save(dst)
    return dst

class Face:
    """набор подмножеств одного шрифта: для каждого символа берём то, где он есть"""
    def __init__(self, names, size):
        self.fonts = []
        for n in names:
            p = ttf(n)
            self.fonts.append((ImageFont.truetype(p, size), set(TTFont(p).getBestCmap().keys())))
    def pick(self, ch):
        for f, cm in self.fonts:
            if ord(ch) in cm: return f
        return self.fonts[0][0]
    def adv(self, ch): return self.pick(ch).getlength(ch)

PODKOVA = ['podkova/latin/800/normal', 'podkova/cyrillic/800/normal', 'podkova/cyrillic-ext/800/normal']
PHIL = ['philosopher/latin/400/normal', 'philosopher/cyrillic/400/normal']
PHIL_I = ['philosopher/latin/400/italic', 'philosopher/cyrillic/400/italic']
MONO = ['monomakh/latin/400/normal', 'monomakh/cyrillic/400/normal', 'monomakh/cyrillic-ext/400/normal']
PON = ['ponomar/latin/400/normal', 'ponomar/cyrillic/400/normal', 'ponomar/cyrillic-ext/400/normal']

def text_mask(text, face, tracking=0.0, pad=40):
    """маска строки (L) с межбуквенным интервалом tracking (в px); возвращает (mask, ширина без полей)"""
    widths = [face.adv(c) + tracking for c in text]
    W = int(sum(widths)) + pad * 2; H = int(face.fonts[0][0].size * 1.9) + pad * 2
    im = Image.new('L', (W, H), 0); d = ImageDraw.Draw(im)
    x = pad
    for c, w in zip(text, widths):
        d.text((x, pad + face.fonts[0][0].size * 0.15), c, font=face.pick(c), fill=255)
        x += w
    return im, sum(widths) - tracking

# ---------- шум и «камень» ----------
def fbm(h, w, seed, octaves=((4, .5), (10, .3), (30, .2), (90, .12))):
    rng = np.random.default_rng(seed); out = np.zeros((h, w), np.float32)
    for cells, amp in octaves:
        g = rng.random((max(2, int(cells * h / w)) + 1, cells + 1)).astype(np.float32)
        out += cv2.resize(g, (w, h), interpolation=cv2.INTER_CUBIC) * amp
    return out / sum(a for _, a in octaves)

def stone_text(text, face, tracking, seed=7):
    m, tw = text_mask(text, face, tracking)
    a = np.array(m).astype(np.float32) / 255
    h, w = a.shape
    yy = np.linspace(0, 1, h)[:, None]
    base = np.stack([np.clip(.88 - .13 * yy, 0, 1) + 0 * a, np.clip(.84 - .14 * yy, 0, 1) + 0 * a, np.clip(.76 - .15 * yy, 0, 1) + 0 * a], -1)
    n = fbm(h, w, seed)
    base *= (0.86 + 0.28 * n)[..., None]
    # трещины: тонкие линии там, где «гребневой» шум близок к нулю
    c1 = np.abs(fbm(h, w, seed + 1, ((6, .6), (18, .4), (50, .15))) - .5)
    c2 = np.abs(fbm(h, w, seed + 2, ((9, .5), (28, .5), (70, .2))) - .5)
    cr = np.clip(1 - np.minimum(c1, c2) / 0.0065, 0, 1)
    cr = cv2.GaussianBlur(cr, (0, 0), .8)
    base *= (1 - .8 * cr)[..., None]
    # объём: тёмная кромка и светлая верхняя грань
    mb = (a > .5).astype(np.uint8)
    dist = cv2.distanceTransform(mb, cv2.DIST_L2, 3)
    edge = np.clip(1 - dist / 5, 0, 1) * mb
    base *= (1 - .42 * edge)[..., None]
    gy = cv2.Sobel(cv2.GaussianBlur(a, (0, 0), 2.2), cv2.CV_32F, 0, 1)
    base *= (1 + np.clip(-gy * 2.2, -.35, .35))[..., None]
    rgb = np.clip(base, 0, 1)
    # выщербленный край
    a2 = np.clip(a - np.clip((fbm(h, w, seed + 5, ((60, .5), (140, .5))) - .55) * 3, 0, .6) * edge, 0, 1)
    layer = np.dstack([rgb, a2])
    im = Image.fromarray((layer * 255).astype(np.uint8), 'RGBA')
    # тень под буквами
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0))
    sa = Image.fromarray((a * 190).astype(np.uint8), 'L').filter(ImageFilter.GaussianBlur(5))
    sh.putalpha(sa); sh = sh.transform(sh.size, Image.AFFINE, (1, 0, 0, 0, 1, -9))
    out = Image.alpha_composite(sh, im)
    return out, tw

def plain_text(text, face, tracking, color, alpha=1.0, shadow=True):
    m, tw = text_mask(text, face, tracking)
    a = np.array(m).astype(np.float32) / 255 * alpha
    h, w = a.shape
    layer = np.zeros((h, w, 4), np.float32); layer[..., :3] = np.array(color, np.float32) / 255; layer[..., 3] = a
    im = Image.fromarray((layer * 255).astype(np.uint8), 'RGBA')
    if shadow:
        sa = Image.fromarray((a * 150).astype(np.uint8), 'L').filter(ImageFilter.GaussianBlur(2.2))
        sh = Image.new('RGBA', im.size, (4, 10, 20, 0)); sh.putalpha(sa)
        sh = sh.transform(sh.size, Image.AFFINE, (1, 0, -1.5, 0, 1, -2.5))
        im = Image.alpha_composite(sh, im)
    return im, tw

def paste_center(canvas, layer, cx, cy):
    canvas.alpha_composite(layer, (int(cx - layer.width / 2), int(cy - layer.height / 2)))

# ---------- тексты ----------
TXT = {
    'ru': dict(logo='Велес', sub='Земли Велеса', ocean=['СЕВЕРНЫЙ', 'ОКЕАН'], motto=['ТУДА, ГДЕ', 'НАЧИНАЮТСЯ', 'НОВЫЕ ИСТОРИИ']),
    'en': dict(logo='Veles', sub='Lands of Veles', ocean=['NORTHERN', 'OCEAN'], motto=['TO WHERE', 'NEW STORIES', 'BEGIN']),
    'orv': dict(logo='Велесъ', sub='Земли Велесовы', ocean=['СѢВЕРНЫЙ', 'ОКІАНЪ'], motto=['ТУДА, ГДѢ', 'НАЧИНАЮТСЯ', 'НОВЫЯ ПОВѢСТИ']),
}

# логотип: холст в координатах исходной картинки, начало (LX, LY)
LX, LY, LW, LH = 95, 60, 785, 385

def logo_text_layer(lang):
    """надписи логотипа (без полос и ромба) на прозрачном холсте LW×LH"""
    t = TXT[lang]
    canvas = Image.new('RGBA', (LW, LH), (0, 0, 0, 0))
    big_names = MONO if lang == 'orv' else PODKOVA
    # кегль подбираем по габаритам нарисованного «Велес»: высота ~165 px, ширина не больше ~740 px
    def gbox(im):
        return im.getchannel('A').point(lambda v: 255 if v > 110 else 0).getbbox()
    size = 200
    for _ in range(3):
        face = Face(big_names, size)
        big, tw = stone_text(t['logo'], face, size * .02)
        bb = gbox(big); w, h = bb[2] - bb[0], bb[3] - bb[1]
        size = max(40, int(size * min(165 / h, 740 / w)))
    face = Face(big_names, size)
    big, tw = stone_text(t['logo'], face, size * .02)
    bb = gbox(big); big_c = big.crop(bb)
    cx = LW / 2
    ytop = 92 + (165 - big_c.height) // 2
    canvas.alpha_composite(big_c, (int(cx - big_c.width / 2), ytop))
    sub_face = Face(PON if lang == 'orv' else PHIL, 50 if lang != 'orv' else 48)
    sub, _ = plain_text(t['sub'], sub_face, 6.5, (236, 226, 204), .96)
    sb = sub.getbbox(); sub_c = sub.crop(sb)
    canvas.alpha_composite(sub_c, (int(cx - sub_c.width / 2), 297 - sub_c.height // 2))
    return canvas

def logo_bands_layer(orig):
    """красные полосы и ромб логотипа, вырезанные из исходной карты по цвету (для заставки)"""
    crop = np.array(orig.crop((LX, LY, LX + LW, LY + LH))).astype(np.float32)
    r, g, b = crop[..., 0], crop[..., 1], crop[..., 2]
    red = np.clip(((r - (g + b) / 2) - 30) / 60, 0, 1)
    rows = np.zeros(LH, np.float32); rows[0:60] = 1; rows[318:LH] = 1
    alpha = red * rows[:, None]
    # ромб целиком (с белой звездой внутри)
    dia = np.zeros((LH, LW), np.uint8)
    cx, cy, R = 385, 28, 46
    cv2.fillPoly(dia, [np.array([[cx, cy - R], [cx + R, cy], [cx, cy + R], [cx - R, cy]], np.int32)], 255)
    dia = cv2.erode(dia, np.ones((5, 5), np.uint8))
    alpha = np.maximum(alpha, cv2.GaussianBlur(dia, (0, 0), 1.0).astype(np.float32) / 255)
    layer = np.dstack([crop / 255, alpha])
    return Image.fromarray((layer * 255).astype(np.uint8), 'RGBA')

# ---------- подписи по океану ----------
def caption_block(lines, face, tracking, color, align, line_pitch, angle):
    layers = []
    for ln in lines:
        im, tw = plain_text(ln, face, tracking, color, .80)
        layers.append(im.crop(im.getbbox()))
    W = max(l.width for l in layers) + 20; H = line_pitch * len(layers) + 40
    blk = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    for i, l in enumerate(layers):
        x = (W - l.width) // 2 if align == 'center' else 10
        blk.alpha_composite(l, (x, 20 + i * line_pitch))
    if angle: blk = blk.rotate(angle, resample=Image.BICUBIC, expand=True)
    return blk

# ---------- стирание старых надписей ----------
def erase(img, box, mode, thr, dil):
    x0, y0, x1, y1 = box
    reg = img[y0:y1, x0:x1].astype(np.float32)
    luma = reg @ np.array([.299, .587, .114], np.float32)
    if mode == 'abs':
        m = luma > thr
    else:  # локальный контраст — для светлых подписей на неровном океане
        m = (luma - cv2.GaussianBlur(luma, (0, 0), 14)) > thr
    m = m.astype(np.uint8) * 255
    m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (dil, dil)))
    keep = (m == 0).astype(np.float32)[..., None]
    sig = 22
    bg = cv2.GaussianBlur(reg * keep, (0, 0), sig) / np.maximum(cv2.GaussianBlur(keep, (0, 0), sig)[..., None], 1e-3)
    # где совсем нет «своего» окружения (середина крупной буквы) — повторяем с большим радиусом
    w = cv2.GaussianBlur(keep[..., 0], (0, 0), sig)
    bg2 = cv2.GaussianBlur(reg * keep, (0, 0), sig * 3) / np.maximum(cv2.GaussianBlur(keep, (0, 0), sig * 3)[..., None], 1e-3)
    t = np.clip(w / .35, 0, 1)[..., None]
    bg = bg * t + bg2 * (1 - t)
    rng = np.random.default_rng(3)
    grain = cv2.GaussianBlur(rng.normal(0, 1, bg.shape[:2]).astype(np.float32), (0, 0), 1.1)[..., None] * 3.2
    fill = bg + grain
    soft = cv2.GaussianBlur(m.astype(np.float32) / 255, (0, 0), 3)[..., None]
    out = reg * (1 - soft) + fill * soft
    img[y0:y1, x0:x1] = np.clip(out, 0, 255).astype(np.uint8)

def main():
    orig = Image.open(os.path.join(OUT, 'veles-map-hd.webp')).convert('RGB')
    base = np.array(orig)
    erase(base, (100, 140, 880, 330), 'abs', 78, 17)   # «Велес»
    erase(base, (270, 322, 720, 392), 'abs', 78, 11)   # «Земли Велеса»
    erase(base, (150, 780, 540, 980), 'rel', 16, 11)   # «Северный океан»
    erase(base, (110, 1465, 690, 1675), 'rel', 14, 11) # девиз
    clean = Image.fromarray(base)
    clean.save(os.path.join(ROOT, '.tmp', 'map-clean.png'))

    for lang in ('en', 'orv'):
        t = TXT[lang]
        img = clean.convert('RGBA')
        img.alpha_composite(logo_text_layer(lang), (LX, LY))
        phil_i = Face(PON if lang == 'orv' else PHIL_I, 56 if lang != 'orv' else 54)
        blk = caption_block(t['ocean'], phil_i, 11, (178, 192, 202), 'center', 72, 8)
        img.alpha_composite(blk, (int(342 - blk.width / 2), int(872 - blk.height / 2)))
        face2 = Face(PON if lang == 'orv' else PHIL_I, 42 if lang != 'orv' else 40)
        blk2 = caption_block(t['motto'], face2, 9.5, (178, 192, 202), 'left', 60, 0)
        img.alpha_composite(blk2, (130, 1478))
        rgb = img.convert('RGB')
        suf = '-' + lang
        rgb.save(os.path.join(OUT, f'veles-map-hd{suf}.webp'), quality=91, method=6)
        rgb.resize((700, 391), Image.LANCZOS).save(os.path.join(OUT, f'veles-map-mini{suf}.webp'), quality=80, method=6)
        rgb.resize((1679, 937), Image.LANCZOS).save(os.path.join(OUT, f'veles-map{suf}.webp'), quality=80, method=6)
        print('карта', lang)

    # логотипы для заставки (прозрачные)
    for lang in ('ru', 'en', 'orv'):
        lg = logo_bands_layer(orig); lg.alpha_composite(logo_text_layer(lang))
        lg.save(os.path.join(LOGO_OUT, f'logo-{lang}.webp'), quality=92, method=6)
        print('логотип', lang)

if __name__ == '__main__':
    main()
