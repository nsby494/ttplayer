const { app, BrowserWindow, ipcMain, dialog, Menu, screen, net, shell } = require('electron');

/* Linux(deepin 25) 显示后端：
   本项目靠 BrowserWindow.setPosition 拼接多窗口布局，并使用透明无边框窗；
   这些在原生 Wayland 下会被合成器忽略/表现不一致。deepin 25 默认 Treeland(Wayland)，
   故强制走 XWayland（ozone-platform=x11），保证窗口定位与皮肤合成行为同 X11。
   可用 TT_OZONE=wayland 显式覆盖，留一条原生 Wayland 的试验通道。 */
if (process.platform === 'linux') {
  try {
    const wantWayland = process.env.TT_OZONE === 'wayland';
    app.commandLine.appendSwitch('ozone-platform', wantWayland ? 'wayland' : 'x11');
    app.commandLine.appendSwitch('ozone-platform-hint', wantWayland ? 'wayland' : 'x11');
  } catch (_e) { /* 老版本 Electron 不支持则忽略 */ }
}

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');
const os = require('os');
// 飞牛 NAS 只读接入（SMB 只读挂载 → 扫描音频；不提供任何写入能力）
const nasModule = require('./nas-module');

/* DPI 安全窗口定位：Windows 与非整数缩放的 Linux/deepin（X11/XWayland）下，
   getPosition()/getBounds() 的宽高会被 DPI 换算污染，逐帧读-写会累积取整相位误差，
   表现为拖动位置越偏越远、歌词窗尺寸被悄悄改写。这两个平台统一走「起点+累计位移」
   绝对定位 + setBounds 固定宽高。macOS 为精确 2x 整数缩放，无此问题，保留原生路径。 */
const DPI_SAFE = process.platform === 'win32' || process.platform === 'linux';

/* 关于信息：版本号/作者/项目地址只认 package.json，应用内弹窗与 macOS 原生关于面板共用这一份 */
const APP_PKG = require('./package.json');
const APP_META = {
  name: '千千静听 TTPlayer',
  author: APP_PKG.author || 'nsby494',
  repo: (APP_PKG.repository && APP_PKG.repository.url) || 'https://github.com/nsby494/ttplayer',
};
function appInfo() { return { ...APP_META, version: APP_PKG.version || app.getVersion() }; }
let iconv = null;
try { iconv = require('iconv-lite'); } catch (_e) { /* 无依赖时退回 UTF-8 */ }

/** 读取 Skin.xml 字节并按 UTF-8 / GBK(GB18030) 自动解码文本字段。
    老皮肤（2005 年那批）的 name/author 是 GBK 编码，如「022 PixOS修改版.skn」
    里的 name="PixOS修改版"。以前只靠 iconv-lite 兜底，但 iconv-lite 不在本项目的
    依赖里（只是 electron-builder 的间接依赖）：Mac 用 build-app.sh 打包会带上整个
    node_modules 所以正常，Windows 用 electron-builder 打包只带 files 白名单里的源码，
    没有 iconv-lite → iconv=null → GBK 中文按 UTF-8 解成乱码。
    改为复用下方的 decodeTextBuffer：内置 TextDecoder('gb18030') 兜底、零依赖、
    源码态与打包态行为一致（utf8 内容结果与旧逻辑相同），Mac/Windows 都正确。 */
function decodeSkinXml(buf) {
  return decodeTextBuffer(buf);
}

/* ==================== 文本文件编码自动识别 ====================
   歌词文件是重灾区：同一台机器上同时存在 UTF-8（网易云/QQ 音乐导出）、
   GBK（老千千静听/本地转换）和带 BOM 的 UTF-8（记事本另存）。
   以前一律 fs.readFile(p,'utf8')，GBK 的直接变一片问号。
   这里按 BOM → 严格 UTF-8 → GB18030 的顺序判定，不再依赖 iconv-lite（打包后无法 require）。 */
const utf8Strict = new TextDecoder('utf-8', { fatal: true });
const gbDecoder = (() => { try { return new TextDecoder('gb18030'); } catch (_e) { return null; } })();
function looksUtf16(buf) {
  const n = Math.min(buf.length, 512);
  let zeroOdd = 0, zeroEven = 0;
  for (let i = 0; i < n; i++) { if (buf[i] === 0) { if (i & 1) zeroOdd++; else zeroEven++; } }
  return zeroOdd > n * 0.2 || zeroEven > n * 0.2;
}
function decodeTextBuffer(buf) {
  if (!buf || !buf.length) return '';
  if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.toString('utf8', 3);
  if (buf[0] === 0xFF && buf[1] === 0xFE) return buf.toString('utf16le', 2);
  if (buf[0] === 0xFE && buf[1] === 0xFF) {
    // UTF-16BE：按 16 位对调成 LE 再解码
    const body = Buffer.from(buf.subarray(2));
    if (body.length % 2 === 0) body.swap16();
    return body.toString('utf16le');
  }
  if (looksUtf16(buf)) { try { return new TextDecoder('utf-16le').decode(buf); } catch (_e) { /* ignore */ } }
  try { return utf8Strict.decode(buf); } catch (_e) { /* 不是合法 UTF-8 */ }
  if (gbDecoder) return gbDecoder.decode(buf);
  if (iconv) return iconv.decode(buf, 'gbk');
  return buf.toString('utf8');
}
async function readTextFile(file) {
  try { return decodeTextBuffer(await fs.promises.readFile(file)); } catch (_e) { return null; }
}

/** 文件名归一键：全半角、大小写、空格/下划线/连字符/点造成的差异不该让歌词找不到 */
function lrcKey(s) {
  return String(s).normalize('NFKC').toLowerCase()
    .replace(/[\s_\-–—·・.,'’"]/g, '');
}
/** 去掉括号补充说明后的主干（"歌名 (Live)" → "歌名"） */
function lrcCore(s) {
  return lrcKey(s).replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】/g, '');
}

/* ==================== 内置 ZIP 读取器 ====================
   早期用系统 `unzip`，在千千静听皮肤包上必翻车：
   · 老皮肤的条目名是 GBK 编码（如 "H3O 氧化氢.skn"），unzip 按 UTF-8 解释成乱码，
     解压时直接 "Illegal byte sequence" 连目录都建不出来；
   · 很多"皮肤包"其实是套装压缩包，Skin.xml 藏在里面的 .skn 里，unzip -p Skin.xml 永远取不到。
   自己按中央目录解析，名字按 flag/UTF-8/GBK 智能解码，条目可以按需取、按需解压。 */
function decodeZipName(buf, flags) {
  if (flags & 0x800) return buf.toString('utf8');
  const utf = buf.toString('utf8');
  if (utf.indexOf('\ufffd') < 0) return utf;
  return iconv ? iconv.decode(buf, 'gbk') : utf;
}
function zipReadEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const flags = buf.readUInt16LE(off + 8);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const cmtLen = buf.readUInt16LE(off + 32);
    out.push({
      name: decodeZipName(buf.subarray(off + 46, off + 46 + nameLen), flags),
      method: buf.readUInt16LE(off + 10),
      csize: buf.readUInt32LE(off + 20),
      usize: buf.readUInt32LE(off + 24),
      localOff: buf.readUInt32LE(off + 42),
    });
    off += 46 + nameLen + extraLen + cmtLen;
  }
  return out;
}
function zipReadEntry(buf, e) {
  try {
    if (e.localOff + 30 > buf.length || buf.readUInt32LE(e.localOff) !== 0x04034b50) return null;
    const nameLen = buf.readUInt16LE(e.localOff + 26);
    const extraLen = buf.readUInt16LE(e.localOff + 28);
    const start = e.localOff + 30 + nameLen + extraLen;
    const raw = buf.subarray(start, start + (e.csize || e.usize));
    if (e.method === 0) return raw;
    if (e.method === 8) return zlib.inflateRawSync(raw);
    return null;
  } catch (_e) { return null; }
}
function zipOpenBuffer(buf) {
  const entries = zipReadEntries(buf);
  if (!entries || !entries.length) return null;
  return { buf, entries };
}
function openSkinZip(file) {
  try { return zipOpenBuffer(fs.readFileSync(file)); } catch (_e) { return null; }
}
const isSkinXmlName = (n) => /(^|\/)skin\.xml$/i.test(n);
const isArchiveName = (n) => /\.(skn|zip)$/i.test(n) && !/\/$/.test(n);
/** 把 zip 条目安全落盘（挡掉绝对路径与 ../ 穿越），返回真实写出的文件路径 */
function zipExtractTo(buf, entries, dest) {
  const written = [];
  for (const e of entries) {
    if (!e.name || /\/$/.test(e.name)) continue;
    const rel = e.name.split('/').filter((p) => p && p !== '.' && p !== '..').join('/');
    if (!rel) continue;
    const target = path.join(dest, rel);
    if (!target.startsWith(dest + path.sep)) continue;
    const data = zipReadEntry(buf, e);
    if (!data) continue;
    try { ensureDir(path.dirname(target)); fs.writeFileSync(target, data); written.push(target); } catch (_e) { /* 跳过非法名 */ }
  }
  return written;
}

const AUDIO_EXT = ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'wma', 'aiff', 'aif', 'opus', 'mp4'];
/* 数据目录固定成 ttplayer-mac：打包后 CFBundleName 变成"千千静听"，
   Electron 会把 userData 算到 ~/Library/Application Support/千千静听，
   于是开发态导入/保存的皮肤与设置，在 .app 里全都"消失"——必须钉死。 */
try { app.setPath('userData', process.env.TTPLAYER_USERDATA || path.join(app.getPath('appData'), 'ttplayer-mac')); } catch (_e) { /* ignore */ }
const IS_PACKED = app.isPackaged;
const RES_ROOT = IS_PACKED ? path.join(process.resourcesPath, 'app') : __dirname;
const BUILTIN_SKINS_DIR = path.join(RES_ROOT, 'skins');
const SKIN_CACHE_DIR = path.join(app.getPath('userData'), 'skin-cache');

/* ==================== 多窗口架构 ====================
   每个模块 = 一个独立无边框透明窗口，拖动 = 移动真实窗口（系统原生合成），
   从根本上避免"大透明窗口内拖动 DOM"导致的透明区残影（Electron issue #26147）。
   主窗口(main)持有 audio 播放引擎与权威状态，其余面板通过 IPC 消息总线同步。
*/
const WIN_DEFS = {
  main:     { w: 322, h: 146 },
  // 列表 / 歌词窗允许自由拉伸，内容用 flex 自适应
  playlist: { w: 322, h: 308, resizable: true, minW: 240, minH: 200, maxW: 900, maxH: 900 },
  eq:       { w: 322, h: 198 },
  lyric:    { w: 322, h: 287, resizable: true, minW: 220, minH: 170, maxW: 900, maxH: 900 },
  mini:     { w: 322, h: 36 },
};
const DEFAULT_POS = {
  main:     { x: 200, y: 140 },
  playlist: { x: 200, y: 286 },  // 主窗正下方，边缘贴合
  eq:       { x: 522, y: 140 },  // 主窗右侧
  lyric:    { x: 522, y: 338 },  // 均衡器下方
  mini:     { x: 200, y: 140 },
};
const LAYOUT_FILE = path.join(app.getPath('userData'), 'win-layout.json');
const wins = {};
/* Windows 非整数缩放下 Electron/Chromium 的 setPosition 会隐式读取并重设尺寸，
   导致窗口每移动一次就漂移几像素。这里保存“逻辑尺寸”，拖动时显式传给 setBounds，
   不再依赖可能已被 DPI 换算污染的 getSize/getBounds。 */
const windowSizes = {};
let layout = {};
/* 皮肤模式下也允许拉伸的面板：列表窗 / 歌词窗（均衡器、迷你条尺寸由皮肤底图决定，不拉伸） */
const SKIN_RESIZABLE = new Set(['playlist', 'lyric']);
/* role → 当前皮肤的原始底图尺寸；role → 用户拉出来的增量（换肤后按新底图重算，不丢手感） */
const skinBase = {};
const skinPad = {};
let settingPanelSize = false;      // 程序化改尺寸期间不要把它当成"用户拉伸"

/* 对话框（关于 / 选择皮肤）是独立窗口，不放进 wins（不参与布局记忆与整组拖动） */
let dlgWin = null;
let dlgCtx = { kind: '', skinId: '' };
let dlgLoadedKind = '';   // 当前对话框窗口已经加载并初始化好的 kind
let pendingFilePick = null; // 自绘文件选择窗等待中的 Promise（替代原生 NSOpenPanel）
let dlgWarming = false;    // 预热期间不要 show
function loadLayout() { try { return JSON.parse(fs.readFileSync(LAYOUT_FILE, 'utf8')); } catch (_e) { return {}; } }

/* 启动时把整组窗口拉回可见区：
   保存的坐标可能因「外接显示器拔掉 / 分辨率调小 / 多屏排列变化」落到屏幕外，
   createWindow 若照原样 new BrowserWindow({x,y}) 并 show()，窗口就建在看不见的地方，
   用户表现就是「安装后打不开」（进程在、窗口在屏幕外）。
   这里只在「主窗几乎完全不可见」时介入：把它挪到主显示器工作区左上角内，
   并按同一位移平移所有面板，保持相对布局不散架。正常坐标一律不动。 */
function ensureLayoutOnScreen() {
  try {
    const m = layout && layout.main;
    if (!m || typeof m.x !== 'number' || typeof m.y !== 'number') return;
    const mw = (m.w && m.w > 0) ? m.w : WIN_DEFS.main.w;
    const mh = (m.h && m.h > 0) ? m.h : WIN_DEFS.main.h;
    const displays = screen.getAllDisplays();
    if (!displays.length) return;
    // 主窗矩形与每个工作区的可见交叠面积；只要有一处露出足够多就认为可见
    const VISIBLE_MIN = 80; // px：至少露出这么多才不算“看不见”
    let visibleEnough = false;
    for (const d of displays) {
      const a = d.workArea;
      const ix = Math.max(0, Math.min(m.x + mw, a.x + a.width) - Math.max(m.x, a.x));
      const iy = Math.max(0, Math.min(m.y + mh, a.y + a.height) - Math.max(m.y, a.y));
      if (ix >= VISIBLE_MIN && iy >= VISIBLE_MIN) { visibleEnough = true; break; }
    }
    if (visibleEnough) return;
    // 主屏作为落点；主窗左上角放进工作区，留 24px 边距
    const pri = screen.getPrimaryDisplay().workArea;
    const targetX = pri.x + 24, targetY = pri.y + 24;
    const dx = targetX - m.x, dy = targetY - m.y;
    console.log(`[layout] 主窗 ${m.x},${m.y} 超出屏幕，整组平移 ${dx},${dy} 到可见区`);
    for (const role of Object.keys(layout)) {
      const v = layout[role];
      if (!v || typeof v !== 'object') continue;       // 跳过 _skinpad 等
      if (typeof v.x === 'number') v.x = Math.round(v.x + dx);
      if (typeof v.y === 'number') v.y = Math.round(v.y + dy);
    }
  } catch (_e) { /* screen 未就绪等极端情况：不阻断开窗 */ }
}
function saveLayout() {
  const miniUp = !!(wins.mini && !wins.mini.isDestroyed() && wins.mini.isVisible());
  const out = Object.assign({}, layout);
  for (const role of Object.keys(wins)) {
    const w = wins[role];
    if (!w || w.isDestroyed()) continue;
    const b = w.getBounds();
    const prev = out[role] || {};
    // 迷你模式下面板被临时隐藏，不要把"隐藏"写进记忆，否则恢复后不会自动弹出
    const visible = miniUp && role !== 'mini' ? (typeof prev.visible === 'boolean' ? prev.visible : true) : w.isVisible();
    const size = windowSizes[role];
    out[role] = skinSized[role]
      ? { x: b.x, y: b.y, w: prev.w, h: prev.h, visible }
      : { x: b.x, y: b.y, w: size ? size.w : b.width, h: size ? size.h : b.height, visible };
  }
  out._skinpad = skinPad;
  try { fs.writeFileSync(LAYOUT_FILE, JSON.stringify(out)); } catch (_e) { /* ignore */ }
}
function getRole(webContents) {
  if (dlgWin && !dlgWin.isDestroyed() && dlgWin.webContents === webContents) return 'dialog';
  for (const role of Object.keys(wins)) if (wins[role] && wins[role].webContents === webContents) return role;
  return '';
}

/* 整组窗口一起提到前台。
   这 5 个窗口是彼此独立的 BrowserWindow（没有父子关系），点哪一个系统只会抬哪一个，
   于是"点列表窗 → 主窗还在后面"，看起来像掉队了。
   做法：任意窗口拿到焦点时，把其它可见窗口依次 moveTop，最后再 moveTop 自己 ——
   moveTop 不改焦点（不是 focus），所以不会把用户刚点的窗口焦点抢走。 */
