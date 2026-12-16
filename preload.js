const { contextBridge, ipcRenderer, webUtils } = require('electron');
const { pathToFileURL } = require('url');

const ROLE = new URLSearchParams(location.search).get('win') || 'main';

contextBridge.exposeInMainWorld('tt', {
  // 窗口角色（由 main.js 通过 query 注入）
  winRole: ROLE,

  // 本地文件路径 -> 合法 file:// URL（跨平台）。
  // Windows 下 C:\x\a.mp3 必须转成 file:///C:/x/a.mp3；
  // 旧的 'file://' + encodeURI(p) 会把反斜杠编码成 %5C、盘符变成 file://C:...，
  // Chromium 无法加载 → 添加歌曲后点播放没反应。用 Node 的 pathToFileURL 一劳永逸。
  fileUrl: (p) => pathToFileURL(String(p)).href,

  minimize: () => ipcRenderer.invoke('win:minimize'),
  close: () => ipcRenderer.invoke('win:close'),
  zoom: () => ipcRenderer.invoke('win:zoom'),

  // 多窗口：拖动真实窗口（solo=true 表示只动本窗口，不带走整组，用于对话框标题栏）
  dragWindow: (dx, dy, solo) => ipcRenderer.send('win:drag', dx, dy, !!solo),
  dragEnd: (solo) => ipcRenderer.send('win:dragEnd', !!solo),
  resizeBy: (dx, dy) => ipcRenderer.send('win:resizeBy', dx, dy),
  resizeEnd: () => ipcRenderer.send('win:resizeEnd'),
  panel: (role, show) => ipcRenderer.send('win:panel', role, show),
  mini: (toMini) => ipcRenderer.send('win:mini', toMini),
  setMainSize: (w, h) => ipcRenderer.invoke('win:setMainSize', w, h),
  restoreMainSize: () => ipcRenderer.invoke('win:restoreMainSize'),
  onPanels: (cb) => ipcRenderer.on('panels:update', (_e, v) => cb(v)),
  panelSearch: () => ipcRenderer.send('win:panelSearch'),
  onPanelSearch: (cb) => ipcRenderer.on('panel:search', () => cb()),

  // 皮肤：面板窗同步当前皮肤
  skinSetCurrent: (file) => ipcRenderer.send('skin:setCurrent', file),
  skinGetCurrent: () => ipcRenderer.invoke('skin:getCurrent'),
  onSkinCurrent: (cb) => ipcRenderer.on('skin:current', (_e, f) => cb(f)),
  setPanelSize: (role, w, h, fixed) => ipcRenderer.invoke('win:setPanelSize', role, w, h, fixed),

  // 原生右键菜单（皮肤模式）
  nativeMenu: (model) => ipcRenderer.invoke('menu:popup', model),
  onMenuPick: (cb) => ipcRenderer.on('menu:pick', (_e, id) => cb(id)),

  // 跨窗口消息总线
  emitState: (payload) => ipcRenderer.send('bus:state', payload),
  emitCmd: (payload) => ipcRenderer.send('bus:cmd', payload),
  requestState: () => ipcRenderer.send('bus:requestState'),
  onState: (cb) => ipcRenderer.on('bus:state', (_e, payload) => cb(payload)),
  onCmd: (cb) => ipcRenderer.on('bus:cmd', (_e, payload) => cb(payload)),
  onRequestState: (cb) => ipcRenderer.on('bus:requestState', () => cb()),

  openAudio: () => ipcRenderer.invoke('dialog:openAudio'),
  openFolder: () => ipcRenderer.invoke('dialog:openFolder'),
  openLrc: () => ipcRenderer.invoke('dialog:openLrc'),

  // 独立对话框窗口（关于 / 选择皮肤 / 自绘文件选择）
  dialogOpen: (kind, skinId, payload) => ipcRenderer.invoke('dialog:open', kind, skinId, payload),
  dialogClose: () => ipcRenderer.send('dialog:close'),
  dialogContext: () => ipcRenderer.invoke('dialog:context'),
  dialogPick: (id) => ipcRenderer.send('dialog:pick', { id }),

  // 自绘文件选择窗：异步列目录、提交结果、复用窗口时重置模式
  fsList: (dir) => ipcRenderer.invoke('fs:list', dir),
  filePick: (paths) => ipcRenderer.send('file:pick', { paths }),
  onFileInit: (cb) => ipcRenderer.on('file:init', (_e, mode, start) => cb(mode, start)),

  // 「关于」：版本/作者/项目地址（单一来源在主进程）
  appInfo: () => ipcRenderer.invoke('app:info'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),

  readText: (filePath) => ipcRenderer.invoke('fs:readText', filePath),
  lrcFind: (audioPath) => ipcRenderer.invoke('lrc:find', audioPath),
  // 在线歌词：搜索候选 / 取某一候选正文 / 打开候选窗 / 候选窗选好后回传
  lrcOnline: (req) => ipcRenderer.invoke('lrc:online', req),
  lrcOnlineGet: (req) => ipcRenderer.invoke('lrc:onlineGet', req),
  lrcOpenPicker: (req) => ipcRenderer.invoke('lrc:openPicker', req),
  lrcUse: (item) => ipcRenderer.send('lrc:use', item),

  // 歌曲封面（歌词秀里的老唱片）：主进程抓取 + 缓存 + 广播
  coverFetch: (req) => ipcRenderer.invoke('cover:fetch', req),
  coverGet: () => ipcRenderer.invoke('cover:get'),
  onCover: (cb) => ipcRenderer.on('bus:cover', (_e, payload) => cb(payload)),
  listAudio: (folder) => ipcRenderer.invoke('fs:listAudio', folder),
  getPathForFile: (file) => webUtils.getPathForFile(file),

  // 飞牛 NAS 只读接入（挂载只读 / 扫描音频 / 断开 / 记住账号）
  nasConnect: (opts) => ipcRenderer.invoke('nas:connect', opts),
  nasStatus: () => ipcRenderer.invoke('nas:status'),
  nasDisconnect: () => ipcRenderer.invoke('nas:disconnect'),
  nasSavedUser: () => ipcRenderer.invoke('nas:savedUser'),
  // 对话框连接成功后把歌曲列表交给主窗；主窗也可监听连接状态
  nasResult: (payload) => ipcRenderer.send('nas:result', payload),
  onNasResult: (cb) => ipcRenderer.on('nas:result', (_e, payload) => cb(payload)),

  // 播放状态（列表 / 当前曲 / 进度 / 音量 / 模式）持久化
  playerLoad: () => ipcRenderer.invoke('player:load'),
  playerSave: (s) => ipcRenderer.invoke('player:save', s),
  playerSaveNow: (s) => ipcRenderer.send('player:saveNow', s),
  // 启动完成后异步校验曲目是否还在（分批、不阻塞）
  playerVerify: (paths) => ipcRenderer.invoke('player:verify', paths),
  playlistExport: (payload) => ipcRenderer.invoke('playlist:export', payload),

  // 环境混响：配置存主进程，IR 字节按需取
  soundGet: () => ipcRenderer.invoke('sound:get'),
  soundSet: (patch) => ipcRenderer.invoke('sound:set', patch),
  soundIr: (name) => ipcRenderer.invoke('sound:ir', name),

  // 皮肤
  skinList: () => ipcRenderer.invoke('skin:list'),
  skinLoad: (file) => ipcRenderer.invoke('skin:load', file),
  skinImport: () => ipcRenderer.invoke('skin:import'),
  skinGetLast: () => ipcRenderer.invoke('skin:getLast'),
  skinSetLast: (id) => ipcRenderer.invoke('skin:setLast', id),

  // 把整组窗口提到前台（本窗口留在最上层）
  raiseWindow: () => ipcRenderer.send('win:raise'),

  // 换皮肤前后保住模块停靠关系（记相对主窗的侧位与间距，换完按新尺寸复位）
  dockCapture: () => ipcRenderer.invoke('dock:capture'),
  dockApply: () => ipcRenderer.invoke('dock:apply'),
});

/* 每个窗口都有的可靠"用户按了鼠标"信号 —— 比 browser-window 的 focus 事件稳：
   macOS 下程序化 focus()、跨应用切回、脚本模拟点击都不一定发 focus 事件，
   但鼠标按在窗口内容上时 DOM mousedown 一定触发。主进程据此把整组窗口抬到前台，
   于是"点了列表窗，主窗还留在后面"这种情况不会出现。

   对话框（音效 / 关于 / 皮肤 / 歌词候选）是例外：它本来就是浮在最上面的独立窗口，
   在里面点一个按钮不需要整组跟上来 —— 那会把主窗、列表窗一起拽到屏幕最前
   （moveTop 在 macOS 上是 orderFrontRegardless，会越过其它应用），
   用户正在别的软件里干活时就会被整屏挡一下。所以对话框内不发这个信号。 */
let lastRaise = 0;
window.addEventListener('DOMContentLoaded', () => {
  if (ROLE === 'dialog') return;
  document.addEventListener('mousedown', () => {
    const now = Date.now();
    if (now - lastRaise < 150) return;      // 拖动会连发，节流
    lastRaise = now;
    try { ipcRenderer.send('win:raise'); } catch (_e) { /* ignore */ }
  }, true);
});
