/* ============================================================
   千千静听 .skn 皮肤引擎
   - parseSkinXml: 解析 Skin.xml -> 结构化配置
   - decodeBMP: 解码 16/24/32bit BMP，透明色转 alpha
   - SkinRenderer: 按坐标把皮肤绘制到 canvas
   ============================================================ */

/** 把不严格的 Skin.xml 补成良构 XML。
 *  只做两件事，且都只在"绝对是笔误"的位置动手，不碰正常写法：
 *   ① interval=4        → interval="4"      （值只认纯数字 / true / false，且后面必须跟空格、/ 或 >）
 *   ② author="x"url="y" → author="x" url="y"（引号后紧跟"名字="才插入空格）
 *  正常写法如 position="1,2,3,4" image="a.bmp" 里引号后是空格，不会命中 ②；
 *  带逗号的值不会被 ① 当成无引号（避免把 position=7, 460, 144, 475 拆坏）。 */
function sanitizeSkinXml(xml) {
  return String(xml)
    .replace(/=\s*(\d+|true|false)(?=[\s/>])/g, '="$1"')
    .replace(/(["'])([a-zA-Z_][\w:.-]*)\s*=/g, '$1 $2=');
}

/** 解析 Skin.xml（用 DOMParser） */
function parseSkinXml(xmlText) {
  // 千千静听这批 2005 年的皮肤 XML 不是严格良构的（原作者用的是宽松解析器）。
  // 实测 36 款里有 13 款 DOMParser 直接拒收，全部是属性书写问题，共 18 处：
  //   ① 相邻属性之间漏空格  author="x"url="y" / position=""image="a.bmp"
  //   ② 值没加引号          interval=4
  // 都在这里先补好再交给 DOMParser，否则这 13 款皮肤连位置都读不出来。
  const doc = new DOMParser().parseFromString(sanitizeSkinXml(xmlText), 'application/xml');
  const root = doc.documentElement;
  const err = doc.querySelector('parsererror');
  if (err) throw new Error('Skin.xml 解析失败: ' + err.textContent.slice(0, 100));

  const attrs = (el) => {
    const o = {};
    for (const a of el.attributes) o[a.name] = a.value;
    return o;
  };
  const rect = (s) => {
    if (!s) return null;
    const p = s.split(',').map((x) => parseFloat(x.trim()));
    return p.length >= 4 ? { x: p[0], y: p[1], w: p[2] - p[0], h: p[3] - p[1] } : null;
  };
  const children = (el) => {
    const o = {};
    for (const c of el.children) {
      const r = rect(attrs(c).position);
      // 无效矩形（x2<=x1 / y2<=y1）当没有：某些皮肤把 icon/visual 的坐标写到窗口外面
      // 或误用 (x,y,w,h) 语义，留着会把画布撑大、把底图拉变形
      o[c.tagName] = { tag: c.tagName, ...attrs(c), rect: (r && r.w > 0 && r.h > 0) ? r : null };
    }
    return o;
  };

  const skin = {
    name: root.getAttribute('name') || '',
    author: root.getAttribute('author') || '',
    version: root.getAttribute('version') || '2',
    transparent: root.getAttribute('transparent_color') || '#ff00ff',
    windows: {},
  };

  const winTags = ['player_window', 'mini_window', 'equalizer_window', 'playlist_window', 'lyric_window'];
  for (const tag of winTags) {
    const el = doc.getElementsByTagName(tag)[0];
    if (!el) continue;
    const a = attrs(el);
    skin.windows[tag] = {
      tag,
      image: a.image || null,
      rect: rect(a.position),
      resizeRect: rect(a.resize_rect),
      hilight: a.hilight || null,
      eqInterval: parseFloat(a.eq_interval || '8'),
      controls: children(el),
    };
  }
  return skin;
}

/* ============================================================
   统一几何层 —— 皮肤位置的唯一裁决处
   ------------------------------------------------------------
   千千静听皮肤里，界面内部的位置信息只有一处：控件的
   position="x1,y1,x2,y2"（窗口自己的 position 是窗口在屏幕上的落点，
   与内部布局无关；resize_rect 只描述拉动热区）。
   所以"控件画在哪、点到哪"完全可以由皮肤文件推出来，不需要按皮肤写特例。

   但实测 36 款、1689 个控件，position 并非干净数据，98.8% 可直接用，
   剩下 1.2% 分四类。以前每遇到一类就在渲染代码里加一条补丁，越加越乱，
   而且主窗和面板窗各写一份，容易互相脱节。现在四类全部在本层一次裁决：

     ① 语义混用：position 被写成 (x,y,宽,高)
        —— 如 iTunes visual="316,31,143,30"，按右下角解是 -173x-1
     ② 单维笔误：某一维算出来是负数
        —— 如 紫色的祈愿 play="76,188,146,121"，宽 70 是对的，高算成 -67
     ③ 越界：控件框超出底图（不修正，只记录；绘制时由 layoutControl 夹回）
        —— 如 H3O 六个按钮 y 到 242，底图只有 221 高
     ④ 占位垃圾：icon 标签写 900,900 这类值
        —— 它不是界面控件，是 .ico 窗口图标，本层直接剔除

   裁决结果写回 win.controls[*].rect，并附 raw（原始字符串）与 kind（控件类别）。
   主窗 renderer.js、面板窗 panel.js 都只读这一份结果。
   ============================================================ */

/** 控件类别：决定"怎么画"。未列出的标签一律按图集按钮处理。 */
const CTRL_KIND = {
  icon: 'ignore',                                      // ④ .ico 窗口图标，不是界面控件
  led: 'led', info: 'text', title: 'text', status: 'text',
  visual: 'visual', toolbar: 'toolbar', scrollbar: 'scrollbar', stereo: 'decor',
};
const SLIDER_TAGS = new Set(['progress', 'volume', 'balance', 'surround', 'preamp', 'eqfactor']);
function ctrlKindOf(tag) {
  if (SLIDER_TAGS.has(tag)) return 'slider';
  return CTRL_KIND[tag] || 'button';
}

/** position 字符串 → 4 个数；不是 4 个有限数就返回 null */
function parsePos(raw) {
  if (raw == null) return null;
  const p = String(raw).split(',').map((s) => parseFloat(s));
  if (p.length < 4 || p.some((v) => !isFinite(v))) return null;
  return p;
}

/**
 * 把一个控件的 position 裁决成正矩形 {x,y,w,h}。
 * baseW/baseH 是底图尺寸 —— 用来判断"越界"和给单维笔误兜底。
 * 返回 null 表示这个控件根本不该存在（完全在画外 / 数据是占位垃圾）。
 */
function resolveRect(raw, baseW, baseH) {
  const p = parsePos(raw);
  if (!p) return null;
  const x1 = p[0], y1 = p[1], x2 = p[2], y2 = p[3];
  let w = x2 - x1, h = y2 - y1;

  if (w > 0 && h > 0) return { x: x1, y: y1, w, h, src: 'corner' };   // 98.8% 走这里

  // ① 两个维度都不成立，但第三/四个数是正数 → 作者写的是 (x,y,宽,高)
  if (w <= 0 && h <= 0) {
    if (x2 > 0 && y2 > 0) {
      w = x2; h = y2;
      // 起点落在画外，或整个框和画布没有交集 → 这条数据没有意义
      if (baseW > 0 && x1 >= baseW) return null;
      if (baseH > 0 && y1 >= baseH) return null;
      return { x: x1, y: y1, w, h, src: 'size' };
    }
    return null;                                    // ④ 0,0,0,0 / 负数占位
  }

  // ② 单维笔误：另一维是对的，坏掉的那一维取到画布边界
  //    （紫色的祈愿 play：宽 70 正确、高算成 -67，补到 221-188=33，正好等于图高）
  //    没有底图就没有边界可依，宁可丢掉也不猜一个尺寸出来
  if (w <= 0) {
    if (baseW <= 0) return null;
    w = baseW - x1; if (!(w > 0)) return null;
    return { x: x1, y: y1, w, h, src: 'fillW' };
  }
  if (baseH <= 0) return null;
  h = baseH - y1; if (!(h > 0)) return null;
  return { x: x1, y: y1, w, h, src: 'fillH' };
}

/** play/pause 这类"同一个按钮位的两个状态"统一到较大的框。
 *  千千静听里播放/暂停永远不会同时出现，皮肤普遍给两者同一个 position；
 *  H3O 例外地把 pause 写成 38x69（play 是 113x69，两框互相包含），
 *  按 38 宽切图必然把整颗按钮挤成一小条。 */
function unifySharedSlot(controls, a, b) {
  const A = controls[a], B = controls[b];
  if (!A || !B || !A.rect || !B.rect) return;
  const ra = A.rect, rb = B.rect;
  const apart = ra.x + ra.w <= rb.x || rb.x + rb.w <= ra.x
    || ra.y + ra.h <= rb.y || rb.y + rb.h <= ra.y;
  if (apart) return;                                  // 两块不重叠，各画各的
  if (rb.w < ra.w * 0.85) B.rect = { ...ra, src: 'slot' };
  else if (ra.w < rb.w * 0.85) A.rect = { ...rb, src: 'slot' };
}

const layoutCache = new WeakMap();   // win 对象 -> 裁决结果
/**
 * 裁决一个皮肤窗口的全部控件位置。
 * @param win   parseSkinXml 出来的 windows[tag]
 * @param baseW 底图宽（0 表示没有底图，则用控件并集兜底画布）
 * @param baseH 底图高
 * @returns { w, h, controls, dropped }  controls 直接就是 win.controls（原地写回 rect）
 */
function resolveWindowLayout(win, baseW, baseH) {
  if (!win) return null;
  const cached = layoutCache.get(win);
  if (cached && cached.baseW === baseW && cached.baseH === baseH) return cached;

  const bw = baseW > 0 ? baseW : 0, bh = baseH > 0 ? baseH : 0;
  const controls = win.controls || {};
  const dropped = [];
  let maxX = 0, maxY = 0;

  for (const name of Object.keys(controls)) {
    const ctl = controls[name];
    const kind = ctrlKindOf(ctl.tag || name);
    ctl.kind = kind;
    // ④ 窗口图标不是界面控件：position 多半是 900,900 / -20,22 这类占位值，
    //    留着会污染"无底图时用控件并集算画布"的兜底，还会让人误以为漏画了图标
    if (kind === 'ignore') { ctl.rect = null; continue; }

    ctl.raw = ctl.position != null ? String(ctl.position) : ctl.raw;
    const r = resolveRect(ctl.raw, bw, bh);
    if (!r) { ctl.rect = null; dropped.push({ name, raw: ctl.raw }); continue; }
    // ③ 越界不在这里改尺寸：只裁掉左上角跑到画外的部分，
    //    右下溢出交给 layoutControl 在绘制时夹回（保留原尺寸才能让图 1:1 不被缩）
    if (bw) { if (r.x < 0) { r.w += r.x; r.x = 0; } }
    if (bh) { if (r.y < 0) { r.h += r.y; r.y = 0; } }
    if (!(r.w > 0 && r.h > 0)) { ctl.rect = null; dropped.push({ name, raw: ctl.raw }); continue; }
    ctl.rect = r;
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }

  // 只归一 play/pause：千千静听里它们是同一颗按钮的两个状态，永远不会同时出现。
  // close/exit 虽然也常挨着，但那是两颗独立的按钮，合并会把命中区吃掉，不能动。
  unifySharedSlot(controls, 'play', 'pause');

  const out = {
    baseW: bw, baseH: bh,
    // 画布尺寸 = 底图尺寸。没有底图时才用控件并集兜底
    w: bw || Math.max(1, Math.ceil(maxX)),
    h: bh || Math.max(1, Math.ceil(maxY)),
    controls,
    dropped,
  };
  layoutCache.set(win, out);
  return out;
}

/** 十六进制颜色 -> {r,g,b} */
function hex2rgb(hex) {
  if (!hex) return null;
  const m = String(hex).replace('#', '');
  if (m.length === 6) return { r: parseInt(m.slice(0, 2), 16), g: parseInt(m.slice(2, 4), 16), b: parseInt(m.slice(4, 6), 16) };
  if (m.length === 3) return { r: parseInt(m[0] + m[0], 16), g: parseInt(m[1] + m[1], 16), b: parseInt(m[2] + m[2], 16) };
  return null;
}

/**
 * 解码 BMP（Windows BITMAPINFOHEADER）
 * 支持 16/24/32bit，transparent 颜色转 alpha=0
 * 返回 { width, height, data: Uint8ClampedArray(RGBA) }
 */
function decodeBMP(buf, transparentHex) {
  const dv = new DataView(buf);
  const sig = String.fromCharCode(dv.getUint8(0), dv.getUint8(1));
  if (sig !== 'BM') throw new Error('非 BMP 文件');
  const pixelOffset = dv.getUint32(10, true);
  const headerSize = dv.getUint32(14, true);
  if (headerSize !== 40 && headerSize !== 108 && headerSize !== 124) {
    throw new Error('不支持的 BMP 头: ' + headerSize);
  }
  const width = dv.getInt32(18, true);
  const heightRaw = dv.getInt32(22, true);
  const topDown = heightRaw < 0;
  const height = Math.abs(heightRaw);
  const planes = dv.getUint16(26, true);
  const bpp = dv.getUint16(28, true);
  const compression = dv.getUint32(30, true);

  const tr = hex2rgb(transparentHex);
  const out = new Uint8ClampedArray(width * height * 4);
  const stride = Math.floor((width * bpp + 31) / 32) * 4; // 每行字节数(4字节对齐)

  const R5 = (v) => ((v >> 10) & 0x1f) * 255 / 31;
  const G5 = (v) => ((v >> 5) & 0x1f) * 255 / 31;
  const B5 = (v) => (v & 0x1f) * 255 / 31;

  for (let row = 0; row < height; row++) {
    const srcRow = topDown ? row : height - 1 - row;
    const base = pixelOffset + srcRow * stride;
    for (let col = 0; col < width; col++) {
      let r = 0, g = 0, b = 0, a = 255;
      if (bpp === 24) {
        const i = base + col * 3;
        b = dv.getUint8(i); g = dv.getUint8(i + 1); r = dv.getUint8(i + 2);
      } else if (bpp === 32) {
        const i = base + col * 4;
        b = dv.getUint8(i); g = dv.getUint8(i + 1); r = dv.getUint8(i + 2);
        const av = dv.getUint8(i + 3);
        // 32bit BMP 的 alpha 通道多数为 0/255；为 0 时用透明色兜底
        a = av;
      } else if (bpp === 16) {
        const i = base + col * 2;
        const v = dv.getUint16(i, true);
        if (compression === 2) { // BI_RGB 16bit 通常 5-5-5
          r = R5(v); g = G5(v); b = B5(v);
        } else if (compression === 3) { // BI_BITFIELDS 5-6-5
          r = ((v >> 11) & 0x1f) * 255 / 31;
          g = ((v >> 5) & 0x3f) * 255 / 63;
          b = (v & 0x1f) * 255 / 31;
        } else {
          r = R5(v); g = G5(v); b = B5(v);
        }
      } else if (bpp === 8 || bpp === 4 || bpp === 1) {
        // 调色板
        const paletteSize = bpp === 8 ? 256 : bpp === 4 ? 16 : 2;
        const palBase = 14 + headerSize;
        let idx;
        if (bpp === 8) idx = dv.getUint8(base + col);
        else if (bpp === 4) {
          const byte = dv.getUint8(base + Math.floor(col / 2));
          idx = (col % 2 === 0) ? (byte >> 4) : (byte & 0x0f);
        } else {
          const byte = dv.getUint8(base + Math.floor(col / 8));
          idx = (byte >> (7 - (col % 8))) & 1;
        }
        const pi = palBase + idx * 4;
        b = dv.getUint8(pi); g = dv.getUint8(pi + 1); r = dv.getUint8(pi + 2);
      }

      // 透明色匹配（允许轻微误差，因为 16bit 量化）
      if (tr) {
        const tol = bpp === 16 ? 12 : 3;
        if (Math.abs(r - tr.r) <= tol && Math.abs(g - tr.g) <= tol && Math.abs(b - tr.b) <= tol) a = 0;
      }
      // 32bit alpha=0 但非透明色的情况：信任透明色判断，恢复不透明
      if (bpp === 32 && a === 0 && tr) {
        if (!(Math.abs(r - tr.r) <= 3 && Math.abs(g - tr.g) <= 3 && Math.abs(b - tr.b) <= 3)) a = 255;
      }

      const o = (row * width + col) * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    }
  }
  return { width, height, data: out };
}

/** ImageData -> HTMLCanvasElement */
function imageDataToCanvas(imgData) {
  const c = document.createElement('canvas');
  c.width = imgData.width; c.height = imgData.height;
  const ctx = c.getContext('2d');
  ctx.putImageData(new ImageData(imgData.data, imgData.width, imgData.height), 0, 0);
  return c;
}

/** 加载并解码皮肤目录下所有 bmp -> Map<文件名, canvas> */
async function loadSkinImages(filePaths, transparentHex) {
  const map = new Map();
  await Promise.all(filePaths.map(async (p) => {
    const name = p.split(/[\\/]/).pop();
    try {
      const url = (window.tt && window.tt.fileUrl) ? window.tt.fileUrl(p) : 'file://' + encodeURI(p).replace(/#/g, '%23').replace(/\?/g, '%3F');
      const res = await fetch(url);
      const buf = await res.arrayBuffer();
      const decoded = decodeBMP(buf, transparentHex);
      map.set(name.toLowerCase(), imageDataToCanvas(decoded));
    } catch (e) {
      console.warn('BMP 解码失败:', name, e.message);
    }
  }));
  return map;
}

/** 小图标图集切帧：这批 2005 年的皮肤，按钮图几乎都是"横向并排 N 个状态"的图集
 *  （HL2 / Neutral / Metal 的 228x58、104x26、80x20 都是 4 帧），纵向也可能叠 N 帧。
 *
 *  旧实现只按纵向算帧数，横向直接 `sw = min(img.width, rect.w)`：
 *    · 图宽 > 帧宽时（iPad 的 play 112x28 放进 35x35），多出来的部分会把**下一帧的边**
 *      一起裁进来 —— 播放键右侧那条红边就是这么来的；
 *    · 源图高度被 `min(img.height, rect.h)` 卡住后仍铺满 rect.h，
 *      28x14 的图标被纵向拉成 35x35，三角/圆形全变形。
 *
 *  现在两个方向都先定帧。按钮图标接近正方形，所以"横向帧宽应接近纵向帧高"，
 *  用它当基准挑 n，比单看"能否整除 rect"稳（Metal 的 80x20 放进 24x24 时整除法会挑成 3 帧）。
 */
function iconSlice(total, span, ref) {
  if (!(span > 0) || !(total > 0)) return { count: 1, size: total };
  const near = (n, target, tol) => Math.abs(total / n - target) <= target * tol;
  /* ⓪ 命中区宽度能精确整除图宽（误差 <3%）：这是最硬的证据——一张图正好切成 N 份、
     每份就是按钮本身。必须排在"帧宽≈帧高"前面：H3O 的 452x48 放进 113x69，
     452/4 = 113 精确命中；而旧逻辑先跑 ①，452/9 = 50.2 也"约等于"帧高 48，
     于是整排按钮被切成 9 片 → 每颗按钮只显示一帧的 44%，看着就是图标错乱。 */
  for (let n = 2; n <= 10; n++) {
    if (total / n < 4) break;
    if (near(n, span, 0.03)) return { count: n, size: total / n };
  }
  // ① 图标接近正方形：帧宽 = 帧高（PixOS 的 56x14 放进 38x14、金属的 80x20 放进 24x24 都在这里命中）
  for (let n = 2; n <= 10; n++) {
    if (total / n < 4) break;
    if (near(n, ref, 0.16)) return { count: n, size: total / n };
  }
  // ② 命中区宽度就是图标宽度（LCD 的 112x9 放进 28x9 —— 图标本身就是宽扁的，①永远罚分）
  for (let n = 2; n <= 10; n++) {
    if (total / n < 4) break;
    if (near(n, span, 0.12)) return { count: n, size: total / n };
  }
  return { count: 1, size: total };   // 整张就是一份（背景/通栏图）
}
/** 返回按钮图第一帧的源矩形（横向多状态固定取第 0 帧 = normal） */
function iconFrame(img, rect, sliceIndex = 0) {
  const fh = Math.max(1, Math.round(iconSlice(img.height, rect.h, rect.w).size));
  const fw = Math.max(1, Math.round(iconSlice(img.width, rect.w, fh).size));
  const vy = iconSlice(img.height, rect.h, rect.w);
  const idx = vy.count > 1 ? (sliceIndex % vy.count) : 0;
  return { sx: 0, sy: Math.round(idx * (img.height / Math.max(1, vy.count))), sw: Math.min(fw, img.width), sh: Math.min(fh, img.height) };
}
/** 一次按钮绘制的完整落位：取帧 → 等比只缩不放 → 在命中区居中 → 夹回画布
 *  最后那步夹回画布是为 H3O 这类皮肤：控件矩形 y 到 242，底图只有 221 高，
 *  按钮图 113x48 居中进 113x69 的框会落到 183..231，底部 10px 直接画在画布外被裁掉，
 *  看起来就是"按钮缺一截"。夹一下让图贴着底图下沿，和原版一致。 */
function layoutControl(img, rect, sliceIndex, cw, ch) {
  const f = iconFrame(img, rect, sliceIndex);
  // 像素图标只缩不放：rect 比图标大时居中留白，避免放大发糊
  const s = Math.min(1, rect.w / f.sw, rect.h / f.sh);
  const dw = Math.max(1, Math.round(f.sw * s));
  const dh = Math.max(1, Math.round(f.sh * s));
  let dx = rect.x + Math.round((rect.w - dw) / 2);
  let dy = rect.y + Math.round((rect.h - dh) / 2);
  // 只把"越出右下边界"的部分挪回来，左/上溢出的控件（坐标写成负数）保持原样
  if (cw > 0 && cw - dw >= 0 && dx + dw > cw) dx = cw - dw;
  if (ch > 0 && ch - dh >= 0 && dy + dh > ch) dy = ch - dh;
  return { sx: f.sx, sy: f.sy, sw: f.sw, sh: f.sh, dx, dy, dw, dh };
}
/** 从 canvas 切片渲染某个控件（支持一张图多状态：横向并排 / 纵向叠放） */
function drawControl(ctx, img, rect, sliceIndex = 0, sliceCount = 1) {
  if (!img || !rect) return;
  const cv = ctx && ctx.canvas;
  const L = layoutControl(img, rect, sliceIndex, cv ? cv.width : 0, cv ? cv.height : 0);
  try {
    ctx.drawImage(img, L.sx, L.sy, L.sw, L.sh, L.dx, L.dy, L.dw, L.dh);
  } catch (e) { /* ignore */ }
}

/** 底图在这个位置是否"已经画好了这个按钮"
 *  千千静听皮肤两极分化：Half-Life 把按钮图标画进底图，F1 则让底图留空、靠小图叠。
 *  规则一刀切都会错一半，所以直接比对像素：底图这块和按钮图第一帧**几乎完全一致**，
 *  才说明底图已经画过了，再叠一层只会变成"重复按钮/重影"。
 *
 *  阈值必须卡得很紧（8/255）：作者把同一张按钮画进底图时是逐像素相同的（实测 0~4.6），
 *  而 H3O 这种"玻璃质感按钮盖在同色底图上"平均差只有 17.9——放到 26 就会被误判成
 *  "底图已有"，整排按钮直接被跳过不画（当时看到的就是底部一片空白）。
 */
const sameBaseCache = new WeakMap();   // bg -> Map<rectKey, Map<img, bool>>
function sameAsBase(bg, rect, im, thr = 8) {
  if (!bg || !rect || !im) return false;
  const rectKey = `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.w)},${Math.round(rect.h)}`;
  let byRect = sameBaseCache.get(bg);
  if (!byRect) { byRect = new Map(); sameBaseCache.set(bg, byRect); }
  let byImg = byRect.get(rectKey);
  if (!byImg) { byImg = new Map(); byRect.set(rectKey, byImg); }
  if (byImg.has(im)) return byImg.get(im);
  let res = false;
  try {
    // 必须和 drawControl 走同一个 layoutControl：同一套取帧、同一个落位、同样夹回画布，
    // 否则"底图有没有画过这颗按钮"会在尺寸/位置边界上误判（重影或漏画）
    const bw = bg.width, bh = bg.height;
    const L = layoutControl(im, rect, 0, bw, bh);
    const x0 = Math.max(0, L.dx), y0 = Math.max(0, L.dy);
    const w = Math.min(L.dw, bw - x0), h = Math.min(L.dh, bh - y0);
    if (w <= 0 || h <= 0) return false;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bg, x0, y0, w, h, 0, 0, w, h);
    const a = g.getImageData(0, 0, w, h).data;
    g.clearRect(0, 0, w, h);
    g.drawImage(im, L.sx, L.sy, L.sw, L.sh, L.dx - x0, L.dy - y0, L.dw, L.dh);
    const b = g.getImageData(0, 0, w, h).data;
    let diff = 0, n = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i + 3] < 10) continue;   // 底图这里是透明的 → 一定需要叠按钮
      if (b[i + 3] < 10) continue;
      diff += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      n++;
    }
    res = n > 0 && diff / n / 3 < thr;
  } catch (_e) { res = false; }
  byImg.set(im, res);
  return res;
}