const RAISE_ORDER = ['main', 'playlist', 'eq', 'lyric', 'mini'];
let raising = false;
function raiseGroup(keepRole) {
  if (raising || groupMinimized) return;
  raising = true;
  try {
    for (const r of RAISE_ORDER) {
      const w = wins[r];
      if (!w || w.isDestroyed() || r === keepRole || !w.isVisible() || w.isMinimized()) continue;
      try { w.moveTop(); } catch (_e) { /* 某些平台/状态下不支持，忽略 */ }
    }
    const self = keepRole && wins[keepRole];
    if (self && !self.isDestroyed() && self.isVisible()) {
      try { self.moveTop(); } catch (_e) { /* ignore */ }
    }
    // 对话框是主窗的子窗口，抬组时要一并在最上层，否则会被刚 moveTop 的面板盖住
    if (dlgWin && !dlgWin.isDestroyed() && dlgWin.isVisible()) {
      try { dlgWin.moveTop(); } catch (_e) { /* ignore */ }
    }
  } finally {
    // moveTop 可能触发事件回流，用一个微任务闸门挡住同帧重入
    setTimeout(() => { raising = false; }, 0);
  }
}

function createWindow(role) {
  const def = WIN_DEFS[role];
  const saved = layout[role];
  const pos = (saved && typeof saved.x === 'number') ? saved : (DEFAULT_POS[role] || { x: 120, y: 120 });
  const canResize = !!def.resizable;
  const width = canResize && saved && saved.w ? Math.max(def.minW, Math.round(saved.w)) : def.w;
  const height = canResize && saved && saved.h ? Math.max(def.minH, Math.round(saved.h)) : def.h;
  const win = new BrowserWindow({
    x: pos.x, y: pos.y,
    width, height,
    minWidth: canResize ? def.minW : def.w,
    minHeight: canResize ? def.minH : def.h,
    maxWidth: canResize ? def.maxW : def.w,
    maxHeight: canResize ? def.maxH : def.h,
    frame: false,
    transparent: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    resizable: canResize,
    // 关键：未聚焦时第一次点击直接生效，避免"点两次"才响应
    acceptFirstMouse: true,
    show: false,
    skipTaskbar: role !== 'main',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  wins[role] = win;
  windowSizes[role] = { w: width, h: height };
  win.loadFile(path.join(__dirname, 'index.html'), { query: { win: role } });
  win.webContents.on('did-finish-load', () => {
    if (role !== 'main') return;
    // 主窗加载完把真实的面板可见性推过去，保证按钮高亮与窗口状态一致
    setTimeout(echoPanels, 60);
    setTimeout(echoPanels, 600);
  });
  win.on('closed', () => { if (wins[role] === win) delete wins[role]; });
  /* 皮肤模式下的拉伸：记住"比皮肤底图多拉了多少"，换肤时按新底图重算，
     于是同一款皮肤下重新打开面板，大小还是你调好的那个 */
  win.on('resize', () => {
    if (settingPanelSize || !SKIN_RESIZABLE.has(role) || !skinSized[role]) return;
    const base = skinBase[role];
    if (!base) return;
    const [cw, ch] = win.getContentSize();
    const dw = Math.round(cw - base.w), dh = Math.round(ch - base.h);
    if (Math.abs(dw) < 2 && Math.abs(dh) < 2) { delete skinPad[role]; return; }
    skinPad[role] = { dw, dh };
  });
  // 点谁就把整组带上来（详见 raiseGroup 注释）
  win.on('focus', () => raiseGroup(role));
  /* 任意一个窗口被单独最小化（系统快捷键 / 双击标题栏等）都收敛为整组收起，
     保证 Dock 里永远只有一个缩略图，不会"各自独立最小化" */
  win.on('minimize', () => {
    if (suppressMinEvent || groupMinimized) return;
    if (role === 'main' || role === 'mini') { minimizeGroup(); return; }
    const prev = panelVisibility();
    prev[role] = true;
    suppressMinEvent = true;
    win.restore();
    win.hide();
    suppressMinEvent = false;
    minimizeGroup(prev);
  });
  win.on('restore', () => {
    if (suppressMinEvent || !groupMinimized) return;
    restoreGroup();
  });
  return win;
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // macOS 原生「关于」与程序内弹窗显示同一份内容，避免一处 1.0.1、一处 33.4.11
  app.setAboutPanelOptions({
    applicationName: APP_META.name,
    applicationVersion: APP_PKG.version || app.getVersion(),
    copyright: `作者：${APP_META.author}`,
    credits: `支持 .skn 原生皮肤 · 歌词秀 · 10 段均衡器\n项目地址：${APP_META.repo}`,
  });
  layout = loadLayout();
  ensureLayoutOnScreen();   // 超屏坐标整组拉回可见区，避免“窗口建在屏幕外=打不开”
  // 皮肤模式下的拉伸量跟着布局一起存：同一台机器重开，列表/歌词窗还是你拉出来的那个大小
  if (layout && layout._skinpad && typeof layout._skinpad === 'object') {
    for (const [role, v] of Object.entries(layout._skinpad)) {
      if (SKIN_RESIZABLE.has(role) && v && isFinite(v.dw) && isFinite(v.dh)) skinPad[role] = { dw: v.dw, dh: v.dh };
    }
  }
  /* 启动时先把上次用的皮肤定下来（在创建任何窗口之前）：面板窗第一次 skin:getCurrent
     就能直接拿到上次的皮肤，不用先按默认经典皮肤画一帧再等主窗广播切回来。 */
  try {
    const lastId = fs.readFileSync(path.join(app.getPath('userData'), 'last-skin.txt'), 'utf8').trim();
    if (lastId && lastId !== '__classic__') {
      const hit = listSkinEntries().find((x) => x.id === lastId || x.legacyId === lastId);
      if (hit) currentSkinFile = hit.file;
    }
  } catch (_e) { /* 没存过就经典 */ }
  ['main', 'playlist', 'eq', 'lyric', 'mini'].forEach(createWindow);
  const visible = (role, def) => (layout[role] && typeof layout[role].visible === 'boolean') ? layout[role].visible : def;
  if (wins.main) { wins.main.show(); wins.main.focus(); }
  if (wins.playlist && visible('playlist', true)) wins.playlist.show();
  if (wins.eq && visible('eq', false)) wins.eq.show();
  if (wins.lyric && visible('lyric', false)) wins.lyric.show();
  if (wins.mini && visible('mini', false)) { wins.mini.show(); if (wins.main) wins.main.hide(); }
  // 界面稳定后再预热对话框窗口，避开启动高峰（不抢主窗的加载资源）
  setTimeout(() => { try { warmDialog(); } catch (_e) { /* ignore */ } }, 1500);
  // 点 Dock 图标（应用激活）：把最小化的一组窗口恢复出来
  app.on('activate', () => {
    if (!wins.main || wins.main.isDestroyed()) { createWindow('main'); wins.main.show(); wins.main.focus(); echoPanels(); return; }
    // 迷你模式下应用一直是"活跃"的，此时关掉对话框也会触发 activate，
    // 不能借机把主窗弹出来（用户明明在迷你条上）
    if (wins.mini && !wins.mini.isDestroyed() && wins.mini.isVisible()) return;
    if (restoreGroup()) return;   // 整组收起过 → 整组恢复
    if (wins.main.isMinimized()) wins.main.restore();
    wins.main.show(); wins.main.focus();
    echoPanels();
  });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

/* ---------- 窗口控制 ---------- */
/* 最小化要整组联动：只把"主窗"（或迷你条）最小化进 Dock，其余模块直接隐藏。
   否则 macOS 会把 4~5 个窗口各生成一个 Dock 缩略图，点哪个就只回来哪个。 */
let groupMinimized = false;
let minimizeMemo = null;      // 收起前各模块的可见性
let suppressMinEvent = false; // 内部调用 minimize/restore 时屏蔽联动

function minimizeGroup(preMemo) {
  if (groupMinimized) return;
  const mainUp = wins.main && !wins.main.isDestroyed() && wins.main.isVisible();
  const miniUp = wins.mini && !wins.mini.isDestroyed() && wins.mini.isVisible();
  if (!mainUp && !miniUp) return;
  minimizeMemo = { panels: preMemo || panelVisibility(), mini: !mainUp && miniUp };
  groupMinimized = true;
  suppressMinEvent = true;
  ['playlist', 'eq', 'lyric'].forEach((r) => {
    const w = wins[r];
    if (w && !w.isDestroyed() && w.isVisible()) w.hide();
  });
  if (minimizeMemo.mini) {
    if (wins.mini && wins.mini.isVisible()) wins.mini.minimize();
  } else if (wins.main && wins.main.isVisible()) {
    wins.main.minimize();
  }
  suppressMinEvent = false;
}

function restoreGroup() {
  if (!groupMinimized) return false;
  groupMinimized = false;
  suppressMinEvent = true;
  for (const r of ['main', 'mini', 'playlist', 'eq', 'lyric']) {
    const w = wins[r];
    if (w && !w.isDestroyed() && w.isMinimized()) w.restore();
  }
  suppressMinEvent = false;
  const memo = minimizeMemo || { panels: {} };
  minimizeMemo = null;
  if (memo.mini) {
    if (wins.mini) { wins.mini.show(); wins.mini.focus(); }
    if (wins.main) wins.main.hide();
  } else {
    if (wins.mini) wins.mini.hide();
    if (wins.main) { wins.main.show(); wins.main.focus(); }
    ['playlist', 'eq', 'lyric'].forEach((r) => {
      if (memo.panels && memo.panels[r] && wins[r] && !wins[r].isDestroyed()) wins[r].show();
    });
  }
  echoPanels();
  return true;
}

/* 抬组信号。对话框（音效 / 关于 / 皮肤 / 歌词候选）例外：
   它自己就是浮在最上层的独立窗口，在里面点按钮不该把整组搬到屏幕最前 ——
   moveTop 在 macOS 上是 orderFrontRegardless，会越过其它应用，
   用户正在别的软件里操作时会被整屏挡一下。 */
ipcMain.on('win:raise', (e) => {
  const role = getRole(e.sender);
  if (!role || role === 'dialog') {
    if (dlgWin && !dlgWin.isDestroyed() && dlgWin.isVisible()) {
      try { dlgWin.moveTop(); } catch (_e) { /* ignore */ }
    }
    return;
  }
  raiseGroup(role);
});

ipcMain.handle('win:minimize', () => minimizeGroup());
ipcMain.handle('win:close', () => app.quit());
ipcMain.handle('win:zoom', () => { const w = wins.main; if (!w) return; w.isMaximized() ? w.unmaximize() : w.maximize(); });

/* ==================== 独立对话框窗口 ====================
   「关于」「选择皮肤」必须是独立窗口：主窗只有 322x146，装不下 560x412 的对话框。
   早期做法是"临时放大主窗 + 隐藏主界面"，用户看到的就是"主窗口消失了"。
   独立窗口还有个好处：天然可拖动、可移到主窗旁边不被裁切。 */
let lrcPickReq = null;      // 候选窗当前在给哪首歌配词
const DLG_DEFS = { skin: { w: 560, h: 412 }, about: { w: 420, h: 330 }, sound: { w: 540, h: 362 }, lyric: { w: 580, h: 424 }, nas: { w: 440, h: 410 }, file: { w: 600, h: 448 } };
function closeDialog() {
  // 隐藏而不是销毁：下次打开复用同一个 Chromium 渲染进程，省掉新建窗口 + 冷加载的卡顿。
  // NAS 与歌词候选窗不保留 DOM 状态（密码框 / 上次搜索结果），下次强制重载。
  if (dlgWin && !dlgWin.isDestroyed()) dlgWin.hide();
  if (dlgLoadedKind === 'nas' || dlgLoadedKind === 'lyric') dlgLoadedKind = '';
  // 用户直接关掉文件选择窗（× / Esc）时，也要把等待中的 Promise 收尾，不能让它悬着
  if (pendingFilePick) { const p = pendingFilePick; pendingFilePick = null; p.resolve([]); }
}
function dialogBounds(def) {
  const mb = (wins.main && !wins.main.isDestroyed()) ? wins.main.getBounds() : { x: 200, y: 140, width: 322, height: 146 };
  let x = Math.round(mb.x + (mb.width - def.w) / 2);
  let y = Math.round(mb.y + mb.height + 10);
  const wa = screen.getDisplayMatching(mb).workArea;
  x = Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - def.w - 8));
  y = Math.max(wa.y + 8, Math.min(y, wa.y + wa.height - def.h - 8));
  return { x, y, width: def.w, height: def.h };
}
function createDialogWindow(def) {
  const win = new BrowserWindow({
    ...dialogBounds(def),
    frame: false, transparent: false, hasShadow: true, resizable: false,
    backgroundColor: '#cfdcea',
    acceptFirstMouse: true, show: false, skipTaskbar: true,
    // 作为主窗的子窗口：macOS 上不单独占 Dock 缩略图，随主窗一起收起。
    // 但主窗隐藏时（迷你模式）绝不能挂父窗口——macOS 会为了显示子窗把父窗一起拉出来。
    parent: (wins.main && !wins.main.isDestroyed() && wins.main.isVisible()) ? wins.main : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.on('closed', () => {
    if (dlgWin === win) dlgWin = null;
    dlgLoadedKind = '';
    if (!dlgCtx.mainVisible || groupMinimized) return;
    if (wins.main && !wins.main.isDestroyed()) { wins.main.show(); wins.main.focus(); }
  });
  return win;
}
function openDialog(kind, skinId, payload) {
  dlgWarming = false;   // 用户已经主动打开了，预热阶段结束（防止被打断的预热卡住 show）
  const k = DLG_DEFS[kind] ? kind : 'about';
  const def = DLG_DEFS[k];
  dlgCtx = {
    kind: k,
    skinId: String(skinId || ''),
    ...(payload && typeof payload === 'object' ? payload : {}),
    // 迷你模式下主窗是隐藏的，关掉对话框不能把主窗弹出来
    mainVisible: !!(wins.main && !wins.main.isDestroyed() && wins.main.isVisible()),
    // 候选窗要知道在给哪首歌配词（时长用于排序打分）
    lrcReq: k === 'lyric' ? lrcPickReq : null,
  };
  let win = dlgWin;
  if (!win || win.isDestroyed()) { win = createDialogWindow(def); dlgWin = win; dlgLoadedKind = ''; }
  win.setBounds(dialogBounds(def));
  // 内容还是这个 kind 且已初始化好 → 纯 show，没有加载开销
  if (dlgLoadedKind === k && k !== 'lyric') {
    // 文件窗复用时把「选文件 / 选文件夹」模式与起始目录重新推给渲染进程
    if (k === 'file') { try { win.webContents.send('file:init', dlgCtx.fileMode, dlgCtx.fileStart); } catch (_e) { /* ignore */ } }
    win.show(); win.focus(); return true;
  }
  dlgLoadedKind = '';
  let revealed = false;
  const reveal = () => {
    if (revealed || dlgWarming || win !== dlgWin || win.isDestroyed()) return;
    revealed = true; win.show(); win.focus(); dlgLoadedKind = k;
  };
  win.once('ready-to-show', reveal);
  setTimeout(reveal, 600);   // 隐藏窗口偶尔不发 ready-to-show 的兜底
  win.loadFile(path.join(__dirname, 'index.html'), { query: { win: 'dialog', kind: k } });
  return true;
}
/** 启动完成后预热一个隐藏的对话框窗口，把 Chromium 渲染进程 / HTML / CSS 提前备好。
    只占一个隐藏窗口，用户第一次右键打开音效窗时不必再冷创建。 */
function warmDialog() {
  if (dlgWin && !dlgWin.isDestroyed()) return;
  dlgWarming = true;
  // 直接预热最常右键打开的音效窗，让它第一次就能纯 show，不必再等一次导航
  const win = createDialogWindow(DLG_DEFS.sound);
  dlgWin = win; dlgLoadedKind = '';
  win.webContents.once('did-finish-load', () => {
    dlgWarming = false;
    // 预热期间用户若已打开过别的窗口，dlgCtx.kind 会变，此时不要误标成 sound
    if (dlgWin === win && !win.isDestroyed() && !dlgCtx.kind) dlgLoadedKind = 'sound';
  });
  win.loadFile(path.join(__dirname, 'index.html'), { query: { win: 'dialog', kind: 'sound' } });
}
ipcMain.handle('dialog:open', (_e, kind, skinId, payload) => openDialog(String(kind || 'about'), skinId, payload));
ipcMain.on('dialog:close', () => closeDialog());

/* 「关于」窗读取版本/作者/项目地址，并允许点击项目链接（仅放开本项目 GitHub 地址） */
ipcMain.handle('app:info', () => appInfo());
ipcMain.handle('app:openExternal', (_e, url) => {
  try {
    const u = new URL(String(url));
    const base = new URL(APP_META.repo);
    if (u.protocol !== 'https:' || u.host !== base.host) return false;
    const path = u.pathname.replace(/\/+$/, '');
    const basePath = base.pathname.replace(/\/+$/, '');
    if (path !== basePath && !path.startsWith(basePath + '/')) return false;
    shell.openExternal(u.href);
    return true;
  } catch (_e) { return false; }
});
// 飞牛 NAS 只读接入
nasModule.register();
// NAS 对话框连上后把歌曲列表回传主窗，由主窗加入播放列表
ipcMain.on('nas:result', (_e, payload) => {
  const p = payload || {};
  if (p.type === 'connected' && Array.isArray(p.list) && wins.main && !wins.main.isDestroyed()) {
    wins.main.webContents.send('bus:cmd', { type: 'nasTracks', list: p.list, meta: p.meta || {} });
  }
});
ipcMain.handle('dialog:context', () => dlgCtx);
/* 对话框里点了「确定」选皮肤：先关窗，再把选择结果交给主窗执行（换肤逻辑只在主窗里） */
ipcMain.on('dialog:pick', (_e, payload) => {
  const id = String((payload && payload.id) || '');
  const showMain = dlgCtx.mainVisible;
  closeDialog();
  if (!wins.main || wins.main.isDestroyed()) return;
  if (showMain) { wins.main.show(); wins.main.focus(); }
  wins.main.webContents.send('bus:cmd', { type: 'pickSkin', id });
});

/** 移动窗口。DPI_SAFE 平台（Windows / Linux·deepin）必须显式携带固定宽高：
 *  setPosition 内部会读当前尺寸，在 125%/150% 等非整数缩放下会把 DPI 换算误差
 *  累积成持续变宽/变高（deepin XWayland 尤为明显）。 */
function moveWindow(role, win, x, y) {
  const px = Math.round(x), py = Math.round(y);
  const size = windowSizes[role];
  if (DPI_SAFE && size) {
    win.setBounds({ x: px, y: py, width: size.w, height: size.h });
  } else {
    win.setPosition(px, py);
  }
}

/** 相对拖动某个模块窗口（原生移动真实窗口，无透明合成残影）
 *  拖主窗 = 搬整组：其它可见模块保持相对布局一起移动 */
const GROUP_ROLES = ['main', 'playlist', 'eq', 'lyric'];
/* Windows / Linux·deepin 非整数缩放下逐帧 getPosition()+增量 会把"各窗口 DPI 取整相位差"
   每帧累加，表现就是拖一次偏一点、越拖越多（实测 20 步/次，6 次累积 120px）。
   根治：一次拖动只在起点读一次坐标，之后一律用「起点 + 累计位移」绝对定位，
   不再逐帧回读被 DPI 取整污染的 getPosition。macOS 缩放为整数倍、无此问题，保持原逻辑。 */
/* 拖动起点快照：同时记录 {x,y,w,h}。位置用「起点 + 累计位移」绝对定位避免漂移；
   尺寸用起点快照的固定值，拖动中绝不逐帧 getBounds() 回读——非整数 DPI(125%/150%)
   下 getBounds() 的宽高带 DPI 往返取整误差，逐帧读-写会形成正反馈越拖越大。 */
let dragSession = null; // { role, solo, start:{key:{x,y,w,h}}, dx, dy }
function dragTargets(role, solo) {
  if (role === 'dialog') return dlgWin && !dlgWin.isDestroyed() ? ['dialog'] : [];
  if (role === 'main' && !solo) return GROUP_ROLES;
  return [role];
}
function dragWinOf(key) { return key === 'dialog' ? dlgWin : wins[key]; }
function dragSizeOf(key) {
  if (key === 'dialog') { const d = DLG_DEFS[dlgCtx.kind] || DLG_DEFS.about; return { w: d.w, h: d.h }; }
  const s = windowSizes[key], def = WIN_DEFS[key] || {};
  return s || { w: def.w, h: def.h };
}
ipcMain.on('win:drag', (e, dx, dy, solo) => {
  const role = getRole(e.sender);
  const ddx = Math.round(dx), ddy = Math.round(dy);
  if (!ddx && !ddy) return;
  if (DPI_SAFE) {
    if (!dragSession || dragSession.role !== role || dragSession.solo !== !!solo) {
      const start = {};
      for (const key of dragTargets(role, !!solo)) {
        const x = dragWinOf(key);
        if (!x || x.isDestroyed()) continue;
        if (key !== 'dialog' && !x.isVisible()) continue;
        const b = x.getBounds();
        // 位置与尺寸都取起点快照：尺寸固定后拖动中不再回读，杜绝 DPI 正反馈放大
        start[key] = { x: b.x, y: b.y, w: b.width, h: b.height };
      }
      dragSession = { role, solo: !!solo, start, dx: 0, dy: 0 };
    }
    dragSession.dx += ddx; dragSession.dy += ddy;
    for (const key of Object.keys(dragSession.start)) {
      const x = dragWinOf(key);
      if (!x || x.isDestroyed()) continue;
      const s = dragSession.start[key];
      /* 拖动只是移动，绝不重写尺寸：宽高用起点快照的固定值 s.w/s.h。
         ① 不用 windowSizes[key]：它对某面板可能记的还是旧值/默认尺寸（用户手动
            拉伸后未同步），第一帧就会把面板打回旧尺寸（歌词窗缩回默认）。
         ② 不用逐帧 getBounds()：非整数 DPI(125%/150%)下其宽高带 DPI 往返取整误差，
            读-写正反馈会让窗口越拖越大。起点采样一次即固定，两个问题一起根治。 */
      x.setBounds({ x: Math.round(s.x + dragSession.dx), y: Math.round(s.y + dragSession.dy), width: s.w, height: s.h });
    }
    return;
  }
  // 对话框是独立窗口，只搬它自己
  if (role === 'dialog') {
    if (!dlgWin || dlgWin.isDestroyed()) return;
    const p = dlgWin.getPosition();
    dlgWin.setPosition(p[0] + ddx, p[1] + ddy);
    return;
  }
  const w = wins[role]; if (!w || w.isDestroyed()) return;
  if (role === 'main' && !solo) {
    for (const r of GROUP_ROLES) {
      const x = wins[r];
      if (!x || x.isDestroyed() || !x.isVisible()) continue;
      const p = x.getPosition();
      moveWindow(r, x, p[0] + ddx, p[1] + ddy);
    }
    return;
  }
  const p = w.getPosition();
  moveWindow(role, w, p[0] + ddx, p[1] + ddy);
});
/** 拖动结束：读取所有窗口 bounds，计算磁吸对齐后落位 */
ipcMain.on('win:dragEnd', (e, solo) => {
  const role = getRole(e.sender);
  dragSession = null;                   // 一次拖动结束，丢弃起点+累计位移
  if (role === 'dialog') return;        // 对话框不做吸附，摆哪算哪
  const w = wins[role]; if (!w || w.isDestroyed()) return;
  // 整组是作为一个整体被搬动的，这里只吸屏幕边缘；
  // 若对主窗单独吸其它面板，会把刚摆好的相对布局撕开
  // solo（拖对话框标题栏）时连吸附都不做，免得窗口自己跳
  if (solo) { saveLayout(); return; }
  if (role === 'main') snapGroupToScreen(); else snapWindow(role);
  saveLayout();
});
/** 拉伸列表 / 歌词窗（右下角手柄、右边缘、下边缘共用） */
ipcMain.on('win:resizeBy', (e, dx, dy) => {
  const role = getRole(e.sender);
  const w = wins[role]; const def = WIN_DEFS[role];
  if (!w || w.isDestroyed() || !def || !def.resizable) return;
  const [cw, ch] = w.getContentSize();
  // 皮肤模式下上下限按当前底图算：皮带宽高常常比默认皮肤的 min 还小
  // （F1 的列表窗只有 302x142，套 240x200 的默认下限会一拉就跳）
  const base = skinSized[role] ? skinBase[role] : null;
  const minW = base ? Math.max(120, Math.round(base.w * 0.55)) : def.minW;
  const minH = base ? Math.max(80, Math.round(base.h * 0.5)) : def.minH;
  const maxW = base ? Math.max(1600, base.w * 3) : def.maxW;
  const maxH = base ? Math.max(1600, base.h * 4) : def.maxH;
  const nw = Math.max(minW, Math.min(maxW, Math.round(cw + dx)));
  const nh = Math.max(minH, Math.min(maxH, Math.round(ch + dy)));
  if (nw !== cw || nh !== ch) {
    w.setContentSize(nw, nh);
    // 用实际 bounds 回填（而非传入的 nw/nh）：Windows 非整数缩放下 setContentSize 的
    // 实际结果可能与此像素值有偏差；applyDock/吸附都拿 windowSizes 当权威尺寸，
    // 若这里记错，拖主窗时会被写回错误尺寸（歌词窗缩回默认）。
    const actual = w.getBounds();
    windowSizes[role] = { w: actual.width, h: actual.height };
  }
});
ipcMain.on('win:resizeEnd', () => saveLayout());
const SNAP_T = 14;   // 吸附触发距离：8px 太窄，实际几乎吸不住，放到 14px
function snapWindow(role) {
  const w = wins[role]; if (!w) return;
  const b = w.getBounds();
  let nx = b.x, ny = b.y, bestX = SNAP_T + 1, bestY = SNAP_T + 1;
  const others = Object.keys(wins).filter(r => r !== role && wins[r] && !wins[r].isDestroyed() && wins[r].isVisible()).map(r => wins[r].getBounds());
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  for (const o of others) {
    const ocx = o.x + o.width / 2, ocy = o.y + o.height / 2;
    const xc = [
      { d: Math.abs(b.x - o.x), v: o.x },                                            // 左对左
      { d: Math.abs(b.x + b.width - (o.x + o.width)), v: o.x + o.width - b.width },  // 右对右
      { d: Math.abs(b.x - (o.x + o.width)), v: o.x + o.width },                      // 左贴对方右
      { d: Math.abs(b.x + b.width - o.x), v: o.x - b.width },                        // 右贴对方左
      { d: Math.abs(cx - ocx), v: Math.round(ocx - b.width / 2) },                   // 中心线对齐
    ];
    const yc = [
      { d: Math.abs(b.y - o.y), v: o.y },
      { d: Math.abs(b.y + b.height - (o.y + o.height)), v: o.y + o.height - b.height },
      { d: Math.abs(b.y - (o.y + o.height)), v: o.y + o.height },
      { d: Math.abs(b.y + b.height - o.y), v: o.y - b.height },
      { d: Math.abs(cy - ocy), v: Math.round(ocy - b.height / 2) },
    ];
    for (const c of xc) if (c.d <= SNAP_T && c.d < bestX) { bestX = c.d; nx = c.v; }
    for (const c of yc) if (c.d <= SNAP_T && c.d < bestY) { bestY = c.d; ny = c.v; }
  }
  if (nx !== b.x || ny !== b.y) {
    // 带动画落位：松手时能明显看到窗口"滑过去吸住"，而不是直接跳一格
    try {
      // 用当前实际尺寸落位，不用 windowSizes（避免过期尺寸把面板打回默认值）
      w.setBounds({ x: Math.round(nx), y: Math.round(ny), width: b.width, height: b.height }, true);
    }
    catch (_e) { w.setPosition(Math.round(nx), Math.round(ny)); }
  }
}
/* 整组搬到屏幕边缘附近时整体吸附，内部相对布局保持不变 */
function snapGroupToScreen() {
  const rs = GROUP_ROLES.filter((r) => wins[r] && !wins[r].isDestroyed() && wins[r].isVisible());
  if (!rs.length) return;
  const bs = rs.map((r) => wins[r].getBounds());
  const minX = Math.min(...bs.map((b) => b.x)), minY = Math.min(...bs.map((b) => b.y));
  const maxX = Math.max(...bs.map((b) => b.x + b.width)), maxY = Math.max(...bs.map((b) => b.y + b.height));
  let area;
  try {
    area = screen.getDisplayMatching({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }).workArea;
  } catch (_e) { return; }
  let dx = 0, dy = 0;
  if (Math.abs(minX - area.x) <= SNAP_T) dx = area.x - minX;
  else if (Math.abs(area.x + area.width - maxX) <= SNAP_T) dx = area.x + area.width - maxX;
  if (Math.abs(minY - area.y) <= SNAP_T) dy = area.y - minY;
  else if (Math.abs(area.y + area.height - maxY) <= SNAP_T) dy = area.y + area.height - maxY;
  if (!dx && !dy) return;
  rs.forEach((r, i) => {
    const b = bs[i];
    try {
      // 用当前实际尺寸落位，不用 windowSizes（避免过期尺寸把面板打回默认值）
      wins[r].setBounds({ x: b.x + dx, y: b.y + dy, width: b.width, height: b.height }, true);
    }
    catch (_e) { wins[r].setPosition(b.x + dx, b.y + dy); }
  });
}
/* ==================== 停靠关系记忆（换皮肤时保住布局） ====================
   换皮肤会同时改两件东西：主窗尺寸（皮肤图多大就多大）和各面板窗尺寸（皮肤自带的
   列表/歌词/均衡器窗口尺寸）。窗口的 x/y 是不动的，于是"贴着主窗右下角"的布局立刻散架：
   主窗变高，下面的列表就被盖住；主窗变窄，右边的均衡器就悬空。
   做法：换肤前把每个面板相对主窗的"停靠侧 + 间距 + 垂直偏移"记下来，
   换完再按新的主窗尺寸和新的面板尺寸重算一遍位置。坐标系只相对主窗，与屏幕无关。 */
let dockMemo = null;
const DOCK_TOL = 10;      // 认为"贴着这一侧"的容差（px）

function captureDock() {
  const mw = wins.main;
  if (!mw || mw.isDestroyed()) { dockMemo = null; return; }
  const m = mw.getBounds();
  const panels = {};
  for (const r of ['playlist', 'eq', 'lyric']) {
    const w = wins[r];
    if (!w || w.isDestroyed() || !w.isVisible()) continue;
    const b = w.getBounds();
    const gapR = b.x - (m.x + m.width);            // >0 在主窗右侧
    const gapL = m.x - (b.x + b.width);            // >0 在主窗左侧
    const gapB = b.y - (m.y + m.height);           // >0 在主窗下方
    const gapT = m.y - (b.y + b.height);           // >0 在主窗上方
    // 判定顺序：右侧 → 左侧 → 下方 → 上方，再不行就是自由摆放
    let side = 'free';
    if (gapR >= -DOCK_TOL && gapR <= 40) side = 'right';
    else if (gapL >= -DOCK_TOL && gapL <= 40) side = 'left';
    else if (gapB >= -DOCK_TOL && gapB <= 40) side = 'below';
    else if (gapT >= -DOCK_TOL && gapT <= 40) side = 'above';
    panels[r] = { side, gapR, gapL, gapB, gapT, dx: b.x - m.x, dy: b.y - m.y };
  }
  dockMemo = { panels };
}

function applyDock() {
  const memo = dockMemo;
  const mw = wins.main;
  if (!memo || !mw || mw.isDestroyed()) return 0;
  const m = mw.getBounds();
  const area = (() => {
    try { return screen.getDisplayMatching(m).workArea; } catch (_e) { return null; }
  })();
  let moved = 0;
  for (const r of Object.keys(memo.panels)) {
    const w = wins[r];
    if (!w || w.isDestroyed()) continue;
    const p = memo.panels[r];
    const b = w.getBounds();                       // 换肤后的新尺寸（x/y 还是旧的）
    /* DPI_SAFE 平台（Windows / Linux·deepin）非整数缩放(125%/150%…)下 getBounds()
       的 width/height 会被 DPI 换算污染，用污染尺寸算停靠位再 setBounds 写回，歌词窗
       每次点主窗面板标签 / 换肤都悄悄变几像素，反复操作持续累积（"越拖越偏"）。
       统一改用启动时登记、拖动时维护的逻辑尺寸。 */
    if (DPI_SAFE && windowSizes[r]) {
      b.width = windowSizes[r].w;
      b.height = windowSizes[r].h;
    }
    let x, y;
    if (p.side === 'right')      { x = m.x + m.width + Math.max(0, p.gapR);  y = m.y + p.dy; }
    else if (p.side === 'left')  { x = m.x - b.width - Math.max(0, p.gapL);  y = m.y + p.dy; }
    else if (p.side === 'below') { x = m.x + p.dx;  y = m.y + m.height + Math.max(0, p.gapB); }
    else if (p.side === 'above') { x = m.x + p.dx;  y = m.y - b.height - Math.max(0, p.gapT); }
    else                         { x = m.x + p.dx;  y = m.y + p.dy; }
    // 贴不住就贴屏幕边，至少别跑到屏幕外面去
    if (area) {
      x = Math.max(area.x + 2, Math.min(x, area.x + area.width - b.width - 2));
      y = Math.max(area.y + 2, Math.min(y, area.y + area.height - b.height - 2));
    }
    x = Math.round(x); y = Math.round(y);
    if (x === b.x && y === b.y) continue;
    try { w.setBounds({ x, y, width: b.width, height: b.height }, false); }
    catch (_e) { try { w.setPosition(x, y); } catch (_x) { /* ignore */ } }
    moved += 1;
  }
  if (moved) saveLayout();
  return moved;
}
ipcMain.handle('dock:capture', () => { captureDock(); return true; });
ipcMain.handle('dock:apply', () => applyDock());

/* 主窗「查找歌曲...」/ Ctrl+F：把列表面板抬出来并通知它展开搜索条 */
ipcMain.on('win:panelSearch', () => {
  const w = wins.playlist; if (!w || w.isDestroyed()) return;
  if (!w.isVisible()) { w.show(); saveLayout(); echoPanels(); }
  w.focus();
  try { w.webContents.send('panel:search'); } catch (_e) { /* ignore */ }
});

/** 面板显示/隐藏，并把可见性回传给主窗（同步按钮高亮） */
ipcMain.on('win:panel', (e, role, show) => {
  const w = wins[role]; if (!w || w.isDestroyed()) return;
  if (show) {
    w.show(); w.focus();
    // 换肤时这扇面板是关着的，没有参与当时的复位 —— 打开时按当前主窗尺寸补一次
    if (dockMemo && dockMemo.panels[role]) applyDock();
  } else w.hide();
  saveLayout();
  echoPanels();
});
/* 迷你模式要临时收起所有面板，退出迷你后按原样恢复 */
let miniMemo = null;
function panelVisibility() {
  const v = {};
  for (const r of ['playlist', 'eq', 'lyric']) v[r] = !!(wins[r] && !wins[r].isDestroyed() && wins[r].isVisible());
  return v;
}
function echoPanels() {
  if (wins.main && !wins.main.isDestroyed()) {
    try { wins.main.webContents.send('panels:update', panelVisibility()); } catch (_e) { /* ignore */ }
  }
}
/** 皮肤模式下调整主窗尺寸（经典模式固定 322x146，皮肤按图片尺寸） */
ipcMain.handle('win:setMainSize', (e, w, h) => {
  const win = wins.main; if (!win || win.isDestroyed()) return;
  const W = Math.max(80, Math.round(w)), H = Math.max(24, Math.round(h));
  win.setMinimumSize(120, 60);
  win.setMaximumSize(2000, 2000);
  win.setContentSize(W, H);
  // 重新锁定最大最小到当前，避免用户拉伸变形
  win.setMinimumSize(W, H);
  win.setMaximumSize(W, H);
  windowSizes.main = { w: W, h: H };
});
ipcMain.handle('win:restoreMainSize', () => {
  const win = wins.main; if (!win || win.isDestroyed()) return;
  const d = WIN_DEFS.main;
  win.setMinimumSize(d.w, d.h);   win.setMaximumSize(d.w, d.h);
  win.setContentSize(d.w, d.h);
  windowSizes.main = { w: d.w, h: d.h };
});
/** 迷你/普通切换：迷你模式收起主窗与所有面板，退出后恢复 */
ipcMain.on('win:mini', (e, toMini) => {
  if (toMini) {
    miniMemo = panelVisibility();
    ['playlist', 'eq', 'lyric'].forEach((r) => { if (wins[r] && !wins[r].isDestroyed()) wins[r].hide(); });
    if (wins.main) wins.main.hide();
    if (wins.mini) { wins.mini.show(); wins.mini.focus(); }
  } else {
    if (wins.mini) wins.mini.hide();
    if (wins.main) { wins.main.show(); wins.main.focus(); }
    if (miniMemo) {
      ['playlist', 'eq', 'lyric'].forEach((r) => { if (miniMemo[r] && wins[r] && !wins[r].isDestroyed()) wins[r].show(); });
      miniMemo = null;
    }
  }
  saveLayout();
  echoPanels();
});

/* ==================== 跨窗口消息总线 ==================== */
ipcMain.on('bus:state', (e, payload) => {
  for (const role of Object.keys(wins)) {
    const w = wins[role];
    if (w && !w.isDestroyed() && w.webContents !== e.sender) {
      try { w.webContents.send('bus:state', payload); } catch (_e) { /* ignore */ }
    }
  }
});
ipcMain.on('bus:cmd', (e, payload) => {
  if (wins.main && !wins.main.isDestroyed() && wins.main.webContents !== e.sender) {
    try { wins.main.webContents.send('bus:cmd', payload); } catch (_e) { /* ignore */ }
  }
});
ipcMain.on('bus:requestState', (e) => {
  if (wins.main && !wins.main.isDestroyed() && wins.main.webContents !== e.sender) {
    try { wins.main.webContents.send('bus:requestState'); } catch (_e) { /* ignore */ }
  }
});

/* ---------- 原生右键菜单（皮肤模式下窗口很小，HTML 菜单会被窗口裁掉） ---------- */
function toAccel(key) {
  if (!key) return '';
  const map = { Ctrl: 'CommandOrControl', Cmd: 'CommandOrControl', '→': 'Right', '←': 'Left', '↑': 'Up', '↓': 'Down', Del: 'Delete', Esc: 'Escape' };
  return String(key).split('+').map((p) => map[p.trim()] || p.trim()).join('+');
}
ipcMain.handle('menu:popup', (e, model) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const build = (items) => (items || []).map((it) => {
    if (it.type === 'separator') return { type: 'separator' };
    const node = { label: it.label || '' };
    if (it.type === 'checkbox') { node.type = 'checkbox'; node.checked = !!it.checked; }
    if (it.key) { const a = toAccel(it.key); if (a) node.accelerator = a; }
    if (it.sub && it.sub.length) node.submenu = build(it.sub);
    else node.click = () => { try { e.sender.send('menu:pick', it.id); } catch (_err) { /* ignore */ } };
    return node;
  });
  /* 返回一个 Promise：菜单真正关闭时才 resolve。
     渲染进程靠它得知"菜单已关"，从而在此后短暂忽略鼠标按下，
     否则关闭菜单的那一下点击会落到窗口上，误触发窗口拖动。 */
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(true); } };
    try {
      const menu = Menu.buildFromTemplate(build(model));
      menu.popup({ window: win || undefined, callback: finish });
    } catch (_err) { finish(); return; }
    // 兜底：个别平台不回调，8 秒后放行，避免 Promise 永远悬着
    setTimeout(finish, 8000);
  });
});

