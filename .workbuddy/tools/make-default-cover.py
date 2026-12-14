#!/usr/bin/env python3
"""生成默认封面 assets/default-cover.jpg（匹配不到封面时贴在唱盘中心）。

设计：一枚"老唱片厂牌"——
  · 外圈是深青蓝黑胶盘，带同心细纹 + 烫金双圈边线；
  · 中心是米黄做旧纸标（唱盘上的那层 scrim 会把盘心压暗，纸标底色够亮，
    压暗之后依然是一块透亮的旧纸签，而不是糊成一团黑）；
  · 两行字：「怀旧精典」朱红宋体大字 + 「致敬千千静听」深褐宋体小字，
    中间一枚菱形分隔，顶部一枚小唱片徽记；文案全落在圆形安全区内。

用法：python3 .workbuddy/tools/make-default-cover.py
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'assets', 'default-cover.jpg')
SONGTI = '/System/Library/Fonts/Supplemental/Songti.ttc'   # 0 Black / 1 Bold
FINAL = 600      # 输出边长
S = 1200         # 工作分辨率（2x 超采样后缩小，边缘更干净）

LINE1 = '怀旧精典'
LINE2 = '致敬千千静听'


def lerp(a, b, t):
    return a + (b - a) * t


def disc_bg(size):
    """深青蓝黑胶底（外圈）+ 中心米黄纸标。"""
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    cx = cy = size / 2.0
    r = np.sqrt((x - cx) ** 2 + (y - cy) ** 2)
    rn = np.clip(r / (size / 2.0), 0, 1.2)

    # 黑胶底色：比纯黑亮一档，压暗后仍看得出是蓝而不是黑
    inner = np.array([38, 74, 100], dtype=np.float32)     # #264a64
    mid = np.array([20, 43, 62], dtype=np.float32)        # #142b3e
    outer = np.array([10, 22, 34], dtype=np.float32)      # #0a1622
    t1 = np.clip(rn / 0.55, 0, 1)[..., None]
    t2 = np.clip((rn - 0.55) / 0.45, 0, 1)[..., None]
    col = inner * (1 - t1) + mid * t1
    col = col * (1 - t2) + outer * t2
    # 斜向缎面柔光
    d = (x / size * 0.9 + y / size * 0.7)
    sheen = np.exp(-((d - 0.52) / 0.16) ** 2) * 0.10
    col = col + (255 * sheen)[..., None] * np.array([1.0, 0.88, 0.66], dtype=np.float32)

    # ---- 纸标（中心圆 r=452）----
    LR = 452.0
    paper_in = np.array([253, 245, 226], dtype=np.float32)    # 中心暖白
    paper_mid = np.array([244, 228, 196], dtype=np.float32)   # 米黄
    paper_edge = np.array([232, 210, 170], dtype=np.float32)  # 边沿做旧
    rr = np.clip(r / LR, 0, 1.4)
    p = np.clip(rr, 0, 1)[..., None]
    # 纸标中心略微上移打光
    glow = np.clip(1 - (np.sqrt((x - cx) ** 2 + (y - cy + 40) ** 2) / LR), 0, 1) ** 1.4
    paper = paper_edge * (1 - p) + paper_mid * p
    paper = paper + (paper_in - paper) * (glow * 0.9)[..., None]
    # 纸标边缘压暗
    pe = np.clip((rr - 0.86) / 0.14, 0, 1)[..., None]
    paper = paper * (1 - 0.16 * pe)

    mask = np.clip((LR - r) / 1.5 + 0.5, 0, 1)[..., None]
    col = col * (1 - mask) + paper * mask

    # 暗角（只作用在黑胶外圈，纸标已单独做了边沿压暗）
    vig = np.clip((rn - 0.78) / 0.30, 0, 1) ** 1.5
    col *= (1 - 0.30 * (vig * (1 - mask[..., 0])))[..., None]
    return np.clip(col, 0, 255).astype(np.uint8)


def add_grain(img, amount=4.5):
    rng = np.random.default_rng(20261214)
    arr = np.asarray(img).astype(np.float32)
    noise = rng.normal(0, amount, arr.shape[:2])[..., None]
    arr = np.clip(arr + noise, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, 'RGB')


def vgrad(size, stops):
    """竖直多段渐变：stops = [(位置0..1, (r,g,b)), ...]"""
    ys = np.linspace(0, 1, size, dtype=np.float32)
    col = np.zeros((size, 3), dtype=np.float32)
    for i in range(len(stops) - 1):
        p0, c0 = stops[i]
        p1, c1 = stops[i + 1]
        sel = (ys >= p0) & (ys <= p1)
        t = np.clip((ys[sel] - p0) / max(1e-6, p1 - p0), 0, 1)[:, None]
        c0a = np.array(c0, dtype=np.float32)
        c1a = np.array(c1, dtype=np.float32)
        col[sel] = c0a * (1 - t) + c1a * t
    img = np.repeat(col[:, None, :], size, axis=1).astype(np.uint8)
    return Image.fromarray(img, 'RGB')


def draw_tracked(draw, xy, text, font, tracking, fill=255):
    x, y = xy
    for i, ch in enumerate(text):
        draw.text((x, y), ch, font=font, fill=fill, anchor='ls')
        x += font.getlength(ch) + (tracking if i < len(text) - 1 else 0)


def tracked_width(text, font, tracking):
    return sum(font.getlength(ch) for ch in text) + tracking * (len(text) - 1)


def paste_text(base, mask, fill_img, shadow=None):
    """用蒙版把文字/图形贴上去；shadow = (dx, dy, blur, rgba) 可选投影。"""
    if shadow:
        dx, dy, blur, rgba = shadow
        sh = Image.new('L', mask.size, 0)
        sh.paste(mask.filter(ImageFilter.GaussianBlur(blur)), (dx, dy))
        lay = Image.new('RGBA', mask.size, rgba[:3] + (0,))
        lay.putalpha(sh.point(lambda v: int(v * rgba[3] / 255)))
        base = Image.alpha_composite(base.convert('RGBA'), lay).convert('RGB')
    base.paste(fill_img, (0, 0), mask)
    return base


def main():
    size = S
    cx = cy = size / 2.0
    img = add_grain(Image.fromarray(disc_bg(size), 'RGB'), 4.0)
    d = ImageDraw.Draw(img)

    # ---- 黑胶同心细纹（只画在纸标之外）----
    groove = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(groove)
    r = 476
    while r < 592:
        t = (r - 476) / (592 - 476)
        a = int(30 * (1 - t) + 10)
        gd.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(214, 236, 255, a), width=2)
        gd.ellipse([cx - r - 6, cy - r - 6, cx + r + 6, cy + r + 6], outline=(0, 0, 0, 26), width=2)
        r += 11
    img = Image.alpha_composite(img.convert('RGBA'), groove).convert('RGB')

    # ---- 黑胶外圈烫金边线（上亮下暗）----
    ring = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ring)
    for i in range(360):
        k = (math.sin(math.radians(i - 90)) + 1) / 2
        c = (int(lerp(186, 255, k)), int(lerp(140, 226, k)), int(lerp(70, 146, k)))
        rd.arc([cx - 566, cy - 566, cx + 566, cy + 566], i - 0.6, i + 0.6, fill=c + (245,), width=8)
        rd.arc([cx - 548, cy - 548, cx + 548, cy + 548], i - 0.6, i + 0.6, fill=c + (150,), width=2)
    for i in range(36):
        ang = math.radians(i * 10)
        px, py = cx + math.cos(ang) * 536, cy + math.sin(ang) * 536
        rr = 3.2
        rd.ellipse([px - rr, py - rr, px + rr, py + rr], fill=(244, 214, 150, 190))
    img = Image.alpha_composite(img.convert('RGBA'), ring).convert('RGB')

    # ---- 纸标边圈：朱红粗圈 + 内细金线 + 一圈小点 ----
    LR = 452.0
    lab = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    ld = ImageDraw.Draw(lab)
    cr = (122, 32, 24)
    ld.ellipse([cx - LR, cy - LR, cx + LR, cy + LR], outline=cr + (255,), width=12)
    ld.ellipse([cx - LR + 22, cy - LR + 22, cx + LR - 22, cy + LR - 22], outline=(150, 88, 36, 210), width=3)
    ld.ellipse([cx - LR + 32, cy - LR + 32, cx + LR - 32, cy + LR - 32], outline=cr + (110,), width=2)
    for i in range(72):
        ang = math.radians(i * 5)
        px, py = cx + math.cos(ang) * (LR - 27), cy + math.sin(ang) * (LR - 27)
        ld.ellipse([px - 2.4, py - 2.4, px + 2.4, py + 2.4], fill=(150, 84, 34, 185))
    img = Image.alpha_composite(img.convert('RGBA'), lab).convert('RGB')

    # ---- 顶部小唱片徽记（朱红）----
    emb = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    ed = ImageDraw.Draw(emb)
    ey = 286
    er = 38
    ink = (126, 32, 24)
    ed.ellipse([cx - er, ey - er, cx + er, ey + er], outline=ink + (245,), width=6)
    ed.ellipse([cx - er + 13, ey - er + 13, cx + er - 13, ey + er - 13], outline=ink + (190,), width=2)
    ed.ellipse([cx - er + 25, ey - er + 25, cx + er - 25, ey + er - 25], outline=ink + (130,), width=2)
    ed.ellipse([cx - 7.5, ey - 7.5, cx + 7.5, ey + 7.5], fill=(126, 32, 24, 245))
    ed.ellipse([cx - 2.6, ey - 2.6, cx + 2.6, ey + 2.6], fill=(246, 232, 204, 255))
    for sgn in (-1, 1):
        x0 = cx + sgn * (er + 24)
        x1 = cx + sgn * 190
        for k in range(110):
            t = k / 109
            px = x0 + (x1 - x0) * t
            ed.line([px, ey, px + sgn * 2.2, ey], fill=ink + (int(210 * (1 - t) ** 1.2),), width=3)
    img = Image.alpha_composite(img.convert('RGBA'), emb).convert('RGB')

    # ---- 主标题「怀旧精典」：朱红烫印字 ----
    f1 = ImageFont.truetype(SONGTI, 184, index=0)      # Songti SC Black
    tr1 = 14
    w1 = tracked_width(LINE1, f1, tr1)
    x1 = (size - w1) / 2
    y1 = 566
    m1 = Image.new('L', (size, size), 0)
    draw_tracked(ImageDraw.Draw(m1), (x1, y1), LINE1, f1, tr1, 255)

    # 压印感：先往下压一层浅色高光（像凹进纸里），再贴朱红字身 + 极轻暗影
    hi = Image.new('L', (size, size), 0)
    hi.paste(m1, (0, 4))
    hi_img = Image.new('RGB', (size, size), (255, 250, 236))
    img.paste(hi_img, (0, 0), hi.point(lambda v: int(v * 0.85)))

    red = vgrad(size, [(0.0, (166, 36, 28)), (0.45, (138, 24, 20)), (0.80, (108, 16, 16)), (1.0, (88, 12, 14))])
    img = paste_text(img, m1, red, shadow=(0, 3, 2, (72, 24, 12, 110)))

    # 字面左上受光：取原蒙版减右下偏移蒙版得到上沿亮边
    low = Image.new('L', (size, size), 0)
    low.paste(m1, (0, 3))
    rim = np.clip(np.asarray(m1).astype(np.int16) - np.asarray(low).astype(np.int16), 0, 255).astype(np.uint8)
    rim_img = Image.new('RGBA', (size, size), (255, 214, 178, 0))
    rim_img.putalpha(Image.fromarray(rim, 'L').point(lambda v: int(v * 0.42)))
    img = Image.alpha_composite(img.convert('RGBA'), rim_img).convert('RGB')

    # ---- 分隔装饰：两段渐隐朱红线 + 中心菱形 ----
    orn = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    od = ImageDraw.Draw(orn)
    oy = 646
    for sgn in (-1, 1):
        for k in range(120):
            t = k / 119
            px = cx + sgn * (54 + t * 168)
            a = int(205 * (1 - t) ** 1.4)
            od.line([px, oy, px + sgn * 2.4, oy], fill=(128, 50, 28, a), width=3)
    dm = 12
    od.polygon([(cx, oy - dm), (cx + dm, oy), (cx, oy + dm), (cx - dm, oy)], fill=(128, 32, 24, 250))
    od.polygon([(cx, oy - 4.5), (cx + 4.5, oy), (cx, oy + 4.5), (cx - 4.5, oy)], fill=(248, 235, 208, 255))
    for sgn in (-1, 1):
        rr = 5
        px = cx + sgn * 34
        od.ellipse([px - rr, oy - rr, px + rr, oy + rr], fill=(142, 76, 34, 225))
    img = Image.alpha_composite(img.convert('RGBA'), orn).convert('RGB')

    # ---- 副标题「致敬千千静听」：深褐宋体，字距拉开 ----
    f2 = ImageFont.truetype(SONGTI, 92, index=1)      # Songti SC Bold
    tr2 = 24
    w2 = tracked_width(LINE2, f2, tr2)
    x2 = (size - w2) / 2
    y2 = 788
    m2 = Image.new('L', (size, size), 0)
    draw_tracked(ImageDraw.Draw(m2), (x2, y2), LINE2, f2, tr2, 255)
    brown = vgrad(size, [(0.0, (74, 44, 22)), (0.45, (54, 30, 14)), (0.70, (38, 20, 10)), (1.0, (30, 16, 8))])
    img = paste_text(img, m2, brown, shadow=(0, 2, 2, (255, 250, 236, 130)))

    # ---- 底部收口短线 ----
    end = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    ed2 = ImageDraw.Draw(end)
    for k in range(90):
        t = k / 89
        px0 = cx - 112 + k * (224 / 89)
        ed2.line([px0, 846, px0 + 2.4, 846], fill=(146, 88, 42, int(150 * (1 - abs(t - 0.5) * 1.8) ** 1.2)))
    img = Image.alpha_composite(img.convert('RGBA'), end).convert('RGB')

    # ---- 统一细颗粒 + 轻锐化 ----
    img = add_grain(img, 2.0)
    img = img.filter(ImageFilter.UnsharpMask(radius=1.2, percent=40, threshold=2))

    out = img.resize((FINAL, FINAL), Image.LANCZOS)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    # JPEG q92：600px 下约 120KB，比 PNG 轻一个量级，渐变不显色带
    out.save(OUT, 'JPEG', quality=92, subsampling=0, optimize=True, progressive=True)
    print('wrote', OUT, os.path.getsize(OUT), 'bytes', out.size)


if __name__ == '__main__':
    main()