/** LED 数字图是"一张图横向排 N 帧"，N 通常是 12（0-9 : -）或 10（0-9）。
 *  写死 /10 会让 12 帧的图取错字形（"0" 按 12px 宽切，字距发虚，冒号还被当成数字）。
 *  判断方法：优先按 12 等分（这批 2005 年的皮肤几乎都是 12 帧），
 *  再用"帧宽/帧高"落在 0.5~1.5 之间做合理性校验，不满足就退 10 帧。 */
function ledFrameCount(im) {
  if (!im) return 0;
  const w = im.width, h = im.height;
  if (!w || !h) return 10;
  const ok = (n) => w % n === 0 && (w / n) / h >= 0.5 && (w / n) / h <= 1.5;
  if (ok(12)) return 12;
  if (ok(10)) return 10;
  return Math.max(1, Math.min(16, Math.round(w / (h * 0.9))));
}

/** 老皮肤的 thumb_image 常常不是"一个滑块"，而是"同一滑块横向平铺 N 帧"的图集
 *  （有的表示 normal/hover/pressed，有的干脆把 2~4 个状态并排放）。
 *  整张画到轨道上就会变成"一排重复的滑块"——这是各款皮肤滑块重影的共同根因。
 *
 *  判据不靠皮肤名、也不写死帧数：把图按 n 等分，直接比较"第 0 份"与"其余各份"的
 *  像素差。真图集的每一份都是同一图案，差接近 0；n 不对时图案会横向错开，
 *  差立刻变大（胶囊、圆球这类带圆角边界的图案尤其明显）。
 *  用"中位数"而不是平均值：这类图集常有一帧是按下态（更暗），
 *  中位数只要求多数份对得上，不会被那一帧带偏。
 *  竖向轨道沿高度方向切，逻辑相同。
 */