/* ---------- 文件选择 ---------- */
/** 当前"可见的"父窗口：迷你模式下主窗被隐藏，对话框要挂在迷你窗上才看得见 */
function activeParent() {
  if (wins.main && !wins.main.isDestroyed() && wins.main.isVisible()) return wins.main;
  if (wins.mini && !wins.mini.isDestroyed() && wins.mini.isVisible()) return wins.mini;
  return null;
}
function askOpen(opts) {
  const parent = activeParent();
  return parent ? dialog.showOpenDialog(parent, opts) : dialog.showOpenDialog(opts);
}

/* ---------- 文件选择（自绘窗口，不再用原生 NSOpenPanel） ----------
   macOS 的 NSOpenPanel 每次展示要 1.5~2 秒，而且是同步调用，会把主进程事件循环
   整个冻住（所有窗口一起卡）。改成复用预热对话框窗口 + 主进程异步 readdir：
   出现时间降到几十毫秒，且不阻塞任何窗口。
   对外仍保持 dialog:openAudio / dialog:openFolder 返回 Promise<string[]>，
   渲染进程的 A.open() / A.openFolder() 完全不用改。 */
function openFilePicker(mode) {
  if (pendingFilePick) {
    if (dlgWin && !dlgWin.isDestroyed()) { dlgWin.show(); dlgWin.focus(); }
    return pendingFilePick.promise;
  }
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  pendingFilePick = { resolve, promise };
  const start = app.getPath('music') || app.getPath('home');
  openDialog('file', '', { fileMode: mode === 'folder' ? 'folder' : 'files', fileStart: start });
  return promise;
}
function finishFilePick(paths) {
  const p = pendingFilePick;
  if (!p) return;
  pendingFilePick = null;
  closeDialog();
  const showMain = dlgCtx.mainVisible;
  if (showMain && !groupMinimized && wins.main && !wins.main.isDestroyed()) { wins.main.show(); wins.main.focus(); }
  p.resolve(Array.isArray(paths) ? paths.filter((x) => typeof x === 'string').slice(0, 20000) : []);
}
ipcMain.on('file:pick', (_e, payload) => finishFilePick(payload && payload.paths));
ipcMain.handle('dialog:openAudio', () => openFilePicker('files'));
ipcMain.handle('dialog:openFolder', () => openFilePicker('folder'));

