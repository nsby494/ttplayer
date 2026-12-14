#!/usr/bin/env python3
"""应用图标：拿默认封面 assets/default-cover.jpg 做一枚圆形立体徽章。

设计：
  · 圆形，直径约画布 83%（贴 macOS 图标安全区），透明底 + 柔和投影；
  · 外圈一圈金属包边：左上受光呈亮金、右下压暗，中间有脊线高光，像老唱机的铜圈；
  · 封面嵌在包边里：贴近内沿压一圈内凹阴影 + 一道暗缝，左上大片柔光 + 斜向玻璃反光；
  · 整体只做"轻微立体"，小尺寸下仍能看清「怀旧精典」纸标。

输出：
  build/icon.icns、build/icon_{16,32,64,128,256,512,1024}.png、build/tt.iconset/*
  assets/logo.png（主窗标题栏 / 关于窗用）
用法：python3 .workbuddy/tools/make-icon.py
"""
import os
import subprocess

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
COVER = os.path.join(ROOT, 'assets', 'default-cover.jpg')
BUILD = os.path.join(ROOT, 'build')
ASSETS = os.path.join(ROOT, 'assets')
SIZE = 1024
SS = 2          # 2x 超采样后缩小
N = SIZE * SS


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def ramp(v, stops):
    """多段色带插值：stops = [(位置, (r,g,b)), ...]"""
    v = np.clip(v, 0, 1)
    out = np.empty(v.shape + (3,), np.float32)
    xs = [s[0] for s in stops]
    for ch in range(3):
        ys = [s[1][ch] for s in stops]
        out[..., ch] = np.interp(v, xs, ys)
    return out


def build_icon():
    c = N / 2.0
    R = 412.0 * SS            # 成品半径 412px（直径 824/1024 ≈ 80.5%，给投影留边不裁切）
    RIM = 26.0 * SS           # 金属包边宽度
    RC = R - RIM              # 封面可见半径

    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    dx = xx - c
    dy = yy - c
    r = np.sqrt(dx * dx + dy * dy)
    nx = dx / np.maximum(r, 1e-6)
    ny = dy / np.maximum(r, 1e-6)
    # 光源在左上方：L=1 左上（受光），L=0 右下（背光）
    L = np.clip(0.5 - 0.5 * (nx * 0.56 + ny * 0.83), 0, 1)

    # ---------- 封面主体 ----------
    d = int(round(2 * RC))
    cov = Image.open(COVER).convert('RGB').resize((d, d), Image.LANCZOS)
    img = np.zeros((N, N, 3), np.float32)
    x0 = int(round(c - RC))
    y0 = int(round(c - RC))
    img[y0:y0 + d, x0:x0 + d] = np.asarray(cov, np.float32)

    # 整盘轻微球面受光：左上提亮一点、右下压暗一点
    img *= (0.93 + 0.12 * L)[..., None]
    # 内凹阴影：贴近包边的封面一圈被压暗（左上侧更深，像嵌在金属框里）
    edge = smoothstep(RC - 56 * SS, RC - 2 * SS, r)
    img *= (1 - edge * (0.08 + 0.36 * L))[..., None]
    # 细暗缝：封面与包边交界
    seam = np.exp(-((r - (RC - 1.6 * SS)) / (2.0 * SS)) ** 2)
    img *= (1 - 0.5 * seam)[..., None]

    # 柔光：左上大片柔光 + 一道斜向玻璃反光带
    gx = dx / R
    gy = dy / R
    sheen = np.exp(-(((gx + 0.34) / 0.64) ** 2 + ((gy + 0.44) / 0.32) ** 2))
    img += (255 - img) * (0.12 * sheen * (0.3 + 0.7 * L))[..., None] * np.array([1.0, 0.97, 0.90], np.float32)
    q = gx * 0.58 + gy * 0.81                      # 沿左上→右下递增
    band = np.exp(-((q + 0.40) / 0.085) ** 2) * smoothstep(0.38, 0.05, gx * 0.45 + gy * 0.55 + 0.40)
    img += (255 - img) * (0.085 * band)[..., None] * np.array([1.0, 0.98, 0.93], np.float32)

    # ---------- 金属包边 ----------
    t = np.clip((r - RC) / RIM, 0, 1)              # 0 内沿 .. 1 外沿
    ridge = np.clip(np.sin(np.pi * t), 0, 1) ** 0.6   # 圆润凸起的脊
    lum = (0.30 + 0.70 * (0.25 + 0.75 * L)) * (0.55 + 0.45 * ridge)
    # 左上受光面加一道镜面高光
    lum += 0.30 * np.exp(-((L - 0.985) / 0.075) ** 2) * np.exp(-((t - 0.50) / 0.20) ** 2)
    gold = ramp(lum, [
        (0.00, (54, 33, 13)),
        (0.26, (114, 76, 31)),
        (0.48, (172, 125, 56)),
        (0.70, (228, 187, 108)),
        (0.88, (255, 234, 172)),
        (1.00, (255, 250, 226)),
    ])
    # 内沿亮线（受光侧更明显）
    inner_hi = np.exp(-((t - 0.10) / 0.075) ** 2) * (0.12 + 0.88 * L)
    gold += (255 - gold) * (0.58 * inner_hi)[..., None] * np.array([1.0, 0.96, 0.84], np.float32)
    # 背光侧外沿环境遮蔽
    gold *= (1 - 0.36 * (1 - L) * smoothstep(0.68, 1.0, t))[..., None]

    rim_a = smoothstep(RC - 0.8 * SS, RC + 0.8 * SS, r)[..., None]
    col = img * (1 - rim_a) + gold * rim_a

    # ---------- 外沿描边与高光 ----------
    outer_dark = np.exp(-((r - (R - 1.5 * SS)) / (1.4 * SS)) ** 2)
    col *= (1 - 0.55 * outer_dark)[..., None]
    outer_hi = np.exp(-((r - (R - 3.4 * SS)) / (1.5 * SS)) ** 2) * (0.08 + 0.92 * L)
    col += (255 - col) * (0.48 * outer_hi)[..., None] * np.array([1.0, 0.97, 0.88], np.float32)

    alpha = np.clip((R - r) / (1.2 * SS) + 0.5, 0, 1)
    return np.clip(col, 0, 255), alpha