const thumbCellCache = new WeakMap();   // im -> {x:{n,unit}, y:{n,unit}}
function thumbCell(im, vertical) {
  if (!im) return { n: 1, unit: 0 };
  const w = im.width, h = im.height;
  if (!w || !h) return { n: 1, unit: vertical ? h : w };
  let box = thumbCellCache.get(im);
  if (!box) { box = {}; thumbCellCache.set(im, box); }
  const key = vertical ? 'y' : 'x';
  if (box[key]) return box[key];

  const len = vertical ? h : w;          // 切分方向的长度
  const dep = vertical ? w : h;          // 另一方向
  const single = { n: 1, unit: len };
  // 连 1.15 都不到的近方形图（iPad 的 12x12、各种方形把手）不可能是横排多帧，
  // 直接跳过省得算；但别把阈值抬到 1.5——LCD 这款的 20x15（1.33）就是 4 帧 x5px，
  // 第一次就是被 1.5 挡在门外，导致它的进度滑块仍有重复
  if (len < dep * 1.15) { box[key] = single; return single; }

  let data;
  try {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(im, 0, 0);
    data = g.getImageData(0, 0, w, h).data;
  } catch (_e) { box[key] = single; return single; }
  const at = (p, b) => ((vertical ? p * w + b : b * w + p) * 4);

  // 按 n 等分后，把第 0 份与其它各份逐像素比，返回差异的中位数（0~1）
  const cellDiff = (n) => {
    const u = len / n;
    const steps = Math.max(1, Math.round(u));
    const ds = [];
    for (let k = 1; k < n; k++) {
      let acc = 0, cnt = 0;
      for (let a = 0; a < steps; a++) {
        const p1 = a, p2 = Math.round(a + k * u);
        if (p2 >= len) continue;
        for (let b = 0; b < dep; b++) {
          const i1 = at(p1, b), i2 = at(p2, b);
          acc += Math.abs(data[i1] - data[i2]) + Math.abs(data[i1 + 1] - data[i2 + 1])
               + Math.abs(data[i1 + 2] - data[i2 + 2]) + Math.abs(data[i1 + 3] - data[i2 + 3]);
          cnt++;
        }
      }
      if (cnt) ds.push(acc / (cnt * 4 * 255));
    }
    if (!ds.length) return 1;
    ds.sort((p, q) => p - q);
    return ds[ds.length >> 1];
  };

  // 真图集在"正确 n"处差异几乎为 0（同一图案逐像素重合），
  // 其它 n 因为图案横向错开，差异立刻上来。所以判据是两条同时成立：
  //   ① 最小差异本身足够小（< 0.12）；② 它明显低于其余候选（< 中位数的一半）。
  // 只有 ① 会被"整张图都很平缓"的渐变滑块骗过，加上 ② 就不会误切。
  // 并列时取份数多的那个：4 帧平铺时 n=2 也成立，但按 2 切就只剩半个图案。
  const diffs = [];
  for (let n = 2; n <= 8; n++) {
    if (len / n < 3) break;
    diffs.push([n, cellDiff(n)]);
  }
  if (!diffs.length) { box[key] = single; return single; }
  let bestN = 0, minD = Infinity;
  for (const [n, d] of diffs) {
    // 容差 0.002：2 帧和 4 帧这类"整倍关系"的差异都可能算到 0，
    // 这时要取份数多的（按 4 切才是真实图案，按 2 切只剩半个）
    if (d <= minD + 0.002) { minD = Math.min(minD, d); bestN = n; }
  }
  const sorted = diffs.map((x) => x[1]).sort((p, q) => p - q);
  const med = sorted[sorted.length >> 1];
  if (minD >= 0.12 || minD >= med * 0.45) { box[key] = single; return single; }
  const res = { n: bestN, unit: len / bestN };
  box[key] = res;
  return res;
}

window.SkinEngine = {
  parseSkinXml,
  // 统一几何层：位置/尺寸的唯一入口，主窗与面板窗都从这里取
  resolveWindowLayout,
  resolveRect,
  ctrlKindOf,
  parsePos,
  decodeBMP,
  hex2rgb,
  imageDataToCanvas,
  loadSkinImages,
  drawControl,
  layoutControl,
  sameAsBase,
  ledFrameCount,
  thumbCell,
};