/* 自绘文件窗的目录内容：只列目录与音频文件，隐藏点文件；全程只读 */
const FILE_AUDIO_RE = new RegExp('\\.(' + AUDIO_EXT.join('|') + ')$', 'i');
function fileRoots() {
  const pairs = [
    ['家目录', app.getPath('home')],
    ['音乐', app.getPath('music')],
    ['桌面', app.getPath('desktop')],
    ['下载', app.getPath('downloads')],
    ['文稿', app.getPath('documents')],
  ];
  const out = pairs.filter(([, p]) => p && fs.existsSync(p)).map(([name, p]) => ({ name, path: p }));
  if (fs.existsSync('/Volumes')) out.push({ name: '外置磁盘', path: '/Volumes' });
  return out;
}
ipcMain.handle('fs:list', async (_e, dir) => {
  const home = app.getPath('home');
  let cwd = path.resolve(String(dir || home));
  if (!path.isAbsolute(cwd)) cwd = home;
  const base = { cwd, parent: path.dirname(cwd), home, roots: fileRoots() };
  try {
    const ents = await fs.promises.readdir(cwd, { withFileTypes: true });
    const entries = [];
    for (const e of ents) {
      if (e.name.startsWith('.')) continue;
      let isDir = e.isDirectory();
      if (e.isSymbolicLink()) {
        try { isDir = (await fs.promises.stat(path.join(cwd, e.name))).isDirectory(); } catch (_err) { continue; }
      }
      const audio = !isDir && FILE_AUDIO_RE.test(e.name);
      if (!isDir && !audio) continue;   // 非音频文件不显示，列表更干净
      entries.push({ name: e.name, path: path.join(cwd, e.name), dir: isDir, audio });
    }
    entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'zh-CN') : (a.dir ? -1 : 1)));
    return { ...base, entries };
  } catch (err) {
    return { ...base, entries: [], error: err && err.code === 'EACCES' ? '无权访问此目录' : '无法读取此目录' };
  }
});
// 手动指定歌词文件：名字和音频对不上时的兜底入口
ipcMain.handle('dialog:openLrc', async () => {
  const result = await askOpen({
    title: '选择歌词文件',
    filters: [{ name: '歌词文件', extensions: ['lrc', 'LRC', 'txt'] }, { name: '所有文件', extensions: ['*'] }],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const file = result.filePaths[0];
  const text = await readTextFile(file);
  if (text == null) return null;
  return { file, name: path.basename(file), text };
});

/* 保存列表：把某条播放列表导出成标准 M3U8（UTF-8），任何播放器都能再打开 */
ipcMain.handle('playlist:export', async (e, payload) => {
  const name = String((payload && payload.name) || '播放列表').replace(/[\\/:*?"<>|\r\n]/g, '_').trim().slice(0, 40) || '播放列表';
  const items = Array.isArray(payload && payload.items) ? payload.items : [];
  let filePath = process.env.TT_EXPORT_TO || '';
  if (!filePath) {
    const parent = BrowserWindow.fromWebContents(e.sender) || wins.main || activeParent();
    const opts = {
      title: '保存播放列表',
      defaultPath: path.join(app.getPath('music') || app.getPath('documents'), `${name}.m3u8`),
      filters: [{ name: 'M3U 播放列表', extensions: ['m3u8', 'm3u'] }],
    };
    const r = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    filePath = r.filePath;
  }
  const lines = ['#EXTM3U', `#PLAYLIST:${name}`];
  for (const it of items) {
    if (!it || typeof it.path !== 'string' || !it.path) continue;
    const label = [it.artist, it.title].filter(Boolean).join(' - ').replace(/[\r\n]/g, ' ');
    const m = /^(?:(\d+):)?(\d+):(\d+)$/.exec(String(it.duration || ''));
    const dur = m ? (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) : -1;
    lines.push(`#EXTINF:${dur},${label || path.basename(it.path)}`);
    lines.push(it.path);
  }
  try {
    await fs.promises.writeFile(filePath, lines.join('\n') + '\n', 'utf8');
    return { ok: true, path: filePath };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* ---------- 文件系统 ---------- */
ipcMain.handle('fs:readText', async (_e, filePath) => readTextFile(filePath));
ipcMain.handle('fs:listAudio', async (_e, folder) => {
  try {
    const names = await fs.promises.readdir(folder, { withFileTypes: true });
    return names.filter((e) => e.isFile() && AUDIO_EXT.includes(path.extname(e.name).slice(1).toLowerCase())).map((e) => path.join(folder, e.name));
  } catch (_e) { return []; }
});

/* ---------- 歌词查找 ----------
   只按 `${base}.lrc` 拼路径的年代已经不够了：
   · macOS 上扩展名可能写成 .LRC / .Lrc（大小写敏感，拼死路径就 miss）
   · "歌名 (Live).mp3" 配 "歌名(Live).lrc"（空格/全半角括号差异）
   · "歌名 - 歌手.mp3" 配 "歌名.lrc"（只取主干）
   所以改成扫同目录，按三级匹配挑最像的那个。 */
ipcMain.handle('lrc:find', async (_e, audioPath) => {
  try {
    if (!audioPath) return null;
    const dir = path.dirname(audioPath);
    const base = path.basename(audioPath, path.extname(audioPath));
    const want = lrcKey(base);
    const core = lrcCore(base);
    const files = await fs.promises.readdir(dir, { withFileTypes: true });
    const cands = files
      .filter((f) => f.isFile() && path.extname(f.name).toLowerCase() === '.lrc')
      .map((f) => {
        const stem = path.basename(f.name, path.extname(f.name));
        return { name: f.name, key: lrcKey(stem), core: lrcCore(stem) };
      });
    if (!cands.length) return null;

    let hit = cands.find((c) => c.key === want);
    if (!hit) hit = cands.find((c) => c.core && core && c.core === core);
    if (!hit) hit = cands.find((c) => c.key && want && (c.key.startsWith(want) || want.startsWith(c.key)));
    if (!hit) hit = cands.find((c) => c.core && core && (c.core.startsWith(core) || core.startsWith(c.core)));
    if (!hit) return null;

    const file = path.join(dir, hit.name);
    const text = await readTextFile(file);
    if (text == null) return null;
    return { file, name: hit.name, text };
  } catch (_e) { return null; }
});

/* ==================== 在线歌词匹配 ====================
   三个源互补，都是为了"本地没有 .lrc 时也能有词"：
   · lrclib.net —— 开放 API，免费无需 key；返回 syncedLyrics（LRC 原文）/ plainLyrics。
                   欧美日韩命中率最高，中文歌也有大量用户上传的同步词。
   · 网易云音乐 —— 非官方接口，中文曲库最全，lrc.lyric 带毫秒时间轴。
   · 酷我音乐 —— 非官方接口，老歌/民歌/戏曲的覆盖率比前两个高，且常有多版本
                 （Live、翻唱、纯音乐）；lrclist 直接给 {lineLyric, time(秒)}。
   请求一律走 net.fetch（Chromium 网络栈）：它会继承系统代理，而 node 自带的
   fetch 不走系统代理 —— 直连 lrclib 在国内经常超时，这是选 net 的关键原因。
*/
const LRC_UA = 'TTPlayerMac/1.0 (macOS; lyrics matcher)';
const ONLINE_TIMEOUT = 6500;   // 三个源并发，6.5s 还没回来就当这条源没有，别让用户干等
const ONLINE_SOURCES = ['lrclib', 'netease', 'kuwo'];

const https = require('https');
const http = require('http');

/** 纯 Node 的 GET（不压缩、限时、跟随一次跳转）；http/https 自动选模块 */
function nodeHttpGet(url, headers, timeout) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const go = (u, hop) => {
      let target;
      try { target = new URL(u); } catch (_e) { finish(null); return; }
      const mod = target.protocol === 'http:' ? http : https;
      const req = mod.request({
        hostname: target.hostname,
        path: target.pathname + target.search,
        method: 'GET',
        headers: { 'Accept-Encoding': 'identity', ...headers },
        timeout,
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hop > 0) {
          res.resume();
          go(new URL(res.headers.location, u).toString(), hop - 1);
          return;
        }
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { buf += d; });
        res.on('end', () => finish(res.statusCode === 200 ? buf : null));
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', () => finish(null));
      req.end();
    };
    go(url, 1);
  });
}

/* 双通道并发：Chromium 栈（继承系统代理）+ Node 直连（不受 TLS 重置影响）。
   实测 music.163.com 在 Chromium 栈下会直接 net::ERR_FAILED，lrclib 在国内直连
   常超时、走代理才稳 —— 两条路各治一半病。串行 fallback 会让失败那一半白等一个
   完整 timeout，所以并发抢第一个结果（见下方 firstValid 的校验规则）。 */

async function netFetchText(url, headers, timeout) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await net.fetch(url, { headers, signal: ctl.signal });
    if (!res.ok) return null;
    const t = await res.text();
    return t || null;
  } catch (_e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* 「谁先验证通过用谁」——和单纯的"谁先回用谁"差别很关键：
   酷我会按请求头/指纹判定来源合法性，同一个 URL，Chromium 栈拿到
   {"data":null,"msg":"音乐查询失败","status":301}（HTTP 200），Node 直连才拿到真歌词。
   firstOk 只看"先回"，会把这个合法的错误 JSON 当成结果，歌词就永远取不到。
   所以这里把解析函数一起传进去：解析不出/校验不过的通道当作没有，继续等另一条。 */
function firstValid(promises, parse) {
  return new Promise((resolve) => {
    let left = promises.length;
    let done = false;
    const end = (v) => { if (!done) { done = true; resolve(v); } };
    if (!left) { end(null); return; }
    promises.forEach((p) => {
      Promise.resolve(p).then((raw) => {
        left -= 1;
        let v = null;
        try { v = parse ? parse(raw) : raw; } catch (_e) { v = null; }
        if (v != null) end(v);
        else if (!left) end(null);
      }, () => {
        left -= 1;
        if (!left) end(null);
      });
    });
  });
}

/** 双通道并发 + 自定义解析器（伪 JSON 源用这个） */
async function httpParsed(url, headers, timeout, parse) {
  const h = { 'User-Agent': LRC_UA, Accept: 'application/json', ...headers };
  return firstValid([netFetchText(url, h, timeout), nodeHttpGet(url, h, timeout)], parse);
}

async function httpJson(url, headers = {}, timeout = ONLINE_TIMEOUT, validate) {
  return httpParsed(url, headers, timeout, (t) => {
    if (t == null) return null;
    let v;
    try { v = JSON.parse(t); } catch (_e) { return null; }
    if (!v) return null;
    return (validate && !validate(v)) ? null : v;
  });
}

/* 酷我搜索接口返回的不是标准 JSON：单引号包字符串（{'abslist':[{'NAME':'一剪梅'}]}）。
   直接 replace(/'/g,'"') 会被歌词名里的英文撇号搞坏，所以按字符扫描：
   字符串外遇到 ' 或 " → 开串并输出双引号；串内遇到 " → 转 \"；串内遇到 \' → 还原成 '。 */
function kuwoJson(text) {
  if (!text) return null;
  const s = String(text);
  let out = '';
  let q = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (q) {
      if (ch === '\\') {
        const nx = s[i + 1];
        if (nx === "'") { out += "'"; i += 1; }                // \' → '
        else if (nx === undefined) { out += '\\\\'; }
        else { out += '\\' + nx; i += 1; }
        continue;
      }
      if (ch === q) { out += '"'; q = ''; continue; }
      if (ch === '"') { out += '\\"'; continue; }
      if (ch === '\n' || ch === '\r') { out += ' '; continue; } // JSON 字符串里不能有裸换行
      out += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { q = ch; out += '"'; continue; }
    out += ch;
  }
  try { return JSON.parse(out); } catch (_e) { return null; }
}

/** 秒 → LRC 时间戳 [mm:ss.xx]（按厘秒进位，避免 59.999 变成 60.00） */
function lrcStamp(sec) {
  let cs = Math.round((Number(sec) || 0) * 100);
  if (cs < 0) cs = 0;
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const f = cs % 100;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(2, '0')}`;
}

/** "01. 歌名 - 歌手.flac" → { title, artist }；解析不出来时整段当歌名 */
function trackInfoOf(filePath) {
  const p = String(filePath || '');
  let base = path.basename(p, path.extname(p)).trim();
  base = base.replace(/^\s*\d{1,3}\s*[.\-_、)）]\s*/, '');       // 去 "01. " / "01 - " 轨道号
  const seg = base.split(/\s+[-–—]\s+/);
  if (seg.length >= 2) {
    return { title: seg[0].trim(), artist: seg.slice(1).join(' ').trim(), raw: base };
  }
  return { title: base, artist: '', raw: base };
}

/** 候选打分：歌名/歌手/时长三者加权，同步词额外加分 */
const NO_LYRIC_RE = /纯音乐|伴奏|卡拉\s*ok|instrumental|off\s*vocal|inst\.|\(inst\)|remix\s*版/i;
/* "翻唱/不是正主"标记：歌名带 (Cover 六小乐) 这种说明是别人翻唱的，既不能拿"六小乐"去加歌手分，也该降权 */
const LRC_COVER_RE = /cover|翻唱|翻自|致敬/i;
/* 伴奏 / DJ / 舞曲 / 串烧 / 电台故事这类"不是给听歌用"的版本，查询本身没点名就重罚 */
const LRC_VER_RE = /纯音乐|伴奏|卡拉\s*ok|instrumental|off\s*vocal|inst\.|remix|\bdj\b|舞曲|广场舞|探戈|吉特巴|恰恰|慢三|慢四|快三|快四|串烧|音乐故事|夜听|电台|教学|口琴|笛子|二胡|古筝|钢琴|吉他|8bit|lofi|sped\s*up|加速版|慢速版|女版|男版|烟嗓|童声|戏腔|抖音|热搜/i;

/* 歌手名拆词：多位歌手常写成 "王宇宙Leto、乔浚丞" / "罗文/甄妮" / "A & B"，
   整串比对永远对不上，拆开只要有交集就算对得上。
   返回 2 = 全等 / 1 = 包含 / 0 = 对不上 */
function artistScore(qa, na) {
  const split = (v) => String(v || '').split(/[、,，&＆/／+;；|·・]+|\s+(?:feat|ft)\.?\s+/i)
    .map((x) => lrcKey(x)).filter(Boolean);
  const A = split(qa), B = split(na);
  if (!A.length || !B.length) return 0;
  let best = 0;
  for (const a of A) {
    for (const b of B) {
      if (a === b) return 2;
      if (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))) best = 1;
    }
  }
  return best;
}

function scoreCandidate(c, q) {
  const cTitle = String(c.title || '');
  const nt = lrcKey(cTitle), na = lrcKey(c.artist || '');
  const qt = lrcKey(q.title || ''), qa = lrcKey(q.artist || '');
  const nc = lrcCore(cTitle), qc = lrcCore(q.title || '');
  let s = 0;
  /* 歌名先过关：完全同名 / 同名只是括注不同 / 互相包含。
     对不上直接 0 分 —— 以前标题毫不相干、只要歌手名恰好出现在标题的 "(Cover 某人)" 里，
     再叠上时长接近就能凑到 1.1 分以上，糊一段别的歌的词上去。 */
  if (qt) {
    if (nt && nt === qt) s += 1.0;
    else if (nc && qc && nc === qc) s += 0.85;
    else if (nt && (nt.includes(qt) || qt.includes(nt))) s += 0.55;
    else if (nc && qc && (nc.includes(qc) || qc.includes(nc))) s += 0.4;
    else if (na && na === qt) s += 0.7;                        // 文件名把歌手写前面
    else return 0;
  }
  const isCover = LRC_COVER_RE.test(cTitle);
  if (qa) {
    if (artistScore(q.artist, c.artist) >= 2) s += 0.7;
    else if (artistScore(q.artist, c.artist) === 1) s += 0.7;
    else if (!isCover && nt && nt.includes(qa)) s += 0.45;     // 同名合集里标题带歌手名；"(Cover 六小乐)" 不算
  }
  if (q.duration > 0 && c.duration > 0) {
    const d = Math.abs(c.duration - q.duration);
    if (d <= 2) s += 0.9; else if (d <= 5) s += 0.5; else if (d <= 12) s += 0.15; else s -= 0.6;
  }
  if (c.synced) s += 0.35;
  // 翻唱版：不是原唱，降一档让正主/原版排前面；查询本身就要翻唱时不罚
  if (isCover && !LRC_COVER_RE.test(String(q.title || ''))) s -= 0.25;
  // 伴奏 / 纯音乐 / DJ 舞曲版基本没词或不对味，重罚挤到后面
  if (LRC_VER_RE.test(cTitle) && !LRC_VER_RE.test(String(q.title || ''))) s -= 0.45;
  return Math.round(s * 100) / 100;
}

/* search 结果里 lrclib 已经把全文带回来了，别为同一条再发一次 /api/get */
const lrcPrefetch = new Map();
function prefetchKey(source, id) { return `${source}:${id}`; }

async function searchLrclib(q) {
  const params = new URLSearchParams();
  if (q.title) params.set('track_name', q.title);
  if (q.artist) params.set('artist_name', q.artist);
  let arr = params.toString() ? await httpJson('https://lrclib.net/api/search?' + params.toString()) : null;
  // 结构搜不到再退回全文搜：中文歌在 lrclib 里 artist 常写成拼音/英文，结构条件反而把结果框死
  if (!Array.isArray(arr) || !arr.length) {
    const kw = `${q.title} ${q.artist}`.trim();
    if (kw) arr = await httpJson('https://lrclib.net/api/search?' + new URLSearchParams({ q: kw }).toString());
  }
  // 带 (合唱团版)/(Live) 这类括注时整名搜不到，退回"去括注的主干名"再试一次
  if (!Array.isArray(arr) || !arr.length) {
    const core = coreTitle(q.title);
    if (core && core !== q.title) {
      const p2 = new URLSearchParams();
      p2.set('track_name', core);
      if (q.artist) p2.set('artist_name', q.artist);
      arr = await httpJson('https://lrclib.net/api/search?' + p2.toString());
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 20).map((x) => {
    const text = x.syncedLyrics || x.plainLyrics || '';
    if (text) lrcPrefetch.set(prefetchKey('lrclib', String(x.id)), text);
    return {
      source: 'lrclib',
      id: String(x.id || ''),
      title: x.trackName || '',
      artist: x.artistName || '',
      album: x.albumName || '',
      duration: Math.round(x.duration || 0),
      synced: !!(x.syncedLyrics && x.syncedLyrics.length),
    };
  }).filter((h) => h.id);
}

async function searchNetease(q) {
  const title = String(q.title || '').trim();
  if (!title) return [];
  /* 三个词一起搜：整名、只搜歌名、去括注主干 + 歌手。
     以前只搜"歌名 歌手"、limit 8 —— 新歌翻唱多，接口只回 8 条 "(Cover 某人)" 搬运版，
     真正的合唱团版/原版全被挤在后面搜不到。 */
  const core = coreTitle(title);
  const kws = [...new Set([
    `${title} ${q.artist || ''}`.trim(),
    title,
    core && core !== title ? `${core} ${q.artist || ''}`.trim() : '',
  ].filter(Boolean))];
  const lists = await Promise.all(kws.map((kw) => httpJson('https://music.163.com/api/search/get?' + new URLSearchParams({
    s: kw, type: '1', limit: '20', offset: '0',
  }), { Referer: 'https://music.163.com/' }).catch(() => null)));
  const uniq = new Map();
  for (const j of lists) {
    for (const x of ((j && j.result && j.result.songs) || [])) {
      if (x && x.id && !uniq.has(String(x.id))) uniq.set(String(x.id), x);
    }
  }
  const songs = [...uniq.values()];
  return songs.map((x) => ({
    source: 'netease',
    id: String(x.id),
    title: x.name || '',
    artist: (x.artists || x.ar || []).map((a) => a.name).filter(Boolean).join('、'),
    album: (x.album || x.al || {}).name || '',
    duration: Math.round((x.duration || 0) / 1000),
    synced: true,     // 网易云基本都带时间轴，取到词再验证
  })).filter((h) => h.id && h.title);
}

/* 酷我：老接口 search.kuwo.cn 无需 token（www.kuwo.cn/api/www 那套要 kw_token+csrf，
   随时会被封），返回伪 JSON。MUSICRID 形如 'MUSIC_489380278'，取数字部分当 id。 */
async function searchKuwo(q) {
  const title = String(q.title || '').trim();
  if (!title) return [];
  const core = coreTitle(title);
  const kws = [...new Set([
    `${title} ${q.artist || ''}`.trim(),
    core && core !== title ? `${core} ${q.artist || ''}`.trim() : '',
  ].filter(Boolean))];
  const lists = await Promise.all(kws.map((kw) => {
    const url = 'https://search.kuwo.cn/r.s?' + new URLSearchParams({
      all: kw, ft: 'music', itemset: 'web_2013', client: 'kt',
      pn: '0', rn: '12', rformat: 'json', encoding: 'utf8',
    }).toString();
    return httpParsed(url, { Accept: '*/*' }, ONLINE_TIMEOUT, (t) => {
      const v = kuwoJson(t);
      return (v && Array.isArray(v.abslist) && v.abslist.length) ? v : null;
    }).catch(() => null);
  }));
  const uniq = new Map();
  for (const raw of lists) {
    for (const x of ((raw && raw.abslist) || [])) {
      const rid = String(x.MUSICRID || x.DC_TARGETID || '').replace(/^MUSIC_/, '');
      if (rid && !uniq.has(rid)) uniq.set(rid, x);
    }
  }
  const arr = [...uniq.values()];
  return arr.map((x) => {
    const rid = String(x.MUSICRID || x.DC_TARGETID || '').replace(/^MUSIC_/, '');
    return {
      source: 'kuwo',
      id: rid,
      title: String(x.NAME || x.SONGNAME || '').replace(/&nbsp;/g, ' ').trim(),
      artist: String(x.ARTIST || '').replace(/&nbsp;/g, ' ').trim(),
      album: String(x.ALBUM || '').trim(),
      duration: Math.round(Number(x.DURATION) || 0),
      synced: true,     // 酷我 lrclist 基本都带 time，取到词再验证
    };
  }).filter((h) => /^\d+$/.test(h.id) && h.title);
}

/* 繁体 → 简体：在线歌词里常遇到繁体上传（同一首歌有的源只有繁体词），
   用系统 ICU 导出的单字映射表（assets/t2s.txt，见 .workbuddy/tools/make-t2s.swift）转一遍，
   让界面里统一显示简体。只作用于在线取回的词，用户本地 .lrc 原样不动。 */
let t2sMap = null;
function toSimp(text) {
  if (!text || typeof text !== 'string') return text || '';
  if (!t2sMap) {
    t2sMap = new Map();
    try {
      // 必须按码点切：表里夹着扩展区汉字（代理对），用字符串下标 i+=2 会错位成乱码
      const chars = Array.from(fs.readFileSync(path.join(__dirname, 'assets', 't2s.txt'), 'utf8'));
      for (let i = 0; i + 1 < chars.length; i += 2) t2sMap.set(chars[i], chars[i + 1]);
    } catch (_e) { /* 映射表缺失就原样返回 */ }
  }
  if (!t2sMap.size) return text;
  let out = '';
  for (const ch of text) out += t2sMap.get(ch) || ch;
  return out;
}

/* 取回来的正文得真有词：有些版本只传了一行"未经许可，不得翻唱或使用"，
   或者只有作词/作曲名单 —— 以前只要 text 非空就 ok，结果把这一行当成整首歌词应用出去，
   也让自动匹配误以为"这条有词"而不再往下试。这里至少要有 2 行真正的内容。 */
function lyricHasContent(text) {
  const META = /^\s*(作词|作曲|编曲|词曲|词|曲|制作人|制作|监制|混音|母带|录音|和声|配唱|吉他|贝斯|鼓|出品|发行|演唱|封面|企划|统筹|宣发|营销|推广|视觉|版权|后期|OP|SP)\s*[:：]/i;
  const lines = String(text || '').split(/\r?\n/)
    .map((l) => l.replace(/\[[^\]]*\]/g, ' ').replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, ' ').trim())
    .filter(Boolean)
    .filter((t) => !META.test(t) && !/^【?未经.*(许可|授权)/.test(t));
  return lines.length >= 2;
}

async function fetchOnlineText(source, id) {
  const key = prefetchKey(source, id);
  const cached = lrcPrefetch.get(key);
  if (cached) return cached;
  let text = '';
  if (source === 'netease') {
    const j = await httpJson(`https://music.163.com/api/song/lyric?id=${encodeURIComponent(id)}&lv=1&kv=1&tv=-1`,
      { Referer: 'https://music.163.com/' });
    text = (j && j.lrc && j.lrc.lyric) || '';
    // 没时间轴的纯文本歌词（老歌常见）放 tlyric/lrc 之外，直接丢弃意义不大，这里保留原文
  } else if (source === 'kuwo') {
    // 移动端接口最稳：返回 data.lrclist = [{ lineLyric, time }]，time 是秒（浮点）
    // 必须校验 data.lrclist —— Chromium 栈拿到的是 status:301 的空壳，见 firstValid 注释
    const j = await httpJson(`https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(id)}`,
      { Referer: 'https://m.kuwo.cn/' }, ONLINE_TIMEOUT,
      (v) => !!(v.data && Array.isArray(v.data.lrclist) && v.data.lrclist.length));
    const list = (j && j.data && j.data.lrclist) || [];
    text = list.map((x) => {
      const t = Number(x.time);
      const line = String(x.lineLyric || '').replace(/\r/g, '');
      if (!isFinite(t) || t < 0) return '';
      return `[${lrcStamp(t)}]${line}`;
    }).filter(Boolean).join('\n');
  } else {
    const j = await httpJson('https://lrclib.net/api/get/' + encodeURIComponent(id));
    text = (j && (j.syncedLyrics || j.plainLyrics)) || '';
  }
  if (text) lrcPrefetch.set(key, text);
  return text;
}

/* ==================== 歌曲封面（公开接口）
   歌词窗里的"老唱片"要一张封面贴在轴心。曲库里能白嫖且稳定的只有两个：
     · iTunes Search API —— 无需 key，中文歌命中率意外地高，artworkUrl100 换成 600x600 就是大图
     · 网易云 search + song/detail —— 中文曲库最准（picUrl 加 ?param=600y600 取大图）
   抓到的图既走 Chromium 栈也走 Node 直连（和歌词同一套双通道思路），谁先给出合法
   图片字节就用谁；结果落盘缓存，换回同一首不再联网。 */

function nodeHttpGetBuffer(url, headers, timeout) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const go = (u, hop) => {
      let target;
      try { target = new URL(u); } catch (_e) { finish(null); return; }
      const mod = target.protocol === 'http:' ? http : https;
      const req = mod.request({
        hostname: target.hostname,
        path: target.pathname + target.search,
        method: 'GET',
        headers: { 'Accept': 'image/*,*/*', 'Accept-Encoding': 'identity', ...headers },
        timeout,
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hop > 0) {
          res.resume();
          go(new URL(res.headers.location, u).toString(), hop - 1);
          return;
        }
        if (res.statusCode !== 200) { res.resume(); finish(null); return; }
        const chunks = [];
        let size = 0;
        res.on('data', (d) => {
          size += d.length;
          if (size > 8 * 1024 * 1024) { req.destroy(); finish(null); return; }   // 封面不该有 8MB
          chunks.push(d);
        });
        res.on('end', () => finish(Buffer.concat(chunks)));
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', () => finish(null));
      req.end();
    };
    go(url, 2);
  });
}