def downsample(col, alpha):
    """预乘 alpha 后缩小，避免边缘发黑/发白。返回 (rgb float 0..255, a float 0..1)"""
    pm = np.empty((N, N, 4), np.float32)
    pm[..., :3] = col * alpha[..., None]
    pm[..., 3] = alpha * 255.0
    chans = []
    for i in range(4):
        im = Image.fromarray(pm[..., i], mode='F').resize((SIZE, SIZE), Image.LANCZOS)
        chans.append(np.asarray(im, np.float32))
    a = np.clip(chans[3] / 255.0, 0, 1)
    rgb = np.clip(np.stack([chans[0], chans[1], chans[2]], axis=-1) / np.maximum(a[..., None], 1e-4), 0, 255)
    return rgb, a


def shifted_blur(mask_img, dx, dy, blur, gain):
    m = Image.new('L', mask_img.size, 0)
    m.paste(mask_img, (dx, dy))
    m = m.filter(ImageFilter.GaussianBlur(blur))
    return np.asarray(m, np.float32) / 255.0 * gain


def compose(rgb, a):
    """叠上两层柔和投影，输出 RGBA uint8"""
    a_img = Image.fromarray((a * 255).astype(np.uint8), 'L')
    s_wide = shifted_blur(a_img, 0, 16, 18, 0.28)
    s_tight = shifted_blur(a_img, 0, 6, 6, 0.26)
    sa = 1 - (1 - s_wide) * (1 - s_tight)
    srgb = np.array([8, 10, 14], np.float32)
    out_a = a + sa * (1 - a)
    out_rgb = (rgb * a[..., None] + srgb * (sa * (1 - a))[..., None]) / np.maximum(out_a[..., None], 1e-5)
    rgba = np.empty((SIZE, SIZE, 4), np.uint8)
    rgba[..., :3] = np.clip(out_rgb, 0, 255).astype(np.uint8)
    rgba[..., 3] = np.clip(out_a * 255, 0, 255).astype(np.uint8)
    return Image.fromarray(rgba, 'RGBA')


def main():
    col, alpha = build_icon()
    rgb, a = downsample(col, alpha)
    master = compose(rgb, a)
    master.save(os.path.join(BUILD, 'icon_1024.png'))
    master.resize((512, 512), Image.LANCZOS).save(os.path.join(ASSETS, 'logo.png'))
    master.resize((512, 512), Image.LANCZOS).save(os.path.join(BUILD, 'icon_512.png'))
    for s in (16, 32, 64, 128, 256):
        master.resize((s, s), Image.LANCZOS).save(os.path.join(BUILD, f'icon_{s}.png'))
    # iconset
    iconset = os.path.join(BUILD, 'tt.iconset')
    os.makedirs(iconset, exist_ok=True)
    pairs = [
        ('icon_16x16.png', 16), ('icon_16x16@2x.png', 32),
        ('icon_32x32.png', 32), ('icon_32x32@2x.png', 64),
        ('icon_128x128.png', 128), ('icon_128x128@2x.png', 256),
        ('icon_256x256.png', 256), ('icon_256x256@2x.png', 512),
        ('icon_512x512.png', 512), ('icon_512x512@2x.png', 1024),
    ]
    for name, s in pairs:
        master.resize((s, s), Image.LANCZOS).save(os.path.join(iconset, name))
    subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(BUILD, 'icon.icns')], check=True)
    print('icon done:', os.path.join(BUILD, 'icon.icns'), os.path.getsize(os.path.join(BUILD, 'icon.icns')))


if __name__ == '__main__':
    main()