/** 图片字节 → data URL（校验文件头，避免把 404 页面当封面贴上去） */
function imageBytesToDataUrl(buf) {
  if (!buf || !buf.length || buf.length < 512) return null;
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const jpg = b[0] === 0xFF && b[1] === 0xD8;
  const png = b[0] === 0x89 && b[1] === 0x50;
  if (!jpg && !png) return null;
  return 'data:' + (png ? 'image/png' : 'image/jpeg') + ';base64,' + b.toString('base64');
}

async function fetchImageDataUrl(url) {
  const viaChromium = (async () => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ONLINE_TIMEOUT);
    try {
      const res = await net.fetch(url, { signal: ctl.signal });
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    } catch (_e) { return null; } finally { clearTimeout(timer); }
  })();
  const viaNode = nodeHttpGetBuffer(url, {}, ONLINE_TIMEOUT);
  return firstValid([viaChromium, viaNode], imageBytesToDataUrl);
}

/* 搜索用的"干净歌名"：把 (搞笑版)〔Live〕[伴奏] 这类后缀整段砍掉。
   文件标签里带版本注解时，直接拿全名去搜专辑是搜不到的 ——
   "稻香(搞笑版) 周杰伦" 在酷我一条专辑都没有，"稻香 周杰伦" 才命中《魔杰座》。 */
function coreTitle(v) {
  return String(v || '')
    .replace(/[([（【〔].*?[)\]）】〕]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* 歌名/歌手的归一化：去括号注释、去标点空格。搜索接口给的是"稻香 (Live)"这种，
   直接比字符串永远对不上。 */
function normName(v) {
  return String(v || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[(\[（【].*?[)\]）】]/g, '')
    // 顿号/逗号/＆ 也要去掉：酷我专辑作者写 "王宇宙Leto&乔浚丞"，文件名是 "王宇宙Leto、乔浚丞"，
    // 以前这两个符号不归一，整串比不中，专辑直接被 continue 跳过
    .replace(/[\s\-–—_.,!?'"·:：;；/\\、，,&＆+]/g, '')
    .replace(/(feat|ft|remix|live|demo|伴奏|纯音乐|翻唱|cover).*$/, '');
}
/* 搜索词里的主歌手：多位歌手只取第一位（"罗文、甄妮" → "罗文"），
   整串带进搜索接口反而搜不到原版专辑/单曲 */
function mainArtist(a) {
  const s = String(a || '').trim();
  if (!s) return '';
  const first = s.split(/[、,，&＆/／+;；]/)[0].trim();
  return first || s;
}

/* 给候选结果打分。**以前是 .find(有图就行)，第一个结果就拿来用** —— iTunes 没有《稻香》，
   返回的是"屋頂 / 伦"，于是贴上去一张完全不相关的封面（那张图正好是倒着的）。
   现在歌名对不上直接 0 分，宁可没有封面，也不贴错人。 */
function coverScore(qTitle, qArtist, rTitle, rArtist) {
  const t = normName(qTitle), rt = normName(rTitle);
  if (!t || !rt) return 0;
  let sc;
  if (t === rt) sc = 60;
  else if (rt.includes(t) || t.includes(rt)) sc = 30;
  else return 0;
  // 歌手含多位（"王宇宙Leto、乔浚丞" vs "王宇宙Leto/乔浚丞"）时整串永远不相等，按分词比对
  if (String(qArtist || '').trim() && String(rArtist || '').trim()) {
    const as = artistScore(qArtist, rArtist);
    if (as === 2) sc += 25;
    else if (as === 1) sc += 18;
    else sc -= 25;
  }
  return sc;
}

/* 一眼就能看出"不是原版专辑"的词。命中就重罚，不许它顶掉正主。
   注意：只有歌名本身没带这些词时才罚 —— 《稻香 (Live)》这种是真的现场版。 */
const COVER_JUNK = /(伴奏|纯音乐|翻唱|cover|remix|dj|抖音|铃声|片段|demo|instrumental|karaoke|授权|串烧|合集|钢琴|吉他|古筝|童声|8bit|lofi|sped\s*up|慢速|加速|女声|男声|片段)/i;

/* 酷我专辑搜索：search.kuwo.cn 老接口不用 token，返回伪 JSON（kuwoJson 转）。
   结果里 pic 形如 "300/s3s27/13/1815792074.jpg"，把首段尺寸换成 500 就是大图。
   —— 中文曲库比 iTunes/网易云全得多（周杰伦的歌网易云没有原版，只有翻唱）。 */
async function kuwoAlbumList(q) {
  const kw = `${q.title || ''} ${q.artistMain || q.artist || ''}`.trim();
  if (!kw) return [];
  const raw = await httpParsed('https://search.kuwo.cn/r.s?' + new URLSearchParams({
    all: kw, ft: 'album', itemset: 'web_2013', client: 'kt',
    pn: '0', rn: '12', rformat: 'json', encoding: 'utf8',
  }).toString(), { Accept: '*/*' }, ONLINE_TIMEOUT, (t) => {
    const v = kuwoJson(t);
    return (v && Array.isArray(v.albumlist) && v.albumlist.length) ? v : null;
  });
  return ((raw && raw.albumlist) || []).map((x) => ({
    id: String(x.albumid || x.id || ''),
    name: String(x.name || '').replace(/&nbsp;/g, ' ').trim(),
    artist: String(x.artist || '').replace(/&nbsp;/g, ' ').trim(),
    pic: String(x.pic || '').trim(),
  })).filter((x) => x.pic && x.name && x.id);
}

const kwoSongsCache = new Map();

/* 专辑曲目表：stype=albuminfo 连 token 都不要，返回 musiclist。
   这才是"这张专辑到底有没有这首歌"的判据 —— 只靠专辑名猜会翻车：
   《晴天》在《叶惠美》里，专辑名跟歌名一点关系都没有。 */
async function kuwoAlbumSongs(id) {
  const k = 'songs:' + id;
  if (kwoSongsCache.has(k)) return kwoSongsCache.get(k);
  const raw = await httpParsed('https://search.kuwo.cn/r.s?' + new URLSearchParams({
    stype: 'albuminfo', albumid: id, pn: '0', rn: '80',
    rformat: 'json', encoding: 'utf8', client: 'kt',
  }).toString(), { Accept: '*/*' }, ONLINE_TIMEOUT, (t) => {
    const v = kuwoJson(t);
    return (v && Array.isArray(v.musiclist)) ? v : null;
  });
  const names = ((raw && raw.musiclist) || [])
    .map((x) => String(x.NAME || x.SONGNAME || x.name || '').replace(/&nbsp;/g, ' ').trim())
    .filter(Boolean);
  kwoSongsCache.set(k, names);
  return names;
}

/** 酷我专辑封面：先按歌手+专辑名排队，再用专辑曲目表确认这首歌真在里头 */
async function findKuwoCover(q) {
  const albums = await kuwoAlbumList(q);
  if (!albums.length) return null;
  const qt = normName(q.title);
  const titleJunk = COVER_JUNK.test(q.title || '');
  const cand = [];
  for (const a of albums) {
    const nn = normName(a.name);
    let sc;
    if (String(q.artist || '').trim() && String(a.artist || '').trim()) {
      const as = artistScore(q.artist, a.artist);
      if (as === 2) sc = 50;
      else if (as === 1) sc = 34;
      else continue;                       // 歌手都不对，这版封面跟这首歌没关系
    } else if (qt) sc = 20;                 // 没给歌手只能靠歌名，门槛更高
    else continue;
    const nameHit = !!(qt && nn && (nn.includes(qt) || qt.includes(nn)));
    if (nameHit) sc += 12;
    const junk = COVER_JUNK.test(a.name) && !titleJunk;
    if (junk) sc -= 40;
    if (junk && nameHit) continue;          // 「稻香 (Remix摇滚版)」这种同名翻唱专辑，别当正主
    cand.push({ sc, nameHit, a });
  }
  if (!cand.length) return null;
  cand.sort((x, y) => y.sc - x.sc);
  let pick = null;
  for (const c of cand.slice(0, 4)) {
    if (c.nameHit && c.sc >= 62) { pick = c; break; }   // 同名专辑（单曲/EP），直接算命中
    if (!qt) { pick = c; break; }
    const songs = await kuwoAlbumSongs(c.a.id);
    if (songs.some((n) => normName(n) === qt)) { pick = c; break; }
  }
  if (!pick) pick = cand[0];                            // 都对不上就退到最像的那张
  if (pick.sc < 42) return null;
  const rel = pick.a.pic.replace(/^\d+\//, '');
  return { url: `https://img1.kuwo.cn/star/albumcover/500/${rel}`, source: 'kuwo', album: pick.a.name || '' };
}

/** 三个源里找一个封面地址：酷我专辑 → 网易云单曲 → iTunes；都对不上就返回 null */
async function findCoverUrl(q) {
  const title = coreTitle(q.title) || String(q.title || '').trim();
  const artist = String(q.artist || '').trim();
  const artistMain = mainArtist(artist);
  const term = `${title} ${artistMain}`.trim();
  if (!term) return null;
  q = { title, artist, artistMain };

  const kuwo = await findKuwoCover(q);
  if (kuwo) return kuwo;

  const ns = await httpJson('https://music.163.com/api/search/get?' + new URLSearchParams({
    s: term, type: '1', limit: '10', offset: '0',
  }).toString(), { Referer: 'https://music.163.com/' });
  const songs = ((ns && ns.result && ns.result.songs) || []).filter((x) => x && x.id);
  let pick = null;
  for (const so of songs) {
    const ar = (so.artists && so.artists.map((x) => x.name).join(' ')) || (so.album && so.album.artist && so.album.artist.name) || '';
    const sc = coverScore(q.title, q.artist, so.name, ar);
    if (sc >= 55 && (!pick || sc > pick.sc)) pick = { sc, id: so.id };
  }
  if (pick) {
    const d = await httpJson('https://music.163.com/api/song/detail?ids=[' + pick.id + ']',
      { Referer: 'https://music.163.com/' });
    const al = d && d.songs && d.songs[0] && d.songs[0].album;
    const pic = al && al.picUrl;
    if (pic) return { url: pic + '?param=600y600', source: 'netease', album: (al && al.name) || '' };
  }

  const it = await httpJson('https://itunes.apple.com/search?' + new URLSearchParams({
    term, media: 'music', entity: 'song', limit: '8', country: 'cn',
  }).toString(), {}, ONLINE_TIMEOUT, (v) => !!(v && Array.isArray(v.results) && v.results.length));
  const hits = (it && it.results || []).filter((x) => x && x.artworkUrl100);
  let best = null;
  for (const h of hits) {
    const sc = coverScore(q.title, q.artist, h.trackName, h.artistName);
    if (sc >= 55 && (!best || sc > best.sc)) best = { sc, h };
  }
  if (best) {
    return {
      url: String(best.h.artworkUrl100).replace(/\/\d+x\d+bb\./, '/600x600bb.'),
      source: 'itunes', album: String(best.h.collectionName || '').trim(),
    };
  }
  return null;
}

const COVER_DIR = path.join(app.getPath('userData'), 'covers');
const coverMem = new Map();          // key → data URL
let coverState = { key: '', url: '', title: '', artist: '', source: '', album: '' };

/* 缓存 key 里带上版本号：改了匹配规则就把 v2 带进去，老缓存（错图）自然失效，
   不用让用户手动删 userData/covers */
const COVER_VER = 'v3';
function coverKeyOf(title, artist) {
  return crypto.createHash('sha1').update(`${COVER_VER}\u0000${title}\u0000${artist}`).digest('hex').slice(0, 20);
}
function readCoverDisk(key) {
  try {
    const b64 = fs.readFileSync(path.join(COVER_DIR, key + '.b64'), 'utf8');
    if (!b64 || b64.length < 256) return null;
    const url = Buffer.from(b64, 'base64').toString('utf8');
    return /^data:image\//.test(url) ? url : null;
  } catch (_e) { return null; }
}
function writeCoverDisk(key, url) {
  try {
    fs.mkdirSync(COVER_DIR, { recursive: true });
    const b64 = Buffer.from(url, 'utf8').toString('base64');
    fs.writeFileSync(path.join(COVER_DIR, key + '.b64'), b64);
  } catch (_e) { /* ignore */ }
}
/* 封面旁边那份小元信息：只存专辑名（歌词秀要显示"歌手 · 专辑"）。
   图本身是 data URL 落盘的，单独放个 json，缓存命中时专辑名才不至于丢。 */
function readCoverMeta(key) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(COVER_DIR, key + '.json'), 'utf8'));
    return { album: String((m && m.album) || '').slice(0, 120) };
  } catch (_e) { return { album: '' }; }
}
function writeCoverMeta(key, meta) {
  try {
    fs.mkdirSync(COVER_DIR, { recursive: true });
    fs.writeFileSync(path.join(COVER_DIR, key + '.json'), JSON.stringify({ album: String((meta && meta.album) || '').slice(0, 120) }));
  } catch (_e) { /* ignore */ }
}
function broadcastCover() {
  for (const role of Object.keys(wins)) {
    const w = wins[role];
    if (w && !w.isDestroyed()) { try { w.webContents.send('bus:cover', coverState); } catch (_e) { /* ignore */ } }
  }
}

ipcMain.handle('cover:get', () => coverState);
ipcMain.handle('cover:fetch', async (_e, req) => {
  const title = String((req && req.title) || '').slice(0, 200).trim();
  const artist = String((req && req.artist) || '').slice(0, 200).trim();
  if (!title) { coverState = { key: '', url: '', title: '', artist: '', source: '', album: '' }; broadcastCover(); return coverState; }
  const key = coverKeyOf(title, artist);
  if (coverState.key === key) return coverState;            // 同一首已经处理过，别重复联网
  coverState = { key, url: '', title, artist, source: 'pending', album: '' };
  broadcastCover();
  let url = coverMem.get(key) || readCoverDisk(key);
  let source = url ? 'cache' : '';
  let album = url ? readCoverMeta(key).album : '';
  if (!url) {
    const found = await findCoverUrl({ title, artist });
    if (found) {
      url = await fetchImageDataUrl(found.url);
      source = found.source;
      album = found.album || '';
    }
    if (url) { coverMem.set(key, url); writeCoverDisk(key, url); writeCoverMeta(key, { album }); }
  }
  // 请求期间又切歌了：结果照样缓存（下次能命中），但不要污染当前状态
  if (coverState.key !== key) return coverState;
  coverState = { key, url: url || '', title, artist, source: url ? source : '', album: url ? (album || '') : '' };
  broadcastCover();
  return coverState;
});

const WAVE_IDS = ['off', 'bars', 'scope', 'leds', 'ripple', 'stars'];
const WAVE_COLOR_IDS = ['cyan', 'amber', 'magenta', 'emerald', 'lava', 'violet'];
// 歌词配色方案（色值在 styles.css 的 html[data-lrc="..."]，这里只要认得住 id）
const LRC_THEME_IDS = ['night', 'midnight', 'paper', 'ink', 'bamboo', 'neon'];

function lrcCachePath(seed, source, id) {
  const h = crypto.createHash('md5').update(`${seed}|${source}|${id}`).digest('hex').slice(0, 16);
  const dir = path.join(app.getPath('userData'), 'lrc-cache');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_e) { /* ignore */ }
  return path.join(dir, h + '.lrc');
}

/** 搜索：三个源并行，合并去重后按分数排序 */
ipcMain.handle('lrc:online', async (_e, req) => {
  const r = req || {};
  const base = r.path ? trackInfoOf(r.path) : { title: '', artist: '' };
  const query = {
    title: String(r.title || base.title || '').trim(),
    artist: String(r.artist || base.artist || '').trim(),
    duration: Number(r.duration) > 0 ? Number(r.duration) : 0,
  };
  if (!query.title) return { query, hits: [] };

  const [a, b, c] = await Promise.all([
    searchLrclib(query).catch(() => []),
    searchNetease(query).catch(() => []),
    searchKuwo(query).catch(() => []),
  ]);
  const seen = new Set();
  const dupKey = new Set();      // lrclib 常把同一条歌词重复上传三四遍：同源+同名+同歌手+同时长只留一条
  const hits = [];
  for (const h of [...a, ...b, ...c]) {
    const k = `${h.source}:${h.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const dk = `${h.source}|${lrcKey(h.title)}|${lrcKey(h.artist)}|${h.duration}`;
    if (dupKey.has(dk)) continue;
    dupKey.add(dk);
    hits.push({ ...h, score: scoreCandidate(h, query) });
  }
  // 每个源各取前 6 条再交错：lrclib 常有同一首歌的十几个重复版本，
  // 单纯全局排序会把其它源整个挤掉，用户就看不到"三个源"了。
  const perSrc = {};
  for (const src of ONLINE_SOURCES) {
    perSrc[src] = hits.filter((h) => h.source === src)
      .sort((x, y) => (y.score - x.score) || (Number(y.synced) - Number(x.synced)))
      .slice(0, 6);
  }
  const quota = 18;
  const mixed = ONLINE_SOURCES.flatMap((src) => perSrc[src] || []);
  // 某一源不足 6 条时，用剩下的高分候选补齐
  if (mixed.length < quota) {
    const rest = hits.filter((h) => !mixed.includes(h)).sort((x, y) => y.score - x.score);
    mixed.push(...rest.slice(0, quota - mixed.length));
  }
  // 最终仍按分数降序；同分看是否同步，再看时长差（最接近整轨的排前面）
  mixed.sort((x, y) => (y.score - x.score)
    || (Number(y.synced) - Number(x.synced))
    || (Math.abs(x.duration - query.duration) - Math.abs(y.duration - query.duration)));
  return { query, hits: mixed };
});

/** 取某一条候选的歌词正文，顺手写进缓存目录（下次直接用本地文件，不再联网） */
ipcMain.handle('lrc:onlineGet', async (_e, req) => {
  const r = req || {};
  const source = String(r.source || '');
  const id = String(r.id || '');
  if (!id || !ONLINE_SOURCES.includes(source)) return { ok: false, reason: 'bad-request' };
  const rawText = await fetchOnlineText(source, id);
  if (!rawText || !rawText.trim() || !lyricHasContent(rawText)) return { ok: false, reason: 'empty' };
  const text = toSimp(rawText);
  const file = lrcCachePath(String(r.path || id), source, id);
  try { fs.writeFileSync(file, text, 'utf8'); } catch (_e) { /* 缓存写失败不影响本次使用 */ }
  return {
    ok: true, text, file, source,
    title: String(r.title || ''), artist: String(r.artist || ''),
    synced: !!(r.synced),
  };
});

/* 候选列表窗：独立 BrowserWindow（kind=lyric），和皮肤/关于窗同一套机制 */
ipcMain.handle('lrc:openPicker', (_e, req) => {
  const r = req || {};
  lrcPickReq = {
    path: String(r.path || ''),
    duration: Number(r.duration) || 0,
    title: String(r.title || ''),
    artist: String(r.artist || ''),
  };
  return openDialog('lyric');
});
/* 候选窗里点了一条：关窗，把结果交给主窗应用（换词逻辑只在主窗里） */
ipcMain.on('lrc:use', (_e, item) => {
  closeDialog();
  if (wins.main && !wins.main.isDestroyed()) {
    try { wins.main.webContents.send('bus:cmd', { type: 'lrcUse', item }); } catch (_x) { /* ignore */ }
  }
});

/* ==================== 皮肤系统（保留） ==================== */
function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); }
function safeName(n) { return String(n).replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '_').slice(0, 80); }
function readSkinMeta(file) {
  try {
    const z = openSkinZip(file);
    if (!z) return null;
    const xmlEntry = z.entries.find((e) => isSkinXmlName(e.name));
    if (!xmlEntry) return null;
    const data = zipReadEntry(z.buf, xmlEntry);
    if (!data) return null;
    const xml = decodeSkinXml(data);
    const name = (xml.match(/name="([^"]*)"/) || [])[1] || path.basename(file, path.extname(file));
    const author = (xml.match(/author="([^"]*)"/) || [])[1] || '';
    const transparent = (xml.match(/transparent_color="([^"]*)"/) || [])[1] || '#ff00ff';
    return { name, author, transparent };
  } catch (_e) { return null; }
}
function listSkinEntries() {
  ensureDir(BUILTIN_SKINS_DIR); ensureDir(SKIN_CACHE_DIR);
  const out = [], seen = new Set();
  const collect = (dir, source) => {
    let files = []; try { files = fs.readdirSync(dir); } catch (_e) { return; }
    for (const f of files) {
      if (!/\.(skn|zip)$/i.test(f)) continue;
      const full = path.join(dir, f);
      try { if (!fs.statSync(full).isFile()) continue; } catch (_e) { continue; }
      /* 去重只在"同一来源"内部按文件名做。
         早先是全库按文件名去重，用户导入一款与内置同名的皮肤（皮肤包文件名普遍是
         "031 iTunes Eternal white.skn" 这种，和内置完全一样）时，导入的那份会被内置顶掉，
         列表里一条都不多——看起来就是"导入成功但没出现在列表里"。 */
      const legacyKey = crypto.createHash('md5').update(f).digest('hex');
      const key = source === 'imported' ? crypto.createHash('md5').update('imported:' + f.toLowerCase()).digest('hex') : legacyKey;
      if (seen.has(key)) continue;
      seen.add(key);
      const meta = readSkinMeta(full) || { name: path.basename(f, path.extname(f)), author: '', transparent: '#ff00ff' };
      // legacyId：改 id 规则前存进 last-skin.txt 的旧值，避免升级后"上次用的皮肤"认不出来
      out.push({ id: key, legacyId: legacyKey, file: full, name: meta.name, author: meta.author, transparent: meta.transparent, source, fileName: f, imported: source === 'imported' });
    }
  };
  collect(BUILTIN_SKINS_DIR, 'builtin'); collect(SKIN_CACHE_DIR, 'imported');
  return out;
}
ipcMain.handle('skin:list', async () => listSkinEntries());
/* 皮肤包解压：多个窗口会几乎同时请求同一款皮肤，必须串行 + 缓存，
   否则同一目录被并发 unzip 覆盖，会出现"某个面板加载失败仍是默认样式" */
const skinLoadCache = new Map();
const skinLoadPending = new Map();
/** 皮肤包解压目录：同一文件路径固定落在同一目录（换新版本时由导入流程清空重建） */
function skinUnpackDir(file) {
  const key = crypto.createHash('md5').update(path.basename(file) + file.length).digest('hex').slice(0, 12);
  return path.join(SKIN_CACHE_DIR, 'unpacked_' + safeName(key));
}
async function loadSkinPackage(file) {
  try {
    const dest = skinUnpackDir(file);
    let z = openSkinZip(file);
    if (!z) throw new Error('不是有效的皮肤包（无法读取 ZIP 目录）');
    // 旧版本遗留在缓存里的"套装包"：里面只有 .skn。往里剥最多两层再解
    for (let d = 0; d < 2 && !z.entries.some((e) => isSkinXmlName(e.name)); d++) {
      const inner = z.entries.filter((e) => isArchiveName(e.name))[0];
      const data = inner && zipReadEntry(z.buf, inner);
      const z2 = data && zipOpenBuffer(data);
      if (!z2) break;
      z = z2;
    }
    ensureDir(dest);
    // 全量解压：Skin.xml 可能在任意子目录（有些皮肤包多套了一层文件夹）
    const all = zipExtractTo(z.buf, z.entries, dest);
    const xmlFile = all.find((p) => path.basename(p).toLowerCase() === 'skin.xml');
    if (!xmlFile) throw new Error('皮肤包内没有 Skin.xml');
    const xml = decodeSkinXml(fs.readFileSync(xmlFile));
    const imgs = all.filter((p) => /\.(bmp|png|jpg|jpeg)$/i.test(p));
    // 附带配色 xml（列表 / 歌词 / 频谱），面板窗要按皮肤配色渲染文字
    const aux = {};
    for (const n of ['playlist.xml', 'lyric.xml', 'visual.xml']) {
      const hit = all.find((p) => path.basename(p).toLowerCase() === n);
      if (hit) { try { aux[n] = decodeSkinXml(fs.readFileSync(hit)); } catch (_e) { /* ignore */ } }
    }
    return { ok: true, dir: dest, xml, files: imgs, aux };
  } catch (e) { return { ok: false, error: e.message }; }
}
ipcMain.handle('skin:load', async (_e, file) => {
  if (skinLoadCache.has(file)) return skinLoadCache.get(file);
  if (skinLoadPending.has(file)) return skinLoadPending.get(file);
  const p = loadSkinPackage(file)
    .then((r) => { if (r && r.ok) skinLoadCache.set(file, r); return r; })
    .finally(() => skinLoadPending.delete(file));
  skinLoadPending.set(file, p);
  return p;
});
/** 把一个候选皮肤文件收进 skin-cache。
 *  支持"套装包"：外层 zip 里放的是 .skn（例如各种"皮肤合集/美化包"），
 *  Skin.xml 只在里层——这时把里层皮肤挖出来再收一遍。 */
function collectSkinFile(file, imported, failed, depth) {
  const base = path.basename(file);
  if (!isArchiveName(base)) { failed.push({ file: base, reason: '不是 .skn / .zip 皮肤包' }); return; }
  const z = openSkinZip(file);
  if (!z) { failed.push({ file: base, reason: '不是有效的 ZIP 压缩包（可能已损坏）' }); return; }

  if (!z.entries.some((e) => isSkinXmlName(e.name))) {
    // 没有 Skin.xml：看看是不是套装包
    const innerList = z.entries.filter((e) => isArchiveName(e.name));
    if (!innerList.length) {
      failed.push({ file: base, reason: '包里既没有 Skin.xml，也没有内层 .skn 皮肤文件' });
      return;
    }
    if (depth >= 3) { failed.push({ file: base, reason: '皮肤包嵌套层数过多，无法解析' }); return; }
    const tmpRoot = path.join(os.tmpdir(), 'ttplayer-import-' + crypto.randomBytes(4).toString('hex'));
    try {
      ensureDir(tmpRoot);
      let found = 0;
      for (const e of innerList) {
        const data = zipReadEntry(z.buf, e);
        if (!data) continue;
        // 条目名已经按 UTF-8 / GBK 解码过，落盘就是正常中文名
        const rawName = path.basename(e.name);
        const ext = (path.extname(rawName) || '.skn').toLowerCase();
        const stem = safeName(path.basename(rawName, path.extname(rawName))) || ('inner' + found);
        const tmpFile = path.join(tmpRoot, stem + ext);
        try { fs.writeFileSync(tmpFile, data); } catch (_x) { continue; }
        const before = imported.length;
        collectSkinFile(tmpFile, imported, failed, depth + 1);
        if (imported.length > before) {
          found++;
          // 记清它来自哪个套装包，界面提示时用户才看得懂
          imported[imported.length - 1].fromPackage = base;
        }
      }
      if (!found && !failed.length) failed.push({ file: base, reason: '套装包里的 .skn 都读不出 Skin.xml' });
    } finally {
      try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_e) { /* ignore */ }
    }
    return;
  }

  const meta = readSkinMeta(file);
  if (!meta) { failed.push({ file: base, reason: 'Skin.xml 读取失败（文件损坏）' }); return; }
  // 文件名全是 GBK 乱码/非法字符时，用皮肤自报的名字兜底
  let destBase = base;
  if (/[\ufffd]/.test(base)) destBase = safeName(meta.name) + '.skn';
  const dest = path.join(SKIN_CACHE_DIR, destBase);
  try {
    fs.copyFileSync(file, dest);
    // 同名重导：旧解压目录里可能有上一版残留图片，必须删掉重建；解析缓存也要失效
    try { fs.rmSync(skinUnpackDir(dest), { recursive: true, force: true }); } catch (_e) { /* ignore */ }
    skinLoadCache.delete(dest);
    imported.push({ file: dest, base: destBase, name: meta.name, author: meta.author });
  } catch (e) {
    failed.push({ file: base, reason: '写入缓存失败：' + e.message });
  }
}
ipcMain.handle('skin:import', async () => {
  const result = await askOpen({
    title: '导入皮肤 (.skn / .zip)',
    filters: [{ name: '千千静听皮肤', extensions: ['skn', 'zip'] }, { name: '所有文件', extensions: ['*'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (result.canceled) return { count: 0, canceled: true, imported: [], failed: [] };
  const imported = [], failed = [];
  for (const file of result.filePaths) collectSkinFile(file, imported, failed, 0);
  return { count: imported.length, imported, failed };
});
/* 当前生效的皮肤文件（null = 经典皮肤）。主窗切换皮肤时广播给所有面板窗 */
let currentSkinFile = null;
function broadcastSkin() {
  for (const role of Object.keys(wins)) {
    const w = wins[role];
    if (!w || w.isDestroyed() || role === 'main') continue;
    try { w.webContents.send('skin:current', currentSkinFile); } catch (_e) { /* ignore */ }
  }
}
ipcMain.on('skin:setCurrent', (e, file) => { currentSkinFile = file || null; broadcastSkin(); });
ipcMain.handle('skin:getCurrent', () => currentSkinFile);

/* 面板窗按皮肤尺寸自适应（皮肤窗口尺寸各不相同） */
const skinSized = {};   // role -> true 表示当前尺寸来自皮肤（不写进“尺寸”记忆，位置照常记）
ipcMain.handle('win:setPanelSize', async (e, role, w, h, fixed) => {
  const win = wins[role]; if (!win || win.isDestroyed()) return false;
  if (fixed) skinSized[role] = true; else delete skinSized[role];
  const def = WIN_DEFS[role] || {};
  // 皮肤模式下列表/歌词也要能拉：底图按 9 宫格拉伸，内容槽跟着变长（见 panel.js）
  const elastic = !!fixed && SKIN_RESIZABLE.has(role);
  const baseW = Math.max(80, Math.round(w)), baseH = Math.max(20, Math.round(h));
  if (fixed) skinBase[role] = { w: baseW, h: baseH };
  const pad = elastic ? (skinPad[role] || { dw: 0, dh: 0 }) : { dw: 0, dh: 0 };
  const W = Math.max(80, baseW + Math.round(pad.dw || 0));
  const H = Math.max(20, baseH + Math.round(pad.dh || 0));
  try {
    settingPanelSize = true;
    win.setResizable(true);
    win.setMinimumSize(1, 1);
    win.setMaximumSize(10000, 10000);
    // 约束更新在 macOS 上是异步生效的，稍等一拍再改尺寸，否则会被旧的 min/max 夹住
    await new Promise((r) => setTimeout(r, 30));
    // 透明无边框窗口用 setBounds 最可靠（setContentSize 在小高度上会被系统夹住）
    const cur = win.getBounds();
    win.setBounds({ x: cur.x, y: cur.y, width: W, height: H });
    const actual = win.getBounds();   // 同上：回填实际尺寸，避免 DPI 偏差累积
    windowSizes[role] = { w: actual.width, h: actual.height };
    await new Promise((r) => setTimeout(r, 16));
    // 注意：这里绝不能用 setMinimumSize/setMaximumSize 把尺寸钉死，
    // 否则下次换皮肤（不同尺寸）时窗口再也改不动，会被永久夹在上一次的尺寸上
    win.setResizable(elastic || !fixed ? !!def.resizable : false);
    if (fixed) {
      if (elastic) {
        // 留出收缩余地（皮肤底图最小缩到 ~55%），上限给到 3 倍，够把长歌名列表铺开
        win.setMinimumSize(Math.max(120, Math.round(baseW * 0.55)), Math.max(80, Math.round(baseH * 0.5)));
        win.setMaximumSize(Math.max(1600, baseW * 3), Math.max(1600, baseH * 4));
      }
    } else {
      win.setMinimumSize(def.minW || W, def.minH || H);
      win.setMaximumSize(def.maxW || 10000, def.maxH || 10000);
    }
    settingPanelSize = false;
    // 尺寸一变，贴着主窗的那个边就错位了 —— 有停靠记忆就顺手复位，
    // 比在渲染进程里猜“面板改完没有”准确（不依赖定时器）
    if (dockMemo) applyDock();
    return true;
  } catch (_e) { settingPanelSize = false; return false; }
});

ipcMain.handle('skin:getLast', () => { try { return fs.readFileSync(path.join(app.getPath('userData'), 'last-skin.txt'), 'utf8').trim(); } catch (_e) { return ''; } });
ipcMain.handle('skin:setLast', (_e, id) => { try { fs.writeFileSync(path.join(app.getPath('userData'), 'last-skin.txt'), String(id)); } catch (_e) { /* ignore */ } });

/* ==================== 播放状态持久化（列表 / 当前曲 / 进度 / 音量 / 模式） ====================
 * 千千静听的行为：关掉再开，列表还在，接着上次那首、那个位置。
 * 文件放 userData，与皮肤、窗口布局同目录（打包版固定 ttplayer-mac，不会跑到中文目录）。
 */
const PLAYER_STATE_FILE = path.join(app.getPath('userData'), 'player-state.json');

ipcMain.handle('player:load', () => {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(PLAYER_STATE_FILE, 'utf8')); } catch (_e) { return null; }
  if (!raw || (!Array.isArray(raw.playlist) && !Array.isArray(raw.lists))) return null;
  const cleanItem = (x) => ({
    path: x.path,
    title: typeof x.title === 'string' && x.title ? x.title : path.basename(x.path, path.extname(x.path)),
    artist: typeof x.artist === 'string' ? x.artist : '',
    duration: typeof x.duration === 'string' ? x.duration : '--:--',
    // 启动阶段一律信任本地记录，不逐条 stat：近千首 NAS 曲目会做上千次同步文件
    // 系统探测（挂载点已卸载时尤其慢），把窗口整个卡住。失效校验改由启动完成后的
    // player:verify 分批异步进行，见渲染进程 syncStoredLists()。
    missing: false,
  });
  const cleanItems = (arr) => (Array.isArray(arr) ? arr.filter((x) => x && typeof x.path === 'string' && x.path).map(cleanItem) : []);
  // 多列表：内置「收藏 / 默认」永远补齐；老版本只有一份 playlist → 装进「默认」
  const lists = [];
  const seenIds = new Set();
  if (Array.isArray(raw.lists)) {
    for (const l of raw.lists.slice(0, 80)) {
      if (!l || typeof l !== 'object') continue;
      const id = typeof l.id === 'string' && /^[a-z0-9_]{1,24}$/i.test(l.id) ? l.id : '';
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const builtin = id === 'fav' ? 'fav' : id === 'default' ? 'default' : undefined;
      const rawName = typeof l.name === 'string' ? l.name.trim().slice(0, 24) : '';
      const name = builtin === 'fav' ? '收藏' : (rawName || (builtin === 'default' ? '默认' : '列表'));
      // NAS 列表的两个标记必须读回来：否则重启后它退化成普通列表，重连时会再建一条
      const kind = l.kind === 'nas' ? 'nas' : undefined;
      const nasKey = typeof l.nasKey === 'string' ? l.nasKey.slice(0, 160) : undefined;
      lists.push({ id, name, ...(builtin ? { builtin } : {}), ...(kind ? { kind } : {}), ...(nasKey ? { nasKey } : {}), items: cleanItems(l.items) });
    }
  }
  if (!lists.some((l) => l.id === 'default')) {
    lists.push({ id: 'default', name: '默认', builtin: 'default', items: cleanItems(raw.playlist) });
  }
  if (!lists.some((l) => l.id === 'fav')) lists.unshift({ id: 'fav', name: '收藏', builtin: 'fav', items: [] });
  const activeList = typeof raw.activeList === 'string' && lists.some((l) => l.id === raw.activeList) ? raw.activeList : 'default';
  const playlist = (lists.find((l) => l.id === activeList) || lists[0]).items;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const lrcMap = {};
  // 同样不做 existsSync：歌词路径可能指向已卸载的 NAS 挂载点，逐条探测会拖慢启动。
  // 上限 500 条，加载歌词时本来就有 try/catch 兜底。
  if (raw.lrcMap && typeof raw.lrcMap === 'object') {
    for (const [k, v] of Object.entries(raw.lrcMap).slice(0, 500)) {
      if (typeof k === 'string' && typeof v === 'string' && k && v) lrcMap[k] = v;
    }
  }
  const lrcTiming = {};
  if (raw.lrcTiming && typeof raw.lrcTiming === 'object') {
    for (const [k, v] of Object.entries(raw.lrcTiming)) {
      if (typeof k !== 'string' || !k || !v || !Array.isArray(v.times)) continue;
      lrcTiming[k] = {
        mode: v.mode === 'tap' ? 'tap' : 'auto',
        times: v.times.slice(0, 2000).map((t) => (typeof t === 'number' && isFinite(t) ? t : -1)),
      };
    }
  }
  // 在线歌词来源标记：只留白名单字段，歌词窗/状态栏要用它显示"来自网易云"
  const lrcSource = {};
  if (raw.lrcSource && typeof raw.lrcSource === 'object') {
    for (const [k, v] of Object.entries(raw.lrcSource).slice(0, 500)) {
      if (typeof k !== 'string' || !k || !v || typeof v !== 'object') continue;
      lrcSource[k] = {
        source: ONLINE_SOURCES.includes(v.source) ? v.source : 'lrclib',
        id: typeof v.id === 'string' ? v.id.slice(0, 32) : '',
        title: typeof v.title === 'string' ? v.title.slice(0, 200) : '',
        artist: typeof v.artist === 'string' ? v.artist.slice(0, 200) : '',
      };
    }
  }
  return {
    playlist,
    lists,
    activeList,
    current: Math.min(Math.max(-1, Math.trunc(num(raw.current, -1))), playlist.length - 1),
    mode: Math.min(4, Math.max(0, Math.trunc(num(raw.mode, 0)))),
    volume: Math.min(1, Math.max(0, num(raw.volume, 0.7))),
    muted: !!raw.muted,
    position: Math.max(0, num(raw.position, 0)),
    lrcMap,
    lrcTiming,
    lrcSource,
    // 主窗口波形特效：只认白名单，未知值退回默认
    wave: WAVE_IDS.includes(raw.wave) ? raw.wave : 'ripple',
    waveColor: WAVE_COLOR_IDS.includes(raw.waveColor) ? raw.waveColor : 'cyan',
    lrcTheme: LRC_THEME_IDS.includes(raw.lrcTheme) ? raw.lrcTheme : 'night',
    // 歌词秀封面唱片（外盘转、中心封面不转）
    showCover: raw.showCover !== false,
  };
});

ipcMain.handle('player:save', (_e, s) => writePlayerState(s));
// 窗口卸载时用 send（不等回执）：invoke 的 promise 可能来不及完成窗口就没了
ipcMain.on('player:saveNow', (_e, s) => { writePlayerState(s); });

/* 启动完成后的异步失效校验：分批让出事件循环，不阻塞主进程与其它窗口。
   渲染进程同步完本地曲目后拿这份结果标记灰条；NAS 列表不走这里（整列离线判定）。 */
ipcMain.handle('player:verify', async (_e, paths) => {
  const arr = Array.isArray(paths) ? paths.slice(0, 20000) : [];
  const missing = [];
  for (let i = 0; i < arr.length; i += 200) {
    for (const p of arr.slice(i, i + 200)) {
      if (typeof p !== 'string' || !p) continue;
      try { await fs.promises.access(p, fs.constants.R_OK); } catch (_err) { missing.push(p); }
    }
    // 每批之间把事件循环让出去，IPC / UI 不会被这批校验饿死
    await new Promise((r) => setImmediate(r));
  }
  return missing;
});

function writePlayerState(s) {
  if (!s || (!Array.isArray(s.playlist) && !Array.isArray(s.lists))) return false;
  const cleanListItems = (arr) => (Array.isArray(arr) ? arr.filter((x) => x && typeof x.path === 'string' && x.path)
    .map((x) => ({ path: x.path, title: String(x.title || ''), artist: String(x.artist || ''), duration: String(x.duration || '--:--') })) : []);
  // 多列表存档：只收合法字段，收藏/默认由前端保证始终存在，这里再兜一层名字与长度
  const lists = Array.isArray(s.lists) ? s.lists.slice(0, 80)
    .filter((l) => l && typeof l.id === 'string' && /^[a-z0-9_]{1,24}$/i.test(l.id))
    .map((l) => ({
      id: l.id,
      name: String(l.name || '列表').trim().slice(0, 24) || '列表',
      ...(l.builtin === 'fav' || l.builtin === 'default' ? { builtin: l.builtin } : {}),
      ...(l.kind === 'nas' ? { kind: 'nas' } : {}),
      ...(typeof l.nasKey === 'string' && l.nasKey ? { nasKey: l.nasKey.slice(0, 160) } : {}),
      items: cleanListItems(l.items),
    })) : [];
  const clean = {
    version: 2,
    playlist: cleanListItems(s.playlist),
    lists,
    activeList: typeof s.activeList === 'string' ? s.activeList : 'default',
    current: Math.trunc(s.current) || 0,
    mode: Math.trunc(s.mode) || 0,
    volume: typeof s.volume === 'number' ? s.volume : 0.7,
    muted: !!s.muted,
    position: typeof s.position === 'number' && isFinite(s.position) ? s.position : 0,
    // 手动指定的歌词映射（音频绝对路径 → lrc 绝对路径），路径失效时前端会自动忽略
    lrcMap: (s.lrcMap && typeof s.lrcMap === 'object')
      ? Object.fromEntries(Object.entries(s.lrcMap)
        .filter(([k, v]) => typeof k === 'string' && typeof v === 'string' && k && v)
        .slice(0, 500))
      : {},
    // 歌词时间轴（无时间轴歌词的估算结果 / 手动打点结果）
    lrcTiming: (s.lrcTiming && typeof s.lrcTiming === 'object')
      ? Object.fromEntries(Object.entries(s.lrcTiming)
        .filter(([k, v]) => typeof k === 'string' && k && v && Array.isArray(v.times))
        .slice(0, 500)
        .map(([k, v]) => [k, {
          mode: v.mode === 'tap' ? 'tap' : 'auto',
          times: v.times.slice(0, 2000).map((t) => (typeof t === 'number' && isFinite(t) ? t : -1)),
        }]))
      : {},
    // 在线歌词来源（音频路径 → 来自哪个源、哪首歌），只用于界面标注
    lrcSource: (s.lrcSource && typeof s.lrcSource === 'object')
      ? Object.fromEntries(Object.entries(s.lrcSource)
        .filter(([k, v]) => typeof k === 'string' && k && v && typeof v === 'object')
        .slice(0, 500)
        .map(([k, v]) => [k, {
          source: ONLINE_SOURCES.includes(v.source) ? v.source : 'lrclib',
          id: String(v.id || '').slice(0, 32),
          title: String(v.title || '').slice(0, 200),
          artist: String(v.artist || '').slice(0, 200),
        }]))
      : {},
    // 主窗口波形特效（写盘也走白名单，读回时同一条白名单校验）
    wave: WAVE_IDS.includes(s.wave) ? s.wave : 'ripple',
    waveColor: WAVE_COLOR_IDS.includes(s.waveColor) ? s.waveColor : 'cyan',
    lrcTheme: LRC_THEME_IDS.includes(s.lrcTheme) ? s.lrcTheme : 'night',
    showCover: s.showCover !== false,
  };
  // 先写临时文件再 rename：写一半被中断也不会把上一份好数据毁掉
  const tmp = PLAYER_STATE_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(clean));
    fs.renameSync(tmp, PLAYER_STATE_FILE);
    return true;
  } catch (_e) {
    try { fs.rmSync(tmp, { force: true }); } catch (_x) { /* ignore */ }
    return false;
  }
}

/* ==================== 环境混响（卷积 IR） ====================
   音频图只在主窗里（那里才有 <audio> 与 AudioContext），所以权威配置放主进程：
   音效窗只负责改配置，主进程存盘 + 把新配置推给主窗，主窗再去换 convolver 的 buffer。
   这样多个窗口（主窗 / 音效窗）不会各存一份互相覆盖。 */
const { SOUND_PRESETS } = require('./sound-presets.js');
const SOUND_STATE_FILE = path.join(app.getPath('userData'), 'sound-effects.json');
const IR_DIR = path.join(RES_ROOT, 'assets', 'ir');
const SOUND_PRESET_IDS = new Set(SOUND_PRESETS.map((p) => p.id));

function soundDefaults() {
  // pitch：播放速率不变、只移调（1.00 = 原调）；sur*：3D 环绕（HRTF），关时不接管音频
  return { id: 'none', dry: 1.0, wet: 0, pitch: 1.0, surOn: false, surSpeed: 25, surDist: 5 };
}
function clampGain(v, max) {
  const n = Number(v);
  if (!isFinite(n)) return 0;
  return Math.max(0, Math.min(max, n));
}
function readSoundState() {
  const def = soundDefaults();
  let raw;
  try { raw = JSON.parse(fs.readFileSync(SOUND_STATE_FILE, 'utf8')); } catch (_e) { return def; }
  if (!raw || typeof raw !== 'object') return def;
  const id = SOUND_PRESET_IDS.has(raw.id) ? raw.id : 'none';
  return {
    id,
    dry: clampGain(raw.dry, 2),
    wet: clampGain(raw.wet, 3),
    // 音调：0.5x ~ 2x（一个八度上下，再多就成花栗鼠/慢放了）
    pitch: raw.pitch === undefined ? def.pitch : Math.max(0.5, Math.min(2, Number(raw.pitch) || 1)),
    surOn: raw.surOn === true,
    surSpeed: raw.surSpeed === undefined ? def.surSpeed : Math.round(clampGain(raw.surSpeed, 100)),
    surDist: raw.surDist === undefined ? def.surDist : Math.max(1, Math.round(clampGain(raw.surDist, 100))),
  };
}
function writeSoundState(cfg) {
  const tmp = SOUND_STATE_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(cfg));
    fs.renameSync(tmp, SOUND_STATE_FILE);
    return true;
  } catch (_e) {
    try { fs.rmSync(tmp, { force: true }); } catch (_x) { /* ignore */ }
    return false;
  }
}
function pushSoundState(cfg) {
  if (wins.main && !wins.main.isDestroyed()) {
    try { wins.main.webContents.send('bus:cmd', { type: 'soundCfg', cfg }); } catch (_e) { /* ignore */ }
  }
}
ipcMain.handle('sound:get', () => readSoundState());
/* 只接受白名单字段：id 必须是预设表里的，增益夹在合理范围，避免脏数据把音量推爆 */
ipcMain.handle('sound:set', (_e, patch) => {
  const cur = readSoundState();
  const next = { ...cur };
  if (patch && typeof patch === 'object') {
    if (typeof patch.id === 'string' && SOUND_PRESET_IDS.has(patch.id)) {
      next.id = patch.id;
      // 选预设 = 回到该预设调好的干湿比；之后再拖滑块才算自定义
      const p = SOUND_PRESETS.find((x) => x.id === patch.id);
      if (p) { next.dry = p.main; next.wet = p.send; }
    }
    if (patch.dry !== undefined) next.dry = clampGain(patch.dry, 2);
    if (patch.wet !== undefined) next.wet = clampGain(patch.wet, 3);
    if (patch.pitch !== undefined) next.pitch = Math.max(0.5, Math.min(2, Number(patch.pitch) || 1));
    if (patch.surOn !== undefined) next.surOn = patch.surOn === true;
    if (patch.surSpeed !== undefined) next.surSpeed = Math.round(clampGain(patch.surSpeed, 100));
    if (patch.surDist !== undefined) next.surDist = Math.max(1, Math.round(clampGain(patch.surDist, 100)));
  }
  writeSoundState(next);
  pushSoundState(next);
  return next;
});
/* IR 原始字节：主窗 decodeAudioData 用。按需读取，不整包预载。 */
ipcMain.handle('sound:ir', (_e, name) => {
  const file = String(name || '');
  if (!/^[a-z0-9._-]+\.wav$/i.test(file)) return null;
  try { return fs.readFileSync(path.join(IR_DIR, file)); } catch (_e) { return null; }
});
