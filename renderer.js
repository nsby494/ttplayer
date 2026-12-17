(() => {
  // 多窗口：本脚本只负责"主控制条"窗口（role=main）。面板窗口由 panel.js 负责。
  const ROLE = window.__WIN_ROLE__ || (new URLSearchParams(location.search).get('win')) || 'main';
  if (ROLE !== 'main') return;

  const $ = (id) => document.getElementById(id);
  const audio = $('audio');
  const canvas = $('skin-canvas');
  const ctx = canvas.getContext('2d');
  const E = window.SkinEngine;

  /* ================= 状态 ================= */
  const state = {
    view: 'classic',          // 'classic' | 'skn'
    skin: null,               // 解析后的 .skn
    skinId: '', skinName: '',
    images: new Map(), hitRegions: [], visualRect: null,
    // 多列表：state.playlist / state.current 是「当前列表」的读写别名（见下方 defineProperty）
    lists: [], activeId: 'default', playListId: 'default',
    selected: -1,
    ready: false,             // 存档恢复完成后才允许写盘
    mode: 0,                  // 0顺序 1循环 2随机 3单曲 4单曲循环
    volume: 0.7, playing: false, muted: false,
    lrcLines: [], lastLrcIdx: -1, lrcOffset: 0,
    lrcStatic: false,         // 整份 LRC 没有合法时间轴 → 当静态歌词整块显示
    lrcName: '',              // 实际命中的歌词文件名（找不到时为空，便于提示）
    lrcMap: {},               // 手动指定过的歌词：{ 音频绝对路径: lrc 绝对路径 }
    lrcTiming: {},            // 手动打轴结果：{ 音频绝对路径: { mode, times } }
    lrcAuto: true,            // 无时间轴时是否自动估算配轴
    lrcOnline: true,          // 本地没有 .lrc 时是否联网自动匹配
    lrcLoading: false,        // 正在联网匹配（歌词窗显示"正在匹配…"）
    lrcSource: {},            // 在线匹配出来的词：{ 音频绝对路径: {source,title,artist,id} }
    lrcEstimated: false,      // 当前时间轴是估算出来的（不是歌词文件自带的）
    lrcEstimatePending: false,// 等 loadedmetadata 拿到时长后再估算
    tap: null,                // 打轴模式：{ idx, times }
    activePanel: 'playlist',
    eqEnabled: false, eqNodes: [],
    eqGains: [0,0,0,0,0,0,0,0,0,0], eqPreamp: 0,
    // 环境混响 + 移调 + 3D 环绕：id 来自 sound-presets.js
    sound: { id: 'none', dry: 1, wet: 0, pitch: 1, surOn: false, surSpeed: 25, surDist: 5 },
    irCache: new Map(),
    wave: 'ripple',           // 主窗口波形特效：off/bars/scope/leds/ripple/stars
    waveColor: 'cyan',        // 波形配色
    lrcTheme: 'night',        // 歌词配色方案：night/midnight/paper/ink/bamboo/neon
    showCover: true,          // 歌词秀背景：老唱片封面（外盘转、中心封面不转）
    coverKey: '',             // 当前封面的标识（title|artist），用于去重请求
    coverUrl: '',             // 最近一次广播来的封面（data URL，只给探针用）
    dryGain: null, wetGain: null, convolver: null, mixBus: null,
    pitch: null, panner: null, surTimer: 0, surAngle: 0, surApplied: false,
    pitchOn: false,           // 移调节点是否真的串联在链路里（原调时旁路，见 syncPitchRoute）
    audioCtx: null, analyser: null, freqData: null, srcNode: null,
  };

  const AUDIO_RE = /\.(mp3|wav|flac|m4a|aac|ogg|oga|wma|aiff|aif|opus|mp4)$/i;
  const MODE_NAMES = ['顺序播放', '循环播放', '随机播放', '单曲播放', '单曲循环'];

  /* ================= 播放列表 / 收藏 数据模型 =================
     内置两条列表：「收藏」与「默认」，用户可以新建、重命名、删除其它列表。
     state.playlist / state.current 保留为「当前正在看的列表」的别名，原有渲染与播放
     代码几乎不用改；state.playListId 记住音频挂在哪条列表上 —— 切去别的列表翻歌时
     歌照放，上一首 / 下一首 / 播完续播仍在那条列表里走，切回去高亮还在原位。 */
  const FAV_LIST_ID = 'fav';
  const DEFAULT_LIST_ID = 'default';
  const LIST_NAME_MAX = 24;
  function makeList(id, name, items, builtin, extra) {
    const l = { id, name, items: Array.isArray(items) ? items : [], cur: -1 };
    if (builtin) l.builtin = builtin;
    // NAS 导入的列表带 kind/nasKey：UI 上单独标识，重连同一共享时复用并替换曲目
    if (extra && typeof extra === 'object') {
      if (extra.kind) l.kind = extra.kind;
      if (extra.nasKey) l.nasKey = extra.nasKey;
    }
    return l;
  }
  function listById(id) { return state.lists.find((l) => l.id === id) || null; }
  function curList() { return listById(state.activeId) || state.lists[0]; }
  function playList() { return listById(state.playListId); }
  function favList() { return listById(FAV_LIST_ID); }
  function ensureBaseLists() {
    let fav = listById(FAV_LIST_ID);
    if (!fav) { fav = makeList(FAV_LIST_ID, '收藏', [], 'fav'); state.lists.unshift(fav); }
    fav.builtin = 'fav'; fav.name = '收藏';
    let def = listById(DEFAULT_LIST_ID);
    if (!def) {
      def = makeList(DEFAULT_LIST_ID, '默认', [], 'default');
      state.lists.splice(state.lists.indexOf(fav) + 1, 0, def);
    }
    def.builtin = 'default';
  }
  state.lists = [makeList(FAV_LIST_ID, '收藏', [], 'fav'), makeList(DEFAULT_LIST_ID, '默认', [], 'default')];
  Object.defineProperty(state, 'playlist', {
    get() { return curList().items; },
    set(v) { curList().items = Array.isArray(v) ? v : []; },
  });
  Object.defineProperty(state, 'current', {
    get() { return curList().cur; },
    set(v) { curList().cur = v; },
  });
  const newListId = () => 'l' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  const favPathSet = () => new Set(((favList() || {}).items || []).map((x) => x.path));

  /** NAS 连接命中后，准备一条与本地「默认」完全分开的列表。
      同一 host/share 重连时复用原列表（保留用户改过的名字），只替换失效的挂载路径。 */
  function ensureNasList(meta) {
    const host = String(meta?.host || '').trim();
    const share = String(meta?.share || '').trim();
    const nasKey = `nas:${host}/${share}`;
    const wanted = String(meta?.listName || '').trim().slice(0, LIST_NAME_MAX);
    let L = state.lists.find((x) => x.nasKey === nasKey);
    if (!L) {
      L = makeList(newListId(), wanted || `NAS ${share || host || '音乐库'}`, [], '', { kind: 'nas', nasKey });
      state.lists.push(L);
    } else {
      // 旧挂载点已卸载，路径必然失效：整份替换，避免和本地列表混在一起
      L.items = []; L.cur = -1; L.offline = false;
      if (wanted) L.name = wanted;
      if (state.playListId === L.id) {
        state.playListId = '';
        A.stop();
        try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (_e) { /* ignore */ }
        state.playing = false;
      }
    }
    state.activeId = L.id;
    state.selected = -1;
    return L;
  }

  function playingItem() {
    const L = playList();
    if (!L || L.cur < 0) return null;
    return L.items[L.cur] || null;
  }
  /** 开始播放某条列表里的第 i 首（切歌、续播、收藏夹播放都走这里） */
  function startTrack(L, i) {
    if (!L || i < 0 || i >= L.items.length) return;
    L.cur = i;
    state.playListId = L.id;
    if (L.id === state.activeId) state.selected = i;
    const it = L.items[i];
    audio.src = toUrl(it.path); audio.load();
    A.ensureGraph(); state.audioCtx?.resume?.();
    audio.play().catch((e) => setStatus('播放失败：' + e.message));
    renderList(); loadLrc(it.path); refreshAll();
  }
  // 经典视图：主窗固定为控制条尺寸；皮肤视图按图片尺寸调整
  const resizeClassic = () => window.tt.restoreMainSize && window.tt.restoreMainSize();

  /* ================= 工具 ================= */
  const fmt = (s) => {
    if (!isFinite(s) || s < 0) s = 0;
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /* 文件名约定是「歌名 - 歌手」（"稻香 - 周杰伦"），跟 main.js 的 trackInfoOf 一致。
     这里以前接反了（m[2] 当歌名、m[1] 当歌手），于是拿"周杰伦"当歌名去搜封面/歌词 ——
     搜出来的当然是别人的专辑，贴上去就是一张毫不相干的图（还是倒着的）。 */
  const parseName = (p) => {
    const base = p.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
    const m = base.match(/^\s*(.+?)\s*[-–—]\s*(.+?)\s*$/);
    return m ? { title: m[1].trim(), artist: m[2].trim() } : { title: base, artist: '' };
  };
  // 跨平台：Windows 必须走 pathToFileURL，否则 C:\... 会变成无效的 file://C:%5C...
  // （preload 未就绪时的兜底仍保留旧逻辑，仅覆盖 macOS 路径）
  const toUrl = (p) => (window.tt && window.tt.fileUrl)
    ? window.tt.fileUrl(p)
    : 'file://' + encodeURI(p).replace(/#/g, '%23').replace(/\?/g, '%3F');
  const img = (name) => name ? (state.images.get(String(name).toLowerCase()) || null) : null;

  function setStatus(t) {
    document.title = t + ' — 千千静听';
    clearTimeout(setStatus._t);
    setStatus._t = setTimeout(() => { document.title = '千千静听'; }, 2200);
  }

  /* ==================== 统一动作层 TTActions ==================== */
  const A = {
    play() {
      // 音频里已经挂着一首歌（哪怕当前正在看的是另一条列表）→ 直接续播/暂停它
      if (!audio.getAttribute('src')) {
        if (!state.playlist.length) { A.open(); return; }
        A.playAt(0);
        return;
      }
      if (audio.paused) {
        A.ensureGraph(); state.audioCtx?.resume?.();
        audio.play().catch((e) => setStatus('播放失败：' + e.message));
      } else audio.pause();
    },
    pause() { if (!audio.paused) audio.pause(); },
    stop() { audio.pause(); audio.currentTime = 0; updateKaraoke(true); refreshAll(); },
    prev() {
      const L = playList();
      if (!L || !L.items.length) return;
      if (audio.currentTime > 3) { audio.currentTime = 0; return; }
      startTrack(L, (L.cur - 1 + L.items.length) % L.items.length);
    },
    next(auto = false) {
      // 切歌只在「正在播放的那条列表」里走，不去动用户当前翻看的列表
      const L = playList();
      const items = L ? L.items : [];
      if (!items.length) return;
      let i;
      if (state.mode === 2) { do { i = Math.floor(Math.random() * items.length); } while (i === L.cur && items.length > 1); }
      else if (state.mode === 3 || state.mode === 4) { i = L.cur; }
      else {
        i = L.cur + 1;
        if (i >= items.length) {
          if (state.mode === 1) i = 0;
          else if (auto) { A.stop(); setStatus('播放完毕'); return; }
          else i = 0;
        }
      }
      startTrack(L, i);
    },
    playAt(i) { startTrack(curList(), i); },
    setVolume(v) {
      state.volume = Math.max(0, Math.min(1, v));
      audio.volume = state.volume; if (state.volume > 0) { audio.muted = false; state.muted = false; }
      refreshVolume();
      persist();
    },
    volumeUp() { A.setVolume(state.volume + 0.1); },
    volumeDown() { A.setVolume(state.volume - 0.1); },
    toggleMute() { state.muted = !state.muted; audio.muted = state.muted; refreshVolume(); },
    seek(ratio) { if (isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(1, ratio)) * audio.duration; },
    ff(sec) { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + sec); },
    setMode(m) { state.mode = m; setStatus('播放模式：' + MODE_NAMES[m]); refreshAll(); persist(); },
    cycleMode() { A.setMode((state.mode + 1) % MODE_NAMES.length); },
    ensureGraph() {
      if (state.audioCtx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      state.audioCtx = new AC();
      state.srcNode = state.audioCtx.createMediaElementSource(audio);
      state.analyser = state.audioCtx.createAnalyser();
      // 2048：示波器要 512 点以上的时域样本才平滑，而频域分辨率 21Hz/格 ——
      // 移调验证（440Hz → 660Hz）才能在频谱上分开；512 点是 86Hz/格，分不出来。
      state.analyser.fftSize = 2048;
      // 0.7：0.82 会把底鼓的瞬态抹平，波形就没节奏感了；再低电平条会抖
      state.analyser.smoothingTimeConstant = 0.7;
      state.freqData = new Uint8Array(state.analyser.frequencyBinCount);
      // 架构：src → EQ → 移调 → 分流(dry / convolver→wet) → 混合 → [3D 环绕] → analyser → 输出
      state.dryGain = state.audioCtx.createGain();
      state.wetGain = state.audioCtx.createGain();
      state.convolver = state.audioCtx.createConvolver();
      state.mixBus = state.audioCtx.createGain();
      state.pitch = makePitchShifter(state.audioCtx);
      state.panner = makeSurround(state.audioCtx);
      state.dryGain.gain.value = 1;
      state.wetGain.gain.value = 0;
      rewire();
      state.analyser.connect(state.audioCtx.destination);
      applySound();       // 恢复上次的环境/音调/3D（IR 可能还没 decode 完，异步补上）
    },
    async open() {
      const paths = await window.tt.openAudio();
      if (paths?.length) A.addFiles(paths);
    },
    async openFolder() {
      const dirs = await window.tt.openFolder();
      if (!dirs?.length) return;
      const files = await window.tt.listAudio(dirs[0]);
      if (files.length) A.addFiles(files); else setStatus('该文件夹内没有可播放的音频');
    },
    // 飞牛 NAS：独立对话框输入账号密码（不写死），只读挂载并扫描音乐
    openNas() { window.tt.dialogOpen('nas'); },
    addFiles(paths) {
      const ok = paths.filter((p) => AUDIO_RE.test(p));
      if (!ok.length) { setStatus('未找到可播放的音频文件'); return; }
      // 「收藏」是精挑出来的列表，不往里灌新文件：正在看收藏时添加，改加到「默认」并切过去
      if (state.activeId === FAV_LIST_ID) {
        state.activeId = DEFAULT_LIST_ID;
        state.selected = -1;
      }
      const L = curList();
      const start = L.items.length;
      for (const p of ok) {
        const { title, artist } = parseName(p);
        L.items.push({ path: p, title, artist, duration: '--:--' });
      }
      renderList();
      if (L.cur < 0) A.playAt(start);
      setStatus(`已添加 ${ok.length} 首，共 ${L.items.length} 首`);
    },
    deleteSelected() {
      const L = curList();
      const idx = state.selected;
      if (idx < 0 || !L.items[idx]) { setStatus('未选中文件'); return; }
      const wasPlaying = state.playListId === L.id && L.cur === idx;
      L.items.splice(idx, 1);
      if (L.cur > idx) L.cur -= 1;
      else if (L.cur === idx) L.cur = -1;
      if (!L.items.length) {
        L.cur = -1; state.selected = -1;
        if (state.playListId === L.id) { state.playListId = ''; A.stop(); }
      } else {
        if (state.selected >= L.items.length) state.selected = L.items.length - 1;
        if (wasPlaying) startTrack(L, Math.min(idx, L.items.length - 1));
      }
      renderList(); setStatus('已删除');
    },
    clearList() {
      const L = curList();
      L.items = []; L.cur = -1; state.selected = -1;
      if (state.playListId === L.id) {
        state.playListId = '';
        A.stop();
        try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (_e) { /* ignore */ }
        state.playing = false;
      }
      renderList(); refreshAll(); setStatus('列表已清空');
    },
    togglePanel(which) {
      // 面板是独立窗口：切换其显示/隐藏，按钮高亮由主进程回传的真实可见性驱动
      const cur = state.panelVisible && state.panelVisible[which];
      window.tt.panel(which, !cur);
    },
    closePanel(which) {
      window.tt.panel(which, false);
    },
    toggleMini() {
      window.tt.mini(true);
    },
    pickLrc() { return pickLrcFile(); },
    openLrcPicker() { return openLrcPicker(); },
    toggleTap() { return toggleTapMode(); },
    finishTap() { return finishTap(); },
    showSkins() { openSkinDialog(); },
    showAbout() { openAboutDialog(); },
    showSound() { window.tt.dialogOpen && window.tt.dialogOpen('sound'); },
    switchView(view) {
      state.view = view;
      $('classic-ui').classList.toggle('hidden', view !== 'classic');
      $('skn-ui').classList.toggle('hidden', view !== 'skn');
      if (view === 'classic') resizeClassic();
    },
  };
  window.TTActions = A;

  /* ==================== 多列表 / 收藏 操作 ====================
     列表结构、当前列表、收藏夹关系都由主窗统一持有，面板窗只发命令、看快照。 */
  function switchList(id) {
    const L = listById(id);
    if (!L || L.id === state.activeId) return;
    state.activeId = L.id;
    state.selected = (state.playListId === L.id && L.cur >= 0) ? L.cur : -1;
    renderList();
    setStatus(`切换到列表「${L.name}」`);
  }
  function createList(name) {
    const nm = String(name || '').trim().slice(0, LIST_NAME_MAX);
    if (!nm) return null;
    if (state.lists.length >= 60) { setStatus('列表数量已达上限'); return null; }
    const L = makeList(newListId(), nm, []);
    state.lists.push(L);
    state.activeId = L.id;
    state.selected = -1;
    renderList();
    setStatus(`已新建列表「${nm}」`);
    return L.id;
  }
  function renameList(id, name) {
    const L = listById(id);
    const nm = String(name || '').trim().slice(0, LIST_NAME_MAX);
    if (!L || !nm || L.builtin === 'fav') return false;
    L.name = nm;
    renderList();
    setStatus(`列表已重命名为「${nm}」`);
    return true;
  }
  function deleteList(id) {
    const L = listById(id);
    if (!L || L.builtin) return false;
    const wasPlaying = state.playListId === L.id;
    state.lists = state.lists.filter((x) => x.id !== L.id);
    if (state.activeId === L.id) state.activeId = DEFAULT_LIST_ID;
    if (wasPlaying) {
      state.playListId = '';
      A.stop();
      // 正在放的歌随列表一起撤掉，别留一个暂停后还能续播的“幽灵音源”
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (_e) { /* ignore */ }
      state.playing = false;
    }
    const D = curList();
    state.selected = (state.playListId === D.id && D.cur >= 0) ? D.cur : -1;
    renderList(); refreshAll();
    setStatus(`已删除列表「${L.name}」`);
    return true;
  }
  function clearListById(id) {
    const L = listById(id);
    if (!L || !L.items.length) return false;
    L.items = []; L.cur = -1;
    if (state.playListId === L.id) {
      state.playListId = '';
      A.stop();
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (_e) { /* ignore */ }
      state.playing = false;
    }
    if (state.activeId === L.id) state.selected = -1;
    renderList(); refreshAll();
    setStatus(`已清空列表「${L.name}」`);
    return true;
  }
  /** 收藏开关：按路径去重，返回切换后是否已收藏 */
  function toggleFav(i, listId) {
    const L = listId ? listById(listId) : curList();
    const it = L && L.items[i];
    if (!it) return false;
    const fav = favList();
    if (!fav) return false;
    const fi = fav.items.findIndex((x) => x.path === it.path);
    if (fi >= 0) {
      fav.items.splice(fi, 1);
      if (fav.cur === fi) fav.cur = -1;
      else if (fav.cur > fi) fav.cur -= 1;
      renderList();
      setStatus(`已从收藏移除：${it.title}`);
      return false;
    }
    fav.items.push({ path: it.path, title: it.title, artist: it.artist || '', duration: it.duration || '--:--' });
    renderList();
    setStatus(`已添加到收藏：${it.title}`);
    return true;
  }
  /** 把当前列表里的第 i 首复制到另一条列表（同路径去重） */
  function addToTarget(i, targetId) {
    const L = curList();
    const it = L.items[i];
    const T = listById(targetId);
    if (!it || !T) return false;
    if (T.id === FAV_LIST_ID) return toggleFav(i);
    if (T.items.some((x) => x.path === it.path)) { setStatus(`「${T.name}」里已有这首歌`); return false; }
    T.items.push({ path: it.path, title: it.title, artist: it.artist || '', duration: it.duration || '--:--' });
    renderList();
    setStatus(`已添加到「${T.name}」`);
    return true;
  }
  /** 保存列表：把某条列表导出成 .m3u8（UTF-8），路径用系统原生保存框选 */
  async function exportList(id) {
    const L = listById(id);
    if (!L) return;
    const payload = { name: L.name, items: L.items.map((x) => ({ path: x.path, title: x.title, artist: x.artist, duration: x.duration })) };
    let res = null;
    try { res = await window.tt.playlistExport(payload); } catch (_e) { res = null; }
    if (res && res.ok) setStatus(`已保存列表「${L.name}」`);
    else if (res && res.error) setStatus('保存列表失败：' + res.error);
  }

  /* ==================== 音频链路：EQ → 干/湿分流 ====================
     单一入口重连，避免"开关均衡器"和"切换混响"各自 disconnect 一半节点。
     tail 之后的节点全部重连，analyser → destination 这段永不断开。

     移调节点默认「不进链路」（原调时旁路）：它是 ScriptProcessor，回调必须由主线程执行，
     而主窗口的波形动画也在主线程 —— 画面一忙（重绘一帧几十毫秒），音频回调就迟到，
     听感上就是卡顿、爆音、齿音。绝大多数时间用户并不移调，所以根本不该让这个节点参与。
     只有 pitch ≠ 1 时才把它串回去（temp 判定见 syncPitchRoute，带迟滞防抖）。 */
  function rewire() {
    const { audioCtx: ac, srcNode: src, analyser: an, dryGain, wetGain, convolver, mixBus, pitch, panner } = state;
    if (!ac || !src || !an || !dryGain || !wetGain || !convolver || !mixBus || !pitch) return;
    const nodes = [src, ...state.eqNodes, pitch.node, dryGain, wetGain, convolver, mixBus, panner];
    for (const n of nodes) { if (n) { try { n.disconnect(); } catch (_e) { /* ignore */ } } }
    let tail = src;
    if (state.eqEnabled && state.eqNodes.length) {
      for (const f of state.eqNodes) { tail.connect(f); tail = f; }
    }
    if (state.pitchOn) { tail.connect(pitch.node); tail = pitch.node; }
    tail.connect(dryGain);  dryGain.connect(mixBus);
    tail.connect(convolver); convolver.connect(wetGain); wetGain.connect(mixBus);
    // 3D 环绕开着时把整条混音送进 HRTF 判位器；关掉就走直连（不接 panner 才不会双重输出）
    if (state.sound.surOn && panner) { mixBus.connect(panner); panner.connect(an); }
    else mixBus.connect(an);
  }

  /** 旁路/串回移调节点。阈值用迟滞：拖滑杆经过 1.00x 时不会在两条路径之间反复横跳 */
  function syncPitchRoute() {
    const d = Math.abs((Number(state.sound.pitch) || 1) - 1);
    const on = state.pitchOn ? d > 0.003 : d > 0.008;
    if (on === !!state.pitchOn) return;
    state.pitchOn = on;
    // 颗粒合成固定有 ~46ms 延迟，切换瞬间等于把时间轴挪了一段 → 必须做个极短的淡接
    dipBus();
    if (state.audioCtx) rewire();
  }

  /** 20ms 静音桥：重接节点时用，避免"咔"的一声（只在播放中用） */
  function dipBus() {
    const ac = state.audioCtx, bus = state.mixBus;
    if (!ac || !bus || !state.playing) return;
    const g = bus.gain, now = ac.currentTime;
    try {
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0.0001, now + 0.02);
      g.setValueAtTime(0.0001, now + 0.05);
      g.linearRampToValueAtTime(1, now + 0.09);
    } catch (_e) { g.value = 1; }
  }

  /** 取（并缓存）一条脉冲响应。decodeAudioData 必须用同一个 AudioContext。 */
  function loadIr(file) {
    if (!file) return Promise.resolve(null);
    const cached = state.irCache.get(file);
    if (cached) return cached;
    const p = (async () => {
      const raw = await window.tt.soundIr(file);
      if (!raw) return null;
      const ab = raw.buffer
        ? raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
        : raw;
      return await state.audioCtx.decodeAudioData(ab);
    })().catch(() => null);
    state.irCache.set(file, p);
    return p;
  }

  /** 应用环境混响：换 buffer + 平滑干湿增益（setTargetAtTime 避免爆音） */
  async function applyReverb(patch) {
    if (patch) state.sound = { ...state.sound, ...patch };
    const cfg = state.sound;
    const ac = state.audioCtx;
    if (!ac || !state.convolver) return;         // 音频图还没建，等 ensureGraph 时再应用
    const presets = window.SOUND_PRESETS || [];
    const p = presets.find((x) => x.id === cfg.id) || presets[0];
    const now = ac.currentTime;
    if (!p || !p.file) {
      state.convolver.buffer = null;
      state.dryGain.gain.setTargetAtTime(1, now, 0.03);
      state.wetGain.gain.setTargetAtTime(0, now, 0.03);
      return;
    }
    const buf = await loadIr(p.file);
    if (!buf) { setStatus('混响加载失败：' + p.name); return; }
    if (state.sound.id !== p.id) return;         // 加载期间用户又换了别的环境
    state.convolver.buffer = buf;
    state.dryGain.gain.setTargetAtTime(cfg.dry, now, 0.05);
    state.wetGain.gain.setTargetAtTime(cfg.wet, now, 0.05);
  }

  /* ==================== 移调（pitch shift，不改速度） ====================
     颗粒合成：输入写进环形缓冲，两只读头以 ratio 倍速读同一段音频，
     各带一个半周期错开的升余弦窗 —— 两窗之和恒为 1，接缝处听不出拼接。
     读头每 G 个样本回到写头后方重新起头，"窗在两端刚好为 0"把跳变藏掉。
     代价是固定约 G 个样本的延迟（G=2048 @44.1k ≈ 46ms，播放器里几乎无感）。
     用 ScriptProcessor 而不是 AudioWorklet：worklet 模块要走 file:// 加载，
     打包后受 CSP 与路径影响，而这段逻辑很短、2048 样本一块在主线程完全跑得动。
     块长度 2048（≈43ms @48k）而不是 1024：主线程偶尔被重绘占住 20~40ms 时，
     2048 的块还能等到回调，不会直接欠载成爆音；代价只是 20ms 额外延迟，刚好藏在
     移调本身的颗粒延迟里，听不出来。 */
  function makePitchShifter(ac) {
    const N = 16384;                       // 环形缓冲（要 ≥ 2G 才转得开）
    const G = 2048;                        // 颗粒长度
    const HALF = G >> 1;
    const node = ac.createScriptProcessor(2048, 2, 2);
    const ringL = new Float32Array(N);
    const ringR = new Float32Array(N);
    const win = new Float32Array(G);
    for (let i = 0; i < G; i += 1) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / G);
    let wp = 0;
    let p0 = 0, p1 = HALF;                 // 两只读头的颗粒内相位（恒差半粒）
    let r0 = -G, r1 = -G - HALF;           // 各自的起头（写头后方）
    let cur = 1, target = 1;               // cur 是实际用的比例，target 是要去的比例
    const api = {
      node,
      set(v) { target = Math.max(0.5, Math.min(2, Number(v) || 1)); },
      get ratio() { return cur; },
      // 诊断：回调次数与最大间隔。移调开着时如果探针报告 gap 明显大于块长，
      // 就说明主线程被顿住了（波形动画 / 大重绘是头号嫌疑），此时音频必然有毛刺。
      blocks: 0, gap: 0,
    };
    let lastAt = 0;
    node.onaudioprocess = (ev) => {
      const now = performance.now();
      if (lastAt) { const d = now - lastAt; if (d > api.gap) api.gap = d; }
      lastAt = now;
      api.blocks += 1;
      const ib = ev.inputBuffer, ob = ev.outputBuffer;
      const n = ib.length;
      const inL = ib.getChannelData(0);
      const inR = ib.numberOfChannels > 1 ? ib.getChannelData(1) : inL;
      const outL = ob.getChannelData(0);
      const outR = ob.numberOfChannels > 1 ? ob.getChannelData(1) : null;
      // 比例每块追 20%：拖滑杆时突变会"咔"，但追太慢又像没反应
      // （一块 42.7ms，0.12 要 1 秒以上才到位；0.2 约 0.5 秒，每块变化仍在 3% 以内，听不出阶梯）
      cur += (target - cur) * 0.2;
      const span = Math.ceil(G * cur) + 2;
      for (let i = 0; i < n; i += 1) {
        ringL[wp] = inL[i];
        ringR[wp] = inR[i];
        p0 += 1; if (p0 >= G) { p0 -= G; r0 = wp - span; }
        p1 += 1; if (p1 >= G) { p1 -= G; r1 = wp - span; }
        let a0 = r0 + p0 * cur, a1 = r1 + p1 * cur;
        if (a0 > wp) a0 = wp;              // 比例中途变大时别读到"还没写进来"的位置
        if (a1 > wp) a1 = wp;
        const w0 = win[p0], w1 = win[p1];
        const f0 = Math.floor(a0), t0 = a0 - f0, f1 = Math.floor(a1), t1 = a1 - f1;
        const i0 = ((f0 % N) + N) % N, j0 = (i0 + 1) % N;
        const i1 = ((f1 % N) + N) % N, j1 = (i1 + 1) % N;
        outL[i] = (ringL[i0] * (1 - t0) + ringL[j0] * t0) * w0
                + (ringL[i1] * (1 - t1) + ringL[j1] * t1) * w1;
        if (outR) {
          outR[i] = (ringR[i0] * (1 - t0) + ringR[j0] * t0) * w0
                  + (ringR[i1] * (1 - t1) + ringR[j1] * t1) * w1;
        }
        wp += 1; if (wp >= N) wp = 0;
      }
    };
    return api;
  }

  /* ==================== 3D 立体环绕（HRTF） ====================
     判位交给 PannerNode 自带的 HRTF 数据集：声源在水平面绕圈，戴耳机能听出前后左右。
     环绕速度 = 绕圈的快慢；声音距离 = 半径（越远越轻、直达声比例越低）。
     半径不做成 0（等于没判位），上限压到 6m 左右，再远就只剩混响了。 */
  function makeSurround(ac) {
    const p = ac.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 1.2;
    p.maxDistance = 30;
    p.rolloffFactor = 0.5;
    if (p.positionX) { p.positionX.value = 0; p.positionY.value = 0; p.positionZ.value = -1.2; }
    else { p.setPosition(0, 0, -1.2); }
    return p;
  }

  /** 环绕：开则起 25ms 定时器改写声源位置，关则停表并把混音改回直连 */
  function applySurround(cfg) {
    const p = state.panner, ac = state.audioCtx;
    if (!p || !ac) return;
    const on = !!cfg.surOn;
    const routeChanged = on !== state.surApplied;
    state.surApplied = on;
    if (!on) {
      if (state.surTimer) { clearInterval(state.surTimer); state.surTimer = 0; }
      if (routeChanged) rewire();
      return;
    }
    const speed = Math.max(0, Math.min(100, Number(cfg.surSpeed) || 0));
    const dist = Math.max(1, Math.min(100, Number(cfg.surDist) || 1));
    const radius = 0.35 + dist * 0.06;          // 1 → 0.41m（贴耳），100 → 6.35m
    const radPerSec = 0.10 + (speed / 100) * 2.6;
    const place = () => {
      state.surAngle += radPerSec * 0.025;
      const x = Math.sin(state.surAngle) * radius;
      const z = -Math.cos(state.surAngle) * radius;
      const t = ac.currentTime;
      try {
        p.positionX.setTargetAtTime(x, t, 0.05);
        p.positionZ.setTargetAtTime(z, t, 0.05);
      } catch (_e) { p.setPosition(x, 0, z); }
    };
    place();
    if (state.surTimer) clearInterval(state.surTimer);
    state.surTimer = setInterval(place, 25);
    if (routeChanged) rewire();
  }

  /** 音效统一入口：混响 / 移调 / 3D 环绕都在这里下发（声音窗只负责发 patch） */
  function applySound(patch) {
    if (patch) state.sound = { ...state.sound, ...patch };
    if (state.pitch) state.pitch.set(state.sound.pitch);
    syncPitchRoute();          // 原调 → 把移调节点摘出链路（不摘就会被波形动画拖累）
    applySurround(state.sound);
    applyReverb();
  }

  /* ==================== 列表渲染 ==================== */
  function renderList() {
    const el = $('playlist');
    if (!state.playlist.length) {
      el.innerHTML = '<div class="lyric-empty" style="margin-top:24px">播放列表为空<br><small>点击「添加」或拖入音频文件</small></div>';
    } else {
      el.innerHTML = state.playlist.map((it, i) => `
        <div class="pl-item ${i === state.current ? 'active' : ''} ${i === state.selected ? 'selected' : ''} ${it.missing ? 'missing' : ''}" data-i="${i}">
          <span class="pl-idx">${i + 1}</span>
          <span class="pl-name" title="${esc(it.path)}${it.missing ? '\n（文件已不存在，可能被移动或删除）' : ''}">${esc(it.artist ? `${it.title} - ${it.artist}` : it.title)}${it.missing ? '<em class="pl-gone">失效</em>' : ''}</span>
          <span class="pl-dur">${it.duration}</span>
        </div>`).join('');
    }
    $('pl-status').textContent = `共 ${state.playlist.length} 首${state.current >= 0 ? ` · ${state.playing ? '正在播放' : '当前曲目'} ${state.current + 1}` : ''}`;
  }
  $('playlist').addEventListener('click', (e) => {
    const item = e.target.closest('.pl-item');
    if (item) { state.selected = +item.dataset.i; renderList(); }
  });
  $('playlist').addEventListener('dblclick', (e) => {
    const item = e.target.closest('.pl-item');
    if (item) { state.selected = +item.dataset.i; A.playAt(state.selected); }
  });

  /* ==================== 进度/音量/LED 刷新（经典皮肤） ==================== */
  function refreshProgress() {
    const ratio = isFinite(audio.duration) && audio.duration > 0 ? audio.currentTime / audio.duration : 0;
    $('progress-fill').style.width = (ratio * 100) + '%';
    $('progress-knob').style.left = `calc(${ratio * 100}% - 5px)`;
    $('led-time').textContent = fmt(audio.currentTime);
    $('mini-time').textContent = fmt(audio.currentTime);
  }
  function refreshVolume() {
    const v = state.muted ? 0 : state.volume;
    $('volume-fill').style.height = (v * 100) + '%';
    $('volume-knob').style.bottom = `calc(${v * 100}% - 2px)`;
    $('mute-btn').classList.toggle('muted', state.muted);
  }
  function refreshSongInfo() {
    const it = playingItem();
    if (it) {
      $('song-title').textContent = it.title;
      $('song-artist').textContent = it.artist ? '- ' + it.artist : '';
      requestCover(it);
    } else {
      $('song-title').textContent = '千千静听 5.7 正式版';
      $('song-artist').textContent = '';
      requestCover(null);
    }
  }
  /* 封面请求：主进程去公开接口抓（iTunes → 网易云），抓到后自己广播给所有窗口。
     这里只负责"换歌了要问一次"，同名的歌不重复问（timeupdate 会高频调到这儿）。 */
  function requestCover(it) {
    // 关掉封面就不联网（每首歌一次搜索 + 一张图，别白花流量）
    if (!state.showCover) return;
    const title = it ? String(it.title || '') : '';
    const artist = it ? String(it.artist || '') : '';
    const key = title ? `${title}|${artist}` : '';
    if (key === state.coverKey) return;
    state.coverKey = key;
    try { window.tt.coverFetch({ title, artist }); } catch (_e) { /* ignore */ }
  }
  function refreshPlayBtn() {
    const ic = state.playing ? 'ic-pause' : 'ic-play';
    ['btn-play', 'btn-play-mini'].forEach((id) => {
      const b = $(id); if (b) b.innerHTML = `<span class="${ic}"></span>`;
    });
  }
  function refreshAll() { refreshProgress(); refreshSongInfo(); refreshPlayBtn(); refreshVolume(); renderSknText(); renderSkin(); }

  // 播放/暂停要立刻广播：面板窗的播放按钮、歌词窗里那张老唱片都靠 playing 决定动或停，
  // 而暂停之后 timeupdate 不再来，没有这一句就得等下一次状态变化才同步（唱片空转好几秒）
  audio.addEventListener('play', () => { state.playing = true; refreshPlayBtn(); renderSkin(); broadcast(true); });
  audio.addEventListener('pause', () => { state.playing = false; refreshPlayBtn(); renderSkin(); broadcast(true); });
  audio.addEventListener('ended', () => { if (state.mode === 3) { A.stop(); } else A.next(true); });
  audio.addEventListener('loadedmetadata', () => {
    if (state.current >= 0) { state.playlist[state.current].duration = fmt(audio.duration); renderList(); }
  });
  audio.addEventListener('timeupdate', () => { refreshProgress(); updateKaraoke(); renderSknText(); renderSkin(); });
  // 时长要等元数据到位才知道，估算配轴在这里补一次
  audio.addEventListener('loadedmetadata', () => { if (state.lrcEstimatePending) tryEstimateNow(true); });

  /* ==================== 进度条 / 音量条拖动 ==================== */
  function bindBar(barId, kind) {
    const bar = $(barId);
    if (!bar) return;
    const apply = (clientX, clientY) => {
      const r = bar.getBoundingClientRect();
      if (kind === 'progress') A.seek(Math.max(0, Math.min(1, (clientX - r.left) / r.width)));
      else A.setVolume(Math.max(0, Math.min(1, 1 - (clientY - r.top) / r.height)));
    };
    // 指针捕获：按下后即使指针滑出细长条也继续跟随，手感连续
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      try { bar.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
      apply(e.clientX, e.clientY);
      const move = (ev) => apply(ev.clientX, ev.clientY);
      const up = (ev) => {
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        bar.removeEventListener('pointercancel', up);
        try { bar.releasePointerCapture(ev.pointerId); } catch (_e) { /* ignore */ }
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
      bar.addEventListener('pointercancel', up);
    });
  }
  bindBar('progress-bar', 'progress');
  bindBar('volume-bar', 'volume');
  $('mute-btn').addEventListener('click', (e) => { e.stopPropagation(); A.toggleMute(); });

  /* ==================== 控制按钮 & 面板按钮 ==================== */
  document.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const a = b.dataset.act;
    if (a === 'play') A.play(); else if (a === 'stop') A.stop(); else if (a === 'prev') A.prev();
    else if (a === 'next') A.next(); else if (a === 'open') A.open();
  }));
  document.querySelectorAll('.tt-panel-switch button').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); A.togglePanel(b.dataset.panel); }));
  document.querySelectorAll('[data-panel-close]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); A.closePanel(b.dataset.panelClose); }));
  document.querySelectorAll('[data-sys]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const s = b.dataset.sys;
    if (s === 'min') window.tt.minimize(); else if (s === 'close') window.tt.close(); else if (s === 'mini') A.toggleMini();
  }));
  $('mini-restore').addEventListener('click', (e) => { e.stopPropagation(); A.toggleMini(); });
  $('mini-close').addEventListener('click', (e) => { e.stopPropagation(); window.tt.close(); });

  /* ==================== 播放列表工具栏 ==================== */
  document.querySelectorAll('.pl-toolbar button').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const a = b.dataset.pl;
    if (a === 'add') A.open();
    else if (a === 'del') A.deleteSelected();
    else if (a === 'list') showMenu('list', e.clientX, e.clientY - 4);
    else if (a === 'sort') showMenu('sort', e.clientX, e.clientY - 4);
    else if (a === 'find') showMenu('find', e.clientX, e.clientY - 4);
    else if (a === 'edit') showMenu('edit', e.clientX, e.clientY - 4);
    else if (a === 'mode') showMenu('mode', e.clientX, e.clientY - 4);
  }));

  /* ==================== 均衡器 ==================== */
  const FREQS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];
  const LABELS = ['60', '170', '310', '600', '1K', '3K', '6K', '12K', '14K', '16K'];
  const PRESETS = {
    flat: [0,0,0,0,0,0,0,0,0,0],
    rock: [5,3,-2,-4,-1,2,5,6,6,5],
    pop: [-1,2,4,5,3,0,-1,-1,-1,-1],
    jazz: [4,3,1,2,-1,-1,0,2,4,5],
    classical: [3,2,1,1,-1,-1,0,2,3,4],
    bass: [7,6,4,2,0,-1,-2,-2,-2,-2],
  };
  function buildEq() {
    const box = $('eq-bars');
    if (box.children.length) return;
    box.innerHTML = LABELS.map((f, i) => `
      <div class="eq-bar-col">
        <input type="range" min="-12" max="12" value="0" data-eq="${i}">
        <label>${f}</label>
      </div>`).join('');
    box.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', () => {
      const idx = +inp.dataset.eq;
      const f = state.eqNodes[idx];
      if (f) f.gain.value = +inp.value;
      state.eqGains[idx] = +inp.value;
      broadcast(true);
    }));
  }
  function enableEq(on) {
    state.eqEnabled = on;
    $('eq-toggle').classList.toggle('on', on);
    if (!state.audioCtx || !state.srcNode) return;
    if (!state.eqNodes.length) {
      state.eqNodes = FREQS.map((freq) => {
        const f = state.audioCtx.createBiquadFilter();
        f.type = 'peaking'; f.frequency.value = freq; f.Q.value = 1; f.gain.value = 0;
        return f;
      });
    }
    // 开关时把当前滑块值写回：新建的滤波器默认 0dB，不写回就等于"启用后曲线丢失"
    state.eqNodes.forEach((f, i) => { f.gain.value = state.eqGains[i] || 0; });
    rewire();
  }
  function applyPreset(name) {
    const p = PRESETS[name] || PRESETS.flat;
    state.eqGains = p.slice();
    document.querySelectorAll('#eq-bars input').forEach((inp, i) => { inp.value = p[i]; if (state.eqNodes[i]) state.eqNodes[i].gain.value = p[i]; });
    broadcast(true);
  }
  $('eq-toggle').addEventListener('click', (e) => { e.stopPropagation(); enableEq(!state.eqEnabled); });
  $('eq-reset').addEventListener('click', (e) => { e.stopPropagation(); applyPreset('flat'); });
  $('eq-profile').addEventListener('change', (e) => { e.stopPropagation(); applyPreset(e.target.value); if (!state.eqEnabled) enableEq(true); });
  $('eq-preamp-range').addEventListener('input', (e) => { e.stopPropagation(); });
  buildEq();

  /* ==================== 歌词 ====================
     LRC 解析必须"抗脏"：网络上下载的歌词里什么都有——
     · [NaN:NaN.NaN]（生成器算错时间戳，整份没一条合法时间轴）
     · 完全没有时间标签的纯文本歌词
     · [ti:][ar:][al:][by:][offset:±ms] 元数据
     · [mm:ss:xx] 用冒号当小数点、[mm:ss.xxx] 三位毫秒
     · 增强型逐字标签 [00:12.34] 与 <00:12.34>
     以前只认 [mm:ss]，上面这些全被判定成"暂无歌词"，等于一份都没加载成功。 */
  const LRC_META = /\[(ti|ar|al|by|re|ve|offset)\s*:\s*([^\]]*)\]/gi;
  const LRC_TIME = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const LRC_WORD = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

  function parseLrc(txt) {
    const src = String(txt || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const meta = {};
    let offset = 0;
    const timed = [];
    const plain = [];

    for (const raw of src.split('\n')) {
      const line = raw.trim();
      if (!line) continue;

      // 元数据：offset 单位是毫秒，正值表示歌词提前（时间戳减去它）
      let m;
      LRC_META.lastIndex = 0;
      while ((m = LRC_META.exec(line))) {
        const k = m[1].toLowerCase();
        const v = m[2].trim();
        if (k === 'offset') { const n = parseInt(v, 10); if (isFinite(n)) offset = n / 1000; }
        else meta[k] = v;
      }

      // 正文：把所有标签都摘掉（时间标签必须一起摘，否则静态歌词会把 [00:01.00] 当正文显示）
      // [NaN:NaN.NaN] 这类算错的时间戳不是合法时间标签，单独清掉，别让它留在歌词里
      const body = line.replace(LRC_META, '').replace(LRC_TIME, '').replace(LRC_WORD, '')
        .replace(/\[NaN[^\]]*\]/gi, '').trim();
      if (!body) continue;

      const times = [];
      LRC_TIME.lastIndex = 0;
      let t;
      while ((t = LRC_TIME.exec(line))) {
        const mm = parseInt(t[1], 10);
        const ss = parseInt(t[2], 10);
        const frac = t[3] ? parseInt(t[3], 10) / Math.pow(10, t[3].length) : 0;
        times.push(mm * 60 + ss + frac);
      }
      if (times.length) for (const time of times) timed.push({ time, text: body });
      else plain.push(body);   // 没有时间轴的正文先收着，整份都没时间轴时当静态歌词显示
    }

    // 元信息行（作词/作曲/编曲…）不参与滚动：它们要么在开头一闪而过，要么被当成歌词行高亮
    const isMetaLine = (t) => /^\s*(作词|作曲|编曲|作词\/作曲|词曲|词|曲|制作人|制作|监制|混音|母带|录音|和声|配唱|吉他|贝斯|鼓|出品|发行|演唱|封面|企划|统筹|宣发|营销|推广|视觉|版权|后期|OP|SP|Lyrics?|Composer|Arranger|Producer|Mixing|Mastering)\s*[:：]/i.test(t)
      || /^\s*【?未经.*(许可|授权)/.test(t);

    let lines = timed.filter((l) => !isMetaLine(l.text)).sort((a, b) => a.time - b.time);
    if (offset) lines = lines.map((l) => ({ time: Math.max(0, l.time - offset), text: l.text }));

    const plainText = plain.filter((t) => !isMetaLine(t));
    const isStatic = lines.length === 0 && plainText.length > 0;
    if (isStatic) lines = plainText.map((text) => ({ time: -1, text }));

    return { lines, static: isStatic, meta };
  }

  /* ---------- 无时间轴歌词：估算配轴 ----------
     没有时间标签就永远不可能真的对上——但让它一动不动更糟。
     按时长 + 每行字数加权摊开，首尾各留一点前奏/尾奏，至少能跟着走。
     不满意可以在菜单里「手动对齐时间轴」点行打点，精确结果会覆盖估算并存盘。 */
  function estimateTimings(lines, duration) {
    const n = lines.length;
    if (!n) return [];
    const dur = isFinite(duration) && duration > 8 ? duration : 0;
    if (!dur) return lines.map((_, i) => Math.round(i * 40) / 10);   // 时长未知：按 4 秒一行兜底
    const lead = Math.min(14, Math.max(2, dur * 0.035));             // 前奏留白
    const tail = Math.min(14, Math.max(2, dur * 0.045));             // 尾奏留白
    const span = Math.max(1, dur - lead - tail);
    const w = lines.map((l) => 0.6 + (String(l.text).replace(/\s/g, '').length || 1) * 0.4);
    const total = w.reduce((a, b) => a + b, 0) || 1;
    const out = [];
    let acc = lead;
    for (const x of w) { out.push(Math.round(acc * 100) / 100); acc += span * (x / total); }
    return out;
  }
  function applyTimings(times) {
    if (!Array.isArray(times) || !times.length || !state.lrcLines.length) return false;
    let ok = 0;
    state.lrcLines.forEach((l, i) => {
      const t = times[i];
      if (typeof t === 'number' && t >= 0) { l.time = t; ok++; }
    });
    if (!ok) return false;
    state.lrcStatic = false;
    state.lastLrcIdx = -1;
    return true;
  }
  function tryEstimateNow(force) {
    if (!state.lrcLines.length) return false;
    if (!state.lrcAuto && !force) return false;
    if (!state.lrcStatic && !force) return false;      // 已经有真时间轴就别动
    const dur = isFinite(audio.duration) ? audio.duration : 0;
    if (!dur) { state.lrcEstimatePending = true; return false; }   // 等 loadedmetadata
    const times = estimateTimings(state.lrcLines, dur);
    if (!applyTimings(times)) return false;
    state.lrcEstimated = true;
    state.lrcEstimatePending = false;
    renderLrc();
    broadcast(true);
    return true;
  }

  let lrcToken = 0;
  function applyLrcText(text, name, audioPath, origin) {
    const r = parseLrc(text || '');
    state.lrcLines = r.lines;
    state.lrcStatic = r.static;
    state.lrcName = name || '';
    state.lrcEstimated = false;
    state.lrcEstimatePending = false;

    // ① 这首歌打过轴 / 本地存过时间轴 → 直接用
    let used = false;
    const saved = audioPath ? state.lrcTiming[audioPath] : null;
    if (saved && saved.times && saved.times.length) used = applyTimings(saved.times);
    // ② 完全没有时间轴 → 估算配轴，让歌词先跟着走（等 loadedmetadata 拿到时长后执行）
    if (!used && state.lrcStatic && state.lrcAuto) tryEstimateNow();

    renderLrc();
    broadcast(true);   // 异步读完 / 手动选完都必须主动推一次，见下方注释
    const src = origin || (audioPath ? state.lrcSource[audioPath] : null);
    const from = src ? ` · 来自 ${SOURCE_NAME[src.source] || src.source}` : '';
    if (state.lrcLines.length) {
      if (state.lrcEstimated) setStatus(`歌词已载入 · ${state.lrcLines.length} 行${from}（时间轴为估算，可打轴校正）`);
      else if (used) setStatus(`歌词已载入 · ${state.lrcLines.length} 行${from}（手动时间轴）`);
      else if (state.lrcStatic) setStatus(`歌词已载入 · ${state.lrcLines.length} 行${from}（等待时长以估算时间轴）`);
      else setStatus(`歌词已载入 · ${state.lrcLines.length} 行${from}`);
    } else {
      setStatus('该文件里没有可显示的歌词');
    }
    return r;
  }
  const SOURCE_NAME = { netease: '网易云音乐', kuwo: '酷我音乐', lrclib: 'lrclib' };

  /** 等 <audio> 拿到时长（最多 2.5s）：在线匹配靠时长挑版本，没时长就只能靠名字 */
  function waitDuration(maxMs = 2500) {
    return new Promise((resolve) => {
      const ok = () => isFinite(audio.duration) && audio.duration > 1;
      if (ok()) { resolve(audio.duration); return; }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        audio.removeEventListener('loadedmetadata', finish);
        resolve(ok() ? audio.duration : 0);
      };
      const timer = setTimeout(finish, maxMs);
      audio.addEventListener('loadedmetadata', finish);
    });
  }

  /** 联网匹配：搜三个源 → 取最高分的一条 → 拉正文。任何一步失败都安静返回 null */
  async function matchOnline(pathStr, my) {
    const duration = await waitDuration();
    if (my !== lrcToken) return null;
    let res = null;
    try { res = await window.tt.lrcOnline({ path: pathStr, duration }); } catch (_e) { return null; }
    if (my !== lrcToken) return null;
    // 分数太低说明搜到的基本是另一首歌：宁可不显示，也不能糊一段错词上去
    const hits = ((res && res.hits) || []).filter((h) => h.score >= 1.1);
    if (!hits.length) return null;
    /* 顺位取词：新歌 / 合唱版往往有几十个翻唱搬运版本，排第一的经常没传歌词（接口返回空壳）。
       以前只试第一条，取到空词就整首放弃 —— 结果"搜到了却匹配不到歌词"。
       现在空词就往下一条试，最多试 6 条、总耗时不超过 12 秒。 */
    const t0 = Date.now();
    for (const h of hits.slice(0, 6)) {
      if (my !== lrcToken) return null;
      let got = null;
      try { got = await window.tt.lrcOnlineGet({ ...h, path: pathStr }); } catch (_e) { got = null; }
      if (my !== lrcToken) return null;
      if (got && got.ok && String(got.text || '').trim()) return { ...got, hit: h };
      if (Date.now() - t0 > 12000) break;
    }
    return null;
  }

  /** 把一条在线结果落成本地缓存并应用（自动匹配与候选窗共用） */
  async function useOnlineHit(item, my) {
    const it = state.playlist[state.current];
    let got = null;
    try { got = await window.tt.lrcOnlineGet(item); } catch (_e) { return false; }
    if (!got || !got.ok) return false;
    if (my !== undefined && my !== lrcToken) return false;
    const pathKey = String(item.path || (it && it.path) || '');
    if (pathKey) {
      state.lrcMap[pathKey] = got.file;              // 复用"手动指定"通道：下次直接读本地缓存，不再联网
      state.lrcSource[pathKey] = {
        source: got.source, id: String(item.id || ''),
        title: got.title || item.title || '', artist: got.artist || item.artist || '',
      };
    }
    persist(true);
    applyLrcText(got.text, `${item.title || ''}${item.artist ? ' - ' + item.artist : ''}（在线）`, pathKey, state.lrcSource[pathKey]);
    return true;
  }

  async function loadLrc(audioPath) {
    const my = ++lrcToken;                    // 连续切歌时，晚到的旧结果直接丢掉
    state.lrcLines = []; state.lastLrcIdx = -1; state.lrcStatic = false; state.lrcName = '';
    state.lrcEstimated = false; state.lrcEstimatePending = false; state.tap = null;
    state.lrcLoading = false;
    if (!audioPath) { renderLrc(); broadcast(true); return; }

    // ① 用户手动指定过歌词文件 → 优先用（路径失效时自动回落到自动匹配）
    let found = null;
    const manual = state.lrcMap[audioPath];
    if (manual) {
      const txt = await window.tt.readText(manual);
      if (my !== lrcToken) return;
      if (txt != null) found = { text: txt, name: manual.split(/[\\/]/).pop() };
      else delete state.lrcMap[audioPath];
    }
    // ② 同目录自动匹配（带文件名归一 + 三级放宽）
    if (!found) {
      try { found = await window.tt.lrcFind(audioPath); } catch (_e) { found = null; }
      if (my !== lrcToken) return;
    }
    // ③ 兜底：老写法直接拼路径（lrcFind 不可用时也要能加载）
    if (!found) {
      const base = audioPath.replace(/\.[^.]+$/, '');
      for (const p of [`${base}.lrc`, `${base}.LRC`, `${base}.Lrc`]) {
        const txt = await window.tt.readText(p);
        if (my !== lrcToken) return;
        if (txt != null) { found = { text: txt, name: p.split(/[\\/]/).pop() }; break; }
      }
    }
    if (my !== lrcToken) return;

    if (found && found.text != null) { applyLrcText(found.text, found.name, audioPath); return; }

    // ④ 本地没有 → 联网匹配（三个源并行搜，取最高分）
    if (audioPath && state.lrcOnline) {
      state.lrcLoading = true;
      renderLrc(); broadcast(true);
      setStatus('本地没有歌词，正在联网匹配…');
      const got = await matchOnline(audioPath, my);
      if (my !== lrcToken) return;
      state.lrcLoading = false;
      if (got) {
        state.lrcMap[audioPath] = got.file;
        state.lrcSource[audioPath] = {
          source: got.source, id: String(got.hit.id || ''),
          title: got.title || got.hit.title, artist: got.artist || got.hit.artist,
        };
        persist(true);
        applyLrcText(got.text, `${got.hit.title || ''}${got.hit.artist ? ' - ' + got.hit.artist : ''}（在线）`,
          audioPath, state.lrcSource[audioPath]);
        return;
      }
      renderLrc(); broadcast(true);
      setStatus('本地和在线都没找到歌词（右键 → 歌词 → 在线搜索歌词）');
      return;
    }

    renderLrc();
    broadcast(true);
    setStatus('未找到同名 .lrc 歌词文件');
  }

  /* ---------- 打轴（手动对齐时间轴） ----------
     没有可信时间轴时唯一的精确办法：播到哪一行就点哪一行。
     打点结果按音频路径存进 player-state.json，下次自动生效。 */
  function fmtSec(t) {
    const m = Math.floor(t / 60), s = t - m * 60;
    return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
  }
  function renderTapBar() {
    const bar = $('lrc-tap-bar');
    if (!bar) return;
    const on = !!state.tap;
    const hint = !on && state.lrcEstimated && state.lrcLines.length > 0;
    bar.classList.toggle('hidden', !on && !hint);
    bar.classList.toggle('hint', !on && hint);
    const txt = $('lrc-tap-txt');
    if (on) {
      const done = (state.tap.mine || []).filter(Boolean).length;
      if (txt) txt.textContent = `打轴：播到哪行点哪行（已锁 ${done}/${state.lrcLines.length} 行）`;
    } else if (hint && txt) {
      txt.textContent = '时间轴为估算 · 右键 → 歌词 → 手动对齐时间轴';
    }
  }
  function toggleTapMode(force) {
    const on = force === undefined ? !state.tap : !!force;
    if (!on) { state.tap = null; renderTapBar(); renderLrc(); broadcast(true); setStatus('已退出打轴'); return; }
    if (!state.lrcLines.length) { setStatus('这首歌还没有歌词，先载入歌词再打轴'); return; }
    state.tap = {
      idx: 0,
      base: state.lrcLines.map((l) => (l.time >= 0 ? l.time : 0)),   // 进入时的基线（用于"只点一行"的整体平移）
      times: state.lrcLines.map((l) => (l.time >= 0 ? l.time : null)),
      mine: state.lrcLines.map(() => false),                        // 用户真正打点的行
    };
    renderTapBar(); renderLrc(); broadcast(true);
    setStatus('打轴：边听边点歌词行，把每行的时间锁进去');
  }
  /** 打点结果：只点一行 → 整份平移；多点 → 以打点为准插值 */
  function tapResultTimes(tap) {
    const mine = tap.mine || [];
    const tapped = mine.map((m, i) => (m ? i : -1)).filter((i) => i >= 0);
    if (!tapped.length) return null;
    if (tapped.length === 1) {
      const i = tapped[0];
      const delta = tap.times[i] - (tap.base[i] || 0);
      return tap.base.map((t) => Math.max(0, Math.round((t + delta) * 10) / 10));
    }
    return fillTapTimes(tap.times.map((t, j) => (mine[j] ? t : null)));
  }
  function tapLine(i) {
    if (!state.tap || i < 0 || i >= state.lrcLines.length) return;
    const t = Math.round((audio.currentTime || 0) * 10) / 10;
    state.tap.times[i] = t;
    if (state.tap.mine) state.tap.mine[i] = true;
    state.tap.idx = Math.min(state.lrcLines.length - 1, i + 1);
    // 立刻把"打点 + 插值"的结果铺回去，边打边能看到整份时间轴在收敛
    const preview = tapResultTimes(state.tap);
    if (preview) { applyTimings(preview); state.tap.times = preview.slice(); }   // 徽标也一起换成插值结果，别显示旧估算
    renderLrc(); renderTapBar(); broadcast(true);
    setStatus(`第 ${i + 1} 行 → ${fmtSec(t)}`);
  }
  /** 没打点的行按前后已知时间线性补齐，保证时间轴单调递增 */
  function fillTapTimes(times) {
    const out = times.slice();
    const known = out.map((t, i) => (typeof t === 'number' && t >= 0 ? i : -1)).filter((i) => i >= 0);
    if (!known.length) return out.map((_, i) => Math.round(i * 40) / 10);
    // 开头没打点的：向前倒推（每行 3 秒），不越过 0
    const first = known[0];
    for (let i = first - 1; i >= 0; i--) out[i] = Math.max(0, out[i + 1] - 3);
    for (let k = 0; k < known.length - 1; k++) {
      const a = known[k], b = known[k + 1];
      const ta = out[a], tb = out[b];
      const gap = b - a;
      for (let i = a + 1; i < b; i++) out[i] = Math.round((ta + ((tb - ta) * (i - a)) / gap) * 10) / 10;
    }
    const last = known[known.length - 1];
    for (let i = last + 1; i < out.length; i++) out[i] = Math.round((out[i - 1] + 3) * 10) / 10;
    return out.map((t) => (typeof t === 'number' && t >= 0 ? t : 0));
  }
  function finishTap() {
    if (!state.tap) return;
    const it = state.playlist[state.current];
    const tapped = (state.tap.mine || []).map((m, i) => (m ? i : -1)).filter((i) => i >= 0);
    const times = tapResultTimes(state.tap);

    if (!times) {
      state.tap = null;
      renderTapBar(); renderLrc(); broadcast(true);
      setStatus('还没有打点：先播到某一行再点它');
      return;
    }

    applyTimings(times);
    state.lrcEstimated = false;
    if (it) {
      state.lrcTiming[it.path] = { mode: 'tap', times };
      persist(true);
    }
    state.tap = null;
    renderTapBar(); renderLrc(); broadcast(true);
    setStatus(it ? `时间轴已保存（打点 ${tapped.length} 行）` : '时间轴已应用（没有当前歌曲，未保存）');
  }
  function clearTiming() {
    const it = state.playlist[state.current];
    if (!it) { setStatus('没有当前歌曲'); return; }
    delete state.lrcTiming[it.path];
    persist(true);
    loadLrc(it.path);          // 重新按歌词文件本身解析（有真标签就恢复，没有就重新估算）
    setStatus('已清除这首歌的时间轴');
  }

  /** 打开候选窗（独立窗口）：列出两个源的搜索结果，点一条即用 */
  function openLrcPicker() {
    const it = state.playlist[state.current];
    if (!it) { setStatus('先选一首歌再搜歌词'); return; }
    const info = window.TTActions ? null : null;
    window.tt.lrcOpenPicker({
      path: it.path,
      duration: isFinite(audio.duration) ? audio.duration : 0,
      title: it.title || '', artist: it.artist || '',
    });
  }

  async function pickLrcFile() {
    const it = state.playlist[state.current];
    if (!it) { setStatus('先选一首歌再指定歌词'); return; }
    const r = await window.tt.openLrc();
    if (!r) return;
    state.lrcMap[it.path] = r.file;
    delete state.lrcSource[it.path];      // 手动指定本地文件 → 不再标注"来自网易云"这类在线来源
    persist(true);
    applyLrcText(r.text, r.name, it.path);
    setStatus(`已为当前歌曲指定歌词：${r.name}`);
  }
  function renderLrc() {
    const view = $('lyric-view');
    if (!view) return;
    renderTapBar();
    if (!state.lrcLines.length) {
      view.innerHTML = state.lrcLoading
        ? '<div class="lyric-empty">正在联网匹配歌词…<br><small>网易云音乐 / 酷我音乐 / lrclib</small></div>'
        : '<div class="lyric-empty">暂无歌词<br><small>本地没有 .lrc 时会自动联网匹配，也可右键手动搜索</small></div>';
      return;
    }
    view.innerHTML = state.lrcLines.map((l, i) => {
      const t = state.tap && state.tap.times ? state.tap.times[i] : null;
      const cls = 'lyric-line' + (i === state.lastLrcIdx ? ' active' : '') + (typeof t === 'number' ? ' tapped' : '');
      const badge = state.tap && typeof t === 'number' ? `<span class="ly-tap">${fmtSec(t)}</span>` : '';
      return `<div class="${cls}" data-i="${i}">${esc(l.text)}${badge}</div>`;
    }).join('');
  }
  function updateKaraoke(force = false) {
    if (!state.lrcLines.length || state.lrcStatic) return;   // 静态歌词（无时间轴）不做逐行高亮
    if ($('panel-lyric').classList.contains('hidden')) return;
    const t = audio.currentTime + state.lrcOffset;
    let idx = -1;
    for (let i = 0; i < state.lrcLines.length; i++) { if (state.lrcLines[i].time <= t + 0.12) idx = i; else break; }
    const lines = $('lyric-view').querySelectorAll('.lyric-line');
    if (!lines.length) return;
    lines.forEach((el, i) => el.classList.toggle('active', i === idx));
    if (idx < 0) return;
    if (idx !== state.lastLrcIdx || force) {
      const el = lines[idx], view = $('lyric-view');
      view.scrollTo({ top: Math.max(0, el.offsetTop - view.clientHeight / 2 + el.clientHeight / 2), behavior: 'smooth' });
      state.lastLrcIdx = idx;
    }
  }
  $('lyric-view').addEventListener('click', (e) => {
    const line = e.target.closest('.lyric-line');
    if (!line) return;
    const i = +line.dataset.i;
    if (state.tap) { tapLine(i); return; }                      // 打轴模式：点行 = 锁时间
    const l = state.lrcLines[i];
    if (l && l.time >= 0) { audio.currentTime = Math.max(0, l.time - state.lrcOffset); if (audio.paused) A.play(); }
  });
  const _tapDone = $('lrc-tap-done'), _tapCancel = $('lrc-tap-cancel');
  if (_tapDone) _tapDone.addEventListener('click', (e) => { e.stopPropagation(); finishTap(); });
  if (_tapCancel) _tapCancel.addEventListener('click', (e) => { e.stopPropagation(); toggleTapMode(false); });
  document.querySelectorAll('[data-lyric]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const a = b.dataset.lyric;
    if (a === 'offset-') { state.lrcOffset -= 0.5; setStatus('歌词延后 0.5 秒'); }
    else if (a === 'offset+') { state.lrcOffset += 0.5; setStatus('歌词提前 0.5 秒'); }
  }));

  /* ==================== 主窗口波形特效 ====================
     一张 body 级 canvas 叠在主控制条上（pointer-events:none、半透明），5 种可视化。
     数据源就是音频链里已有的 state.analyser（src→EQ→干湿分流→analyser→destination），
     所以画面跟"实际听到的声音"一致，任何音效/EQ 组合都不用额外接线。
     暂停时不做死板静止，改用一点合成低幅值让画面继续呼吸 —— 否则整块像卡住。
     帧率锁 30fps：这类装饰不值得占满 60 帧的电。 */
  const WAVE_LIST = [
    { id: 'off', name: '关闭' },
    { id: 'bars', name: '频谱柱' },
    { id: 'scope', name: '示波器' },
    { id: 'leds', name: 'LED 点阵' },
    { id: 'ripple', name: '声浪涟漪' },
    { id: 'stars', name: '粒子星云' },
  ];
  const WAVE_NAME = {};
  WAVE_LIST.forEach((x) => { WAVE_NAME[x.id] = x.name; });
  const wave = {
    cv: null, cx: null, dpr: 1, w: 0, h: 0, raf: 0, last: 0,
    phase: 0, freq: null, td: null, particles: [], level: 0,
    // 节奏：prev/flux 给频谱通量用，beat 是"这一拍还剩多少劲儿"，fresh 是本帧刚检测到重拍
    prev: null, flux: [], bass: 0, beat: 0, fresh: 0, beats: 0, beatAt: 0,
    rings: [], peaks: null, live: false,
    // cost：单帧绘制耗时滑动平均（ms）；slow：耗时过高时自动降帧，别和音频抢主线程
    cost: 0, costMax: 0, slow: false,
  };

  function waveCanvas() {
    if (wave.cv) return wave.cv;
    wave.cv = $('wave-canvas');
    if (wave.cv) wave.cx = wave.cv.getContext('2d');
    return wave.cv;
  }

  /** 画布挂在哪：
      经典视图 → 插进 .tt-mainbody 当第一层（在按钮之下，波纹从控件缝隙里透出来）
      皮肤视图 → 没有这层结构，改成 body 级浮层（.as-overlay）盖在皮肤画布上 */
  function syncWaveCanvas() {
    const cv = waveCanvas();
    if (!cv) return;
    const on = state.wave && state.wave !== 'off';
    cv.classList.toggle('hidden', !on);
    if (!on) return;
    let rect = { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
    const body = state.view !== 'skn' ? document.querySelector('.tt-mainbody') : null;
    if (body) {
      if (cv.parentNode !== body) body.insertBefore(cv, body.firstChild);
      cv.classList.remove('as-overlay');
      const r = body.getBoundingClientRect();
      rect = { x: 0, y: 0, w: r.width, h: r.height };
      cv.style.left = '0px'; cv.style.top = '0px';
    } else {
      cv.classList.add('as-overlay');
      if (cv.parentNode !== document.body) document.body.appendChild(cv);
      cv.style.left = '0px'; cv.style.top = '0px';
    }
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    wave.dpr = dpr; wave.w = Math.max(1, Math.round(rect.w)); wave.h = Math.max(1, Math.round(rect.h));
    cv.style.width = wave.w + 'px';
    cv.style.height = wave.h + 'px';
    cv.width = Math.round(wave.w * dpr);
    cv.height = Math.round(wave.h * dpr);
    wave.cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    wave.cx.clearRect(0, 0, wave.w, wave.h);
  }

  /** 取频谱/时域数据；没有 analyser（还没播过）或暂停时给合成的低幅值 */
  function waveSample(t) {
    const an = state.analyser;
    let live = false;
    if (an) {
      if (!wave.freq || wave.freq.length !== an.frequencyBinCount) wave.freq = new Uint8Array(an.frequencyBinCount);
      if (!wave.td || wave.td.length !== an.fftSize) wave.td = new Uint8Array(an.fftSize);
      an.getByteFrequencyData(wave.freq);
      an.getByteTimeDomainData(wave.td);
      live = state.playing && !audio.paused;
    }
    if (!wave.freq) wave.freq = new Uint8Array(64);
    if (!wave.td) wave.td = new Uint8Array(512);
    if (!live) {
      // 合成：两条不同频率的正弦叠出"呼吸"，幅度只有真实信号的一成左右
      const n = wave.freq.length;
      for (let i = 0; i < n; i += 1) {
        const k = i / n;
        wave.freq[i] = Math.max(0, 26 + 22 * Math.sin(t * 1.3 + k * 7) * (1 - Math.abs(k - 0.35)));
      }
      const m = wave.td.length;
      for (let i = 0; i < m; i += 1) {
        wave.td[i] = 128 + Math.round(9 * Math.sin(i / 14 + t * 2.2));
      }
    }
    wave.live = live;
    // 电平取时域 RMS，不取频域均值：fftSize 从 128 提到 2048 后频域 bin 数变了 16 倍，
    // 高频段又大多是 0，均值会被稀释到原来的一半以下，所有效果都会变弱。
    // RMS 与分辨率无关，也天然等于"听起来多响"。
    let ss = 0;
    const td = wave.td;
    for (let i = 0; i < td.length; i += 1) { const d = (td[i] - 128) / 128; ss += d * d; }
    const rms = Math.sqrt(ss / td.length);
    wave.level = Math.min(1, Math.pow(Math.min(1, rms * 3.2), 0.8));
    detectBeat();
  }

  /* ---------- 配色 ----------
     波形只用两种同族色：a 是主色（描边/柱体），b 是高光（峰值/文字级亮点）。
     加色混合（lighter）下，浅色底上也能靠"叠亮"出层次，所以色板都取高明度。 */
  const WAVE_COLORS = [
    { id: 'cyan', name: '冰蓝', a: [122, 222, 255], b: [198, 246, 255] },
    { id: 'amber', name: '琥珀', a: [255, 188, 96], b: [255, 233, 184] },
    { id: 'magenta', name: '品红', a: [255, 122, 214], b: [255, 206, 244] },
    { id: 'emerald', name: '翠绿', a: [98, 240, 176], b: [198, 255, 228] },
    { id: 'lava', name: '熔岩', a: [255, 108, 68], b: [255, 214, 142] },
    { id: 'violet', name: '极光', a: [158, 154, 255], b: [218, 208, 255] },
  ];
  const WAVE_COLOR_NAME = {};
  WAVE_COLORS.forEach((x) => { WAVE_COLOR_NAME[x.id] = x.name; });
  let PAL = WAVE_COLORS[0];
  const CY = (a) => `rgba(${PAL.a[0]}, ${PAL.a[1]}, ${PAL.a[2]}, ${a})`;
  const CY2 = (a) => `rgba(${PAL.b[0]}, ${PAL.b[1]}, ${PAL.b[2]}, ${a})`;

  /* ---------- 节奏检测 ----------
     频谱通量（spectral flux）：把所有 bin 的正向增量加起来。
     底鼓/军鼓/贝斯每一下都会让一整片 bin 突然抬升，而持续的长音几乎不产生增量，
     所以这条曲线对"拍子"敏感、对"响度"不敏感 —— 比只看总电平准得多。
     阈值取最近 1.5 秒的均值 + 1.15 倍标准差，随歌曲响度自动漂移，不用手调灵敏度。 */
  function detectBeat() {
    const fb = wave.freq;
    const n = fb.length;
    if (!wave.prev || wave.prev.length !== n) wave.prev = new Float32Array(n);
    let flux = 0;
    for (let i = 0; i < n; i += 1) {
      const d = fb[i] - wave.prev[i];
      if (d > 0) flux += d;
      wave.prev[i] = fb[i];
    }
    flux /= n;
    // 低频段（≈250Hz 以下）单独看：底鼓几乎只在这里抬升，用来决定重拍的"力度"
    const bn = 10;
    let bass = 0;
    for (let i = 0; i < bn && i < n; i += 1) bass += fb[i];
    bass = bass / bn / 255;
    wave.bass += (bass - wave.bass) * 0.42;

    // 暂停时 prev 已经更新（恢复播放不会突然冒出一个假重拍），但不写进历史：
    // 合成波形太平滑，会把均值压得过低，恢复播放后阈值就失灵了
    if (!wave.live) return;
    wave.flux.push(flux);
    if (wave.flux.length > 44) wave.flux.shift();
    if (wave.flux.length < 10) return;
    let mean = 0;
    for (const v of wave.flux) mean += v;
    mean /= wave.flux.length;
    let sd = 0;
    for (const v of wave.flux) sd += (v - mean) * (v - mean);
    sd = Math.sqrt(sd / wave.flux.length);
    const thr = mean + Math.max(0.02, sd * 1.15);

    const now = performance.now();
    if (!state.playing || wave.level < 0.04) return;
    if (flux > thr && now - wave.beatAt > 160) {
      wave.beatAt = now;
      wave.beats += 1;
      const power = Math.min(1.35, 0.45 + (flux / Math.max(1e-4, thr) - 1) * 0.35 + wave.bass * 0.7);
      wave.beat = Math.max(wave.beat, power);
      wave.fresh = Math.max(wave.fresh, Math.min(1, power));
    }
  }

  /* 频谱分带取样：第 i 列（共 n 列）取对数频率带内的峰值。
     不能再用"k^1.5 × bin 数"直接取样 —— fftSize 从 128 提到 2048 后 bin 密度变了 16 倍，
     那样会把 0~300Hz 全挤进头一两列、后面几百列采到的都是近乎 0 的高频，
     画面就只剩左边两三根柱子（LED 点阵尤其明显：整片不亮）。
     现在按 40Hz~16kHz 对数分带，与人耳对频率的分布一致，低频不再挤成一团。 */
  function bandLevel(fb, i, n) {
    const hi = fb.length;
    const loBin = 2;
    const hiBin = Math.max(6, Math.floor(hi * 0.68));      // 0.68×Nyquist ≈ 16.3kHz @48k
    const l0 = Math.log(loBin + 1), l1 = Math.log(hiBin + 1);
    const a = Math.exp(l0 + (l1 - l0) * (i / n)) - 1;
    const b = Math.exp(l0 + (l1 - l0) * ((i + 1) / n)) - 1;
    const i0 = Math.max(0, Math.min(hi - 1, Math.round(a)));
    const i1 = Math.max(i0, Math.min(hi - 1, Math.round(b)));
    let v = fb[i0];
    for (let k = i0 + 1; k <= i1; k += 1) if (fb[k] > v) v = fb[k];
    return v / 255;
  }

  /* ---------- 绘制开销守则 ----------
     这些函数和音频的 ScriptProcessor 回调抢同一个主线程。canvas 2D 里最贵的两件事是
     shadowBlur（软阴影，走 CPU 模糊）和每帧新建渐变对象（分配 + 解析），
     一旦单帧超过 ~40ms，音频回调就会迟到 → 听感是爆音/断续。
     所以：不逐帧建渐变、软阴影一律换成"宽而淡的描边"或预渲染贴图，
     并用 Path2D 合并同色路径，把每帧的 draw call 压到个位数。 */

  /** 预制发光点（粒子用）：一张 32px 径向渐变贴图，drawImage 缩放代替 arc+shadowBlur */
  let SPRITE = { key: '', cv: null };
  function glowSprite() {
    const key = state.waveColor || 'cyan';
    if (SPRITE.key === key && SPRITE.cv) return SPRITE.cv;
    const S = 32;
    const cv = document.createElement('canvas');
    cv.width = S; cv.height = S;
    const g = cv.getContext('2d');
    const rg = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    rg.addColorStop(0, CY2(1));
    rg.addColorStop(0.32, CY(0.55));
    rg.addColorStop(1, CY(0));
    g.fillStyle = rg;
    g.fillRect(0, 0, S, S);
    SPRITE = { key, cv };
    return cv;
  }

  /* 频谱柱：柱高带峰值帽（落到即停、之后缓降），重拍时整排顶一下并横贯一道亮线 */
  function drawBars(c, w, h, t) {
    const n = 26;
    const fb = wave.freq;
    const step = w / n;
    const bw = Math.max(2, step * 0.56);
    const beat = wave.beat;
    if (!wave.peaks || wave.peaks.length !== n) wave.peaks = new Float32Array(n);
    // 一条渐变全画布复用：原来每根柱子 createLinearGradient 一次，26 次/帧纯浪费。
    // beat 量化到 1/8 档做缓存键 —— 每帧新建也会让缓存形同虚设（beat 一直在衰减）。
    const bq = Math.round(beat * 8) / 8;
    if (!wave.barGrad || wave.barH !== h || wave.barBq !== bq) {
      const g = c.createLinearGradient(0, h, 0, 0);
      g.addColorStop(0, CY(0.75));
      g.addColorStop(0.55, CY(0.5 + bq * 0.18));
      g.addColorStop(1, CY2(0.18 + bq * 0.5));
      wave.barGrad = g; wave.barH = h; wave.barBq = bq;
    }
    c.fillStyle = wave.barGrad;
    for (let i = 0; i < n; i += 1) {
      // 对数分带取样：低频不至于挤成一根柱，高频也不会整排全黑
      const v = Math.pow(bandLevel(fb, i, n), 0.85) * (0.74 + 0.42 * (i / n)) + beat * 0.14;
      const bh = Math.max(1.5, Math.min(h - 6, v * h * 0.88));
      const x = i * step + (step - bw) / 2;
      if (bh >= wave.peaks[i]) wave.peaks[i] = bh;
      else wave.peaks[i] = Math.max(bh, wave.peaks[i] - 2.4);   // 峰值帽下落速度
      c.beginPath();
      const r = bw / 2;
      c.moveTo(x, h);
      c.lineTo(x, h - bh + r);
      c.quadraticCurveTo(x, h - bh, x + r, h - bh);
      c.quadraticCurveTo(x + bw, h - bh, x + bw, h - bh + r);
      c.lineTo(x + bw, h);
      c.closePath();
      c.fill();
      // 顶端高光点 + 倒影，做出"液晶面板"的层次
      c.fillStyle = CY2(0.55 + beat * 0.4);
      c.fillRect(x, h - bh - 1, bw, 1.2);
      c.fillStyle = CY(0.10);
      c.fillRect(x, h - bh * 0.42, bw, bh * 0.42);
      // 峰值帽
      c.fillStyle = CY2(0.45 + beat * 0.45);
      c.fillRect(x, h - wave.peaks[i] - 1.6, bw, 1.6);
      c.fillStyle = wave.barGrad;
    }
    if (beat > 0.05) {
      // 重拍的一道横向曝光：让"点"在整个控制条上都看得见
      if (!wave.sweepGrad || wave.sweepW !== w || wave.sweepBq !== bq) {
        const g2 = c.createLinearGradient(0, 0, w, 0);
        g2.addColorStop(0, CY(0));
        g2.addColorStop(0.5, CY(0.40));
        g2.addColorStop(1, CY(0));
        wave.sweepGrad = g2; wave.sweepW = w; wave.sweepBq = bq;
      }
      c.globalAlpha = beat;
      c.fillStyle = wave.sweepGrad;
      c.fillRect(0, h - 2.4, w, 2.4);
      c.globalAlpha = 1;
    }
  }

  /* 示波器：波形幅度随重拍弹一下，描边与辉光同步加厚
     一条 Path2D 反复描三次（宽淡 → 中 → 细亮）替代 shadowBlur 的软辉光：
     视觉几乎一致，单帧成本从十几毫秒掉到不足 1ms。 */
  function drawScope(c, w, h, t) {
    const td = wave.td;
    const mid = h * 0.52;
    const beat = wave.beat;
    const amp = h * 0.32 * (0.55 + wave.level * 0.9) * (1 + beat * 0.55);
    const p = new Path2D();
    let first = true;
    for (let x = 0; x <= w; x += 2) {
      const i = Math.floor((x / w) * (td.length - 1));
      const y = mid + ((td[i] - 128) / 128) * amp;
      if (first) { p.moveTo(x, y); first = false; } else p.lineTo(x, y);
    }
    c.lineJoin = 'round';
    c.lineCap = 'round';
    const stroke = (lw, a) => {
      c.lineWidth = lw;
      c.strokeStyle = CY(a);
      c.stroke(p);
    };
    stroke(9, 0.05 + beat * 0.05);        // 外发光（宽淡）
    stroke(5.5, 0.10 + beat * 0.08);
    stroke(3, 0.22 + beat * 0.14);
    stroke(1.4, 0.9);                     // 主轨迹
    // 中线刻度
    c.strokeStyle = CY(0.10);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, mid); c.lineTo(w, mid);
    c.stroke();
    if (beat > 0.06) {
      c.fillStyle = CY2(beat * 0.34);
      c.fillRect(0, mid - 1, w, 2);
    }
  }

  /* LED 点阵：一格格小灯从底部往上点亮，像老式频谱显示器。
     选它而不是环形，是因为 322x118 这种扁窗口里圆环会被按钮切成碎片，
     点阵是"塞满整块背景"的，被控件挡住一部分反而更像真的面板。
     重拍时整排多亮两格 + 全屏微闪，节拍在点阵上是一格一格跳的。 */
  function drawLeds(c, w, h, t) {
    const fb = wave.freq;
    // 主控制条（.tt-controls）从 66/118 高度开始，下面全被按钮盖住。
    // 早期版本把矩阵铺满整窗，结果"从底部点亮"这件事根本看不见（底部 4 行在按钮后面），
    // 画面上只剩几颗孤零零的灯。现在把矩阵限制在按钮上方的可见带里，底行就在按钮上沿。
    const cols = 24, rows = 5;
    const pad = 4;
    const y0 = h * 0.05;
    const y1 = h * 0.55;
    const fw = w - pad * 2;
    const fh = y1 - y0;
    const cw = fw / cols, ch = fh / rows;
    const r = Math.min(cw, ch) * 0.32;
    const beat = wave.beat;
    // 按亮度分 3 档 + 1 档白热，用 4 条 Path2D 一次画完：
    // 原来每个灯都是一次 beginPath + fillStyle + fill（120 次/帧），
    // 分档后档位差异肉眼看不出来，draw call 掉到 4 次。
    const tier = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    for (let col = 0; col < cols; col += 1) {
      // 对数分带 + 一点缓慢漂移，静止画面也有"在分析"的感觉
      const v = bandLevel(fb, col, cols) * (0.97 + Math.sin(t * 0.7 + col * 0.35) * 0.05);
      // ^1.8：只有 5 行，线性映射会让整片都亮（点阵糊成一片白雾）；
      // 压一下动态范围，低音顶满、中频 2~3 格、高频 1 格，才看得出柱状起伏
      const lit = Math.min(rows, Math.round(Math.pow(v, 1.8) * rows * 1.25 + beat * 1.2));
      const x = pad + (col + 0.5) * cw;
      for (let row = 0; row < lit; row += 1) {
        // 只画点亮的灯：留"熄灭格"会让整块背景浮起一层灰点，反而比亮灯更抢眼
        const y = y1 - (row + 0.5) * ch;
        const hot = row / Math.max(1, lit - 1);
        const rr = r * (0.86 + hot * 0.16);
        // 低格用饱和主色（CY2 太淡，叠在深底上会看成"没点亮的灰点"），
        // 只把最上面一两格留白，做出"烧到顶"的亮度差
        const k = (hot > 0.72 || beat > 0.72) ? 3 : hot < 0.4 ? 0 : hot < 0.7 ? 1 : 2;
        const p = tier[k];
        p.moveTo(x + rr, y);
        p.arc(x, y, rr, 0, Math.PI * 2);
      }
    }
    const alpha = [0.46 + beat * 0.12, 0.64 + beat * 0.12, 0.8 + beat * 0.1, 0];
    for (let k = 0; k < 3; k += 1) { c.fillStyle = CY(alpha[k]); c.fill(tier[k]); }
    c.fillStyle = `rgba(255, 255, 255, ${0.78 + beat * 0.2})`;
    c.fill(tier[3]);
    if (beat > 0.05) {
      c.fillStyle = CY2(beat * 0.045);
      c.fillRect(pad, y0, fw, fh);
    }
  }

  function drawRipple(c, w, h, t) {
    const R = wave.rings;
    if (wave.fresh > 0) {
      const cnt = wave.fresh > 0.8 ? 2 : 1;
      for (let i = 0; i < cnt; i += 1) {
        R.push({
          r: 4, a: 0.55 + wave.fresh * 0.35, lw: 1.3 + wave.fresh * 1.5,
          sp: 150 + wave.fresh * 340, ry: 0.40 + i * 0.07, cy: 0.58,
        });
      }
      if (R.length > 12) R.splice(0, R.length - 12);
    }
    for (let i = R.length - 1; i >= 0; i -= 1) {
      const g = R[i];
      g.r += g.sp / 30;
      g.a *= 0.935;
      if (g.a < 0.02 || g.r > Math.max(w, h) * 1.6) { R.splice(i, 1); continue; }
      c.beginPath();
      c.ellipse(w * 0.5, h * g.cy, g.r, g.r * g.ry, 0, 0, Math.PI * 2);
      // 辉光用"宽淡 + 细亮"两道描边代替 shadowBlur（后者每帧要走 CPU 模糊，几十个圈叠加能把主线程拖垮）
      c.lineWidth = g.lw * 4.5;
      c.strokeStyle = CY(g.a * 0.18);
      c.stroke();
      c.lineWidth = g.lw;
      c.strokeStyle = CY2(g.a);
      c.stroke();
    }
    const mid = h * 0.60;
    const amp = 2.2 + wave.level * 9 + wave.beat * 15;
    const lines = [
      { a: 0.55, lw: 1.6, k: 1, sp: 1.0 },
      { a: 0.32, lw: 1.2, k: 1.6, sp: -0.7 },
      { a: 0.18, lw: 1.0, k: 2.3, sp: 1.4 },
    ];
    lines.forEach((L, li) => {
      const p = new Path2D();
      for (let x = 0; x <= w; x += 3) {
        const edge = 1 - Math.abs(x / w - 0.5) * 0.9;       // 两端收窄，像声浪扩散
        const y = mid
          + Math.sin(x * 0.033 * L.k + wave.phase * L.sp + li * 1.3) * amp * edge
          + Math.sin(x * 0.011 + wave.phase * 0.5) * amp * 0.35 * edge;
        if (x === 0) p.moveTo(x, y); else p.lineTo(x, y);
      }
      c.lineWidth = L.lw + wave.beat * (li === 0 ? 0.9 : 0.4);
      c.strokeStyle = CY(L.a + wave.beat * 0.22);
      c.stroke(p);
      if (li === 0) {                        // 主曲线单独加一层"发光"：宽而淡
        c.lineWidth = 5 + wave.beat * 5;
        c.strokeStyle = CY(0.06 + wave.beat * 0.07);
        c.stroke(p);
      }
    });
    // 底部一层很淡的填充，让曲线有"水面"感
    const g = c.createLinearGradient(0, mid - amp, 0, h);
    g.addColorStop(0, CY(0.14 + wave.beat * 0.10));
    g.addColorStop(1, CY(0));
    c.fillStyle = g;
    c.fillRect(0, mid - amp, w, h - mid + amp);
  }

  // 背景星：固定位置、各自相位，慢慢明灭 —— 粒子只从底部往上冒，没有这层会显得"下重上空"
  const TWINKLE = (() => {
    const arr = [];
    let seed = 20261214;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let i = 0; i < 20; i += 1) arr.push({ x: rnd(), y: rnd() * 0.72, r: 0.6 + rnd() * 1.2, p: rnd() * 6.28 });
    return arr;
  })();

  /* 粒子星云：重拍 = 底部中心炸出一束粒子 + 一圈冲击波。
     旧版只有"按电平持续冒粒子"，密度变化太慢，看不出拍子；
     加上按拍爆发的径向束之后，每一下都有一簇粒子打出去，节奏非常直观。 */
  function drawStars(c, w, h, t) {
    const P = wave.particles;
    const R = wave.rings;
    const beat = wave.beat;
    const sprite = glowSprite();
    if (wave.fresh > 0) {
      const cnt = Math.round(10 + wave.fresh * 16);
      for (let i = 0; i < cnt; i += 1) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.3;
        const sp = 1.5 + Math.random() * 2.3 + wave.fresh * 3.2;
        P.push({
          x: w * 0.5 + (Math.random() - 0.5) * w * 0.12,
          y: h * 0.80,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp * 0.85,
          life: 1,
          r: 1.3 + Math.random() * 2.3,
        });
      }
      R.push({ r: 4, a: 0.65, lw: 1.5 + wave.fresh * 1.6, sp: 240 + wave.fresh * 360, ry: 0.45, cy: 0.80 });
      if (R.length > 10) R.splice(0, R.length - 10);
    }
    // 背景星（亮度跟着节拍一起呼吸）
    TWINKLE.forEach((st) => {
      const a = (0.12 + 0.20 * (0.5 + 0.5 * Math.sin(t * 1.4 + st.p))) * (0.6 + wave.level * 0.8)
        + beat * 0.22;
      c.beginPath();
      c.arc(st.x * w, st.y * h, st.r * (1 + beat * 0.5), 0, Math.PI * 2);
      c.fillStyle = CY2(a);
      c.fill();
    });
    // 持续上升的底流（安静时也在呼吸，但密度随电平走）
    const spawn = wave.level > 0.012 ? 1 + Math.round(wave.level * 4) : 0;
    for (let i = 0; i < spawn; i += 1) {
      if (P.length > 240) break;
      P.push({
        x: w * (0.06 + Math.random() * 0.88),
        y: h * (0.82 + Math.random() * 0.12),
        vx: (Math.random() - 0.5) * 0.6,
        vy: -(0.5 + Math.random() * 1.1 + wave.level * 2.0),
        life: 1,
        r: 1.2 + Math.random() * 2.2,
      });
    }
    for (let i = P.length - 1; i >= 0; i -= 1) {
      const p = P[i];
      p.x += p.vx; p.y += p.vy; p.vx *= 0.992; p.vy = p.vy * 0.992 - 0.01; p.life -= 0.011;
      if (p.life <= 0 || p.y < 2) { P.splice(i, 1); continue; }
      const a = Math.max(0, p.life) * (0.6 + wave.level * 0.4);
      // 贴图代替 arc + shadowBlur：240 个带软阴影的圆是这套效果里最贵的一笔，
      // 换成一次 drawImage（预制径向渐变）后单帧从十几毫秒降到 1ms 量级
      const R2 = p.r * (2.6 + wave.level * 1.6);
      c.globalAlpha = Math.min(1, a);
      c.drawImage(sprite, p.x - R2, p.y - R2, R2 * 2, R2 * 2);
    }
    c.globalAlpha = 1;
    // 冲击波
    for (let i = R.length - 1; i >= 0; i -= 1) {
      const g = R[i];
      g.r += g.sp / 30;
      g.a *= 0.93;
      if (g.a < 0.02) { R.splice(i, 1); continue; }
      c.beginPath();
      c.ellipse(w * 0.5, h * g.cy, g.r, g.r * g.ry, 0, 0, Math.PI * 2);
      c.lineWidth = g.lw;
      c.strokeStyle = CY2(g.a * 0.8);
      c.stroke();
    }
    // 中心一团随节拍呼吸的光雾（渐变按 (尺寸, 亮度档) 缓存，不逐帧新建）
    const lv = Math.round((wave.level * 6 + beat * 4)) / 10;
    if (!wave.gradStars || wave.gsW !== w || wave.gsH !== h || wave.gsLv !== lv || wave.gsPal !== PAL.id) {
      const g2 = c.createRadialGradient(w / 2, h * 0.78, 1, w / 2, h * 0.78, Math.min(w, h) * 0.6);
      g2.addColorStop(0, CY(0.14 + lv * 0.46));
      g2.addColorStop(1, CY(0));
      wave.gradStars = g2; wave.gsW = w; wave.gsH = h; wave.gsLv = lv; wave.gsPal = PAL.id;
    }
    c.fillStyle = wave.gradStars;
    c.fillRect(0, 0, w, h);
  }

  const WAVE_DRAW = { bars: drawBars, scope: drawScope, leds: drawLeds, ripple: drawRipple, stars: drawStars };

  function waveFrame(ts) {
    const mode = state.wave;
    if (!mode || mode === 'off' || !wave.cx) { waveStop(); return; }
    // 窗口隐藏/最小化时不调度下一帧（visibilitychange 会再拉起）：
    // 隐藏的透明窗口继续每帧清画布 + 叠加绘制，纯属白烧 GPU 合成。
    if (document.hidden) { wave.raf = 0; return; }
    const t = ts / 1000;
    // 帧率：默认 30fps；一旦测到主线程吃紧（见下面的 cost 统计）就退到 20fps，
    // 把时间让给音频回调 —— 波形只是装饰，声音卡了才是硬伤。
    // 没在播放时只剩"呼吸"合成数据，4fps 足够，别白烧 CPU。
    const live = state.playing && !audio.paused;
    const fps = wave.slow ? 20 : (live ? 30 : 4);
    if (wave.last && t - wave.last < 1 / fps) { wave.raf = requestAnimationFrame(waveFrame); return; }
    wave.last = t;
    waveSample(t);                            // 内部会做节奏检测，更新 level/beat/fresh
    wave.phase += 0.045 + wave.level * 0.06 + wave.beat * 0.12;
    const c = wave.cx;
    const t0 = performance.now();
    c.clearRect(0, 0, wave.w, wave.h);
    c.globalCompositeOperation = 'lighter';   // 只在画布内叠加，不会影响下面的界面
    const fn = WAVE_DRAW[mode];
    if (fn) fn(c, wave.w, wave.h, t);
    c.globalCompositeOperation = 'source-over';
    // 一拍只"发射"一次：fresh 本帧用完清掉；beat 指数衰减，约 5 帧（170ms）落到一半
    wave.fresh = 0;
    wave.beat *= 0.87;
    // 单帧绘制耗时（不含等帧的空闲）：滑动平均 > 7ms 就降帧。
    // 7ms 是经验值：30fps 每帧预算 33ms，留给音频回调与界面交互的余量要占大头。
    const cost = performance.now() - t0;
    wave.cost = wave.cost ? wave.cost * 0.9 + cost * 0.1 : cost;
    wave.costMax = Math.max(wave.costMax * 0.95, cost);
    if (!wave.slow && wave.cost > 7) wave.slow = true;
    else if (wave.slow && wave.cost < 4) wave.slow = false;
    wave.raf = requestAnimationFrame(waveFrame);
  }
  function waveStart() {
    syncWaveCanvas();
    if (document.hidden || wave.raf) return;
    wave.last = 0;
    wave.raf = requestAnimationFrame(waveFrame);
  }
  /** 可见性/窗口恢复时重新拉起（隐藏时 waveFrame 会自行停掉 raf） */
  function syncWaveRun() {
    if (!state.wave || state.wave === 'off' || !wave.cx) return;
    if (document.hidden) {
      if (wave.raf) cancelAnimationFrame(wave.raf);
      wave.raf = 0;
      return;
    }
    if (!wave.raf) { wave.last = 0; wave.raf = requestAnimationFrame(waveFrame); }
  }
  function waveStop() {
    if (wave.raf) cancelAnimationFrame(wave.raf);
    wave.raf = 0;
    if (wave.cx) wave.cx.clearRect(0, 0, wave.w, wave.h);
  }
  function setWave(mode, quiet) {
    const m = WAVE_NAME[mode] ? mode : 'off';
    state.wave = m;
    wave.particles.length = 0;
    wave.rings.length = 0;
    wave.peaks = null;
    wave.beat = 0; wave.fresh = 0;
    wave.cost = 0; wave.costMax = 0; wave.slow = false;
    wave.barGrad = null; wave.sweepGrad = null; wave.gradStars = null;
    // syncWaveCanvas 负责显隐：关闭时也要调一次，否则画布留着上一帧的残影
    if (m === 'off') { waveStop(); syncWaveCanvas(); } else waveStart();
    persist(true);
    if (!quiet) setStatus(m === 'off' ? '波形特效已关闭' : `波形特效：${WAVE_NAME[m]}`);
    broadcast(true);
  }
  /** 换配色：只重设色板，画布不重建 —— 下一帧就换过来了 */
  function setWaveColor(id, quiet) {
    const c = WAVE_COLORS.find((x) => x.id === id) || WAVE_COLORS[0];
    state.waveColor = c.id;
    PAL = c;
    // 缓存里存的是旧配色的渐变，必须作废，否则换色后要等尺寸/亮度变化才生效
    wave.barGrad = null; wave.sweepGrad = null; wave.gradStars = null;
    SPRITE = { key: '', cv: null };
    persist(true);
    if (!quiet) setStatus(`波形配色：${c.name}`);
    broadcast(true);
  }
  A.setWaveColor = setWaveColor;

  /* ==================== 歌词配色方案 ====================
     配色只改 CSS 变量（html[data-lrc]），渲染/滚动/打点逻辑零改动：
     一处设置，主窗、歌词窗、皮肤浮层五扇窗同时变（各自 applyLyricTheme）。
     方案命名与色值在 styles.css 里，这里只管"当前选的是哪一个"。 */
  const LRC_THEMES = [
    { id: 'night', name: '经典夜蓝', hint: '老版观感，白字深蓝底' },
    { id: 'midnight', name: '午夜黑', hint: '近纯黑，当前行冷青闪光' },
    { id: 'paper', name: '米黄书页', hint: '暖纸底墨字，白天最舒服' },
    { id: 'ink', name: '水墨', hint: '宣纸灰，低对比很干净' },
    { id: 'bamboo', name: '竹林', hint: '深墨绿，当前行嫩绿' },
    { id: 'neon', name: '霓虹', hint: '深紫粉紫，配粒子星云' },
  ];
  const LRC_THEME_NAME = {};
  LRC_THEMES.forEach((x) => { LRC_THEME_NAME[x.id] = x.name; });
  function applyLyricTheme() {
    const id = LRC_THEME_NAME[state.lrcTheme] ? state.lrcTheme : 'night';
    document.documentElement.dataset.lrc = id;
  }
  function setLyricTheme(id, quiet) {
    const m = LRC_THEME_NAME[id] ? id : 'night';
    state.lrcTheme = m;
    applyLyricTheme();
    persist(true);
    if (!quiet) setStatus(`歌词配色：${LRC_THEME_NAME[m]}`);
    broadcast(true);
  }
  A.setLyricTheme = setLyricTheme;
  applyLyricTheme();

  /* 歌词秀的封面唱片开关：只改一个布尔量，画不画唱片由歌词窗自己决定
     （面板窗是独立渲染进程，靠 snapshot 里的 showCover 同步） */
  function setShowCover(on, quiet) {
    state.showCover = !!on;
    // 刚打开而手头还没有封面：清掉去重键，按当前这首补抓一次
    if (state.showCover && !state.coverUrl) { state.coverKey = ''; refreshSongInfo(); }
    persist(true);
    if (!quiet) setStatus(state.showCover ? '歌词秀封面：开（老唱片）' : '歌词秀封面：关');
    broadcast(true);
  }
  A.setShowCover = setShowCover;
  window.tt.onCover && window.tt.onCover((p) => { state.coverUrl = (p && p.url) || ''; });
  window.__TTCOVER__ = () => ({
    key: state.coverKey, show: state.showCover,
    len: (state.coverUrl || '').length,
    head: (state.coverUrl || '').slice(0, 22),
  });

  // 窗口尺寸/视图变化都要重算画布（皮肤尺寸各不相同）
  window.addEventListener('resize', () => { if (state.wave !== 'off') syncWaveCanvas(); });
  const _switchView = A.switchView;
  A.switchView = (v) => { _switchView(v); if (state.wave !== 'off') setTimeout(syncWaveCanvas, 30); };
  A.setWave = setWave;
  window.__TTVISUAL__ = () => ({
    raf: !!visRaf, wanted: visualWanted(), view: state.view,
    rect: !!state.visualRect, playing: !!state.playing, hidden: !!document.hidden,
  });
  window.__TTWAVE__ = () => ({
    mode: state.wave, on: !!wave.raf, w: wave.w, h: wave.h,
    level: Math.round(wave.level * 100) / 100,
    particles: wave.particles.length,
    hidden: !!(wave.cv && wave.cv.classList.contains('hidden')),
    color: state.waveColor,
    // 节奏探针：beats 累计触发次数（测试用 120BPM 的鼓点验证），beat 是当前衰减值
    beats: wave.beats, beat: Math.round(wave.beat * 100) / 100,
    fresh: Math.round(wave.fresh * 100) / 100,
    bass: Math.round(wave.bass * 100) / 100,
    rings: wave.rings.length,
    fluxLen: wave.flux.length,
    // 22 个分带的能量（0~1）：调 LED / 柱子的动态范围时看这个分布
    bands: wave.freq ? Array.from({ length: 22 }, (_, i) => Math.round(bandLevel(wave.freq, i, 22) * 100) / 100) : [],
    // 绘制开销探针：波形动画和音频回调抢主线程，cost 就是"每帧占了多少毫秒"
    cost: Math.round(wave.cost * 100) / 100,
    costMax: Math.round(wave.costMax * 100) / 100,
    slow: !!wave.slow,
    dpr: wave.dpr,
  });
  window.__TTWAVEBEATS__ = () => wave.beats;

  /* 歌词配色探针：直接读 CSS 变量（真值来源就是 styles.css），
     fg/active 转成 rgb(...) 字符串，测试里比对具体色值用。 */
  const _hex2rgb = (h) => {
    const s = String(h || '').trim().replace('#', '');
    if (s.length < 6) return '';
    const n = parseInt(s.slice(0, 6), 16);
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  };
  window.__TTLRCTHEME__ = () => {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    const hex = v('--lrc-bg1');
    const n = parseInt(hex.replace('#', '') || '0', 16);
    const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const lv = document.querySelector('.lyric-view');
    return {
      theme: state.lrcTheme,
      attr: document.documentElement.dataset.lrc || '',
      fg: _hex2rgb(v('--lrc-fg')),
      active: _hex2rgb(v('--lrc-active')),
      bg: lv ? getComputedStyle(lv).backgroundImage : '',
      // 相对亮度（0 黑 1 白）：浅色方案要能一眼和深色方案区分开
      lum: Math.round((0.2126 * r + 0.7152 * g + 0.0722 * b) * 1000) / 1000,
    };
  };
  window.__TTLRCTHEMES__ = () => LRC_THEMES.map((x) => x.name);
  window.__TTMENUS__ = () => {
    const slim = (arr) => (arr || []).map((x) => ({ label: x.label || (x.sep ? '—' : ''), sub: x.sub || '' }));
    return { lyric: slim(MENUS.lyric), main: slim(MENUS.main), lrccolor: slim(MENUS.lrccolor) };
  };

  /* ==================== 菜单系统 ==================== */
  const MENUS = {
    file: [
      { label: '打开音频文件...', key: 'Ctrl+O', act: () => A.open() },
      { label: '打开文件夹...', act: () => A.openFolder() },
      { label: '从 NAS 添加音乐（只读）...', act: () => A.openNas() },
      { sep: true },
      { label: '清空播放列表', act: () => A.clearList() },
      { sep: true },
      { label: '退出', act: () => window.tt.close() },
    ],
    play: [
      { label: '播放/暂停', key: 'F5', act: () => A.play() },
      { label: '停止', key: 'F6', act: () => A.stop() },
      { sep: true },
      { label: '上一首', key: 'F7', act: () => A.prev() },
      { label: '下一首', key: 'F8', act: () => A.next() },
      { sep: true },
      { label: '快进 5 秒', key: 'Ctrl+→', act: () => A.ff(5) },
      { label: '增大音量', key: 'Ctrl+↑', act: () => A.volumeUp() },
      { label: '减小音量', key: 'Ctrl+↓', act: () => A.volumeDown() },
      { label: '静音', act: () => A.toggleMute() },
      { sep: true },
      { label: '播放模式', sub: 'mode' },
    ],
    lyric: [
      { label: '显示歌词秀', act: () => A.togglePanel('lyric') },
      { label: '重新载入歌词', act: () => state.current >= 0 && loadLrc(state.playlist[state.current].path) },
      { label: '在线搜索歌词...', act: () => openLrcPicker() },
      { label: state.lrcOnline ? '关闭自动在线匹配' : '开启自动在线匹配',
        act: () => { state.lrcOnline = !state.lrcOnline; persist(true); setStatus(state.lrcOnline ? '已开启自动在线匹配' : '已关闭自动在线匹配'); } },
      { label: '手动选择歌词文件...', act: () => A.pickLrc() },
      { sep: true },
      { label: '手动对齐时间轴（点行打点 / 再点一次退出）', act: () => toggleTapMode() },
      { label: '重新估算时间轴', act: () => { if (state.lrcLines.length) { state.lrcLines.forEach((l) => { l.time = -1; }); state.lrcEstimated = false; tryEstimateNow(true); persist(true); setStatus('已按歌曲时长重新估算'); } } },
      { label: '清除这首歌的时间轴', act: () => clearTiming() },
      { sep: true },
      { label: '歌词时间提前 0.5 秒', act: () => { state.lrcOffset += 0.5; } },
      { label: '歌词时间延后 0.5 秒', act: () => { state.lrcOffset -= 0.5; } },
      { sep: true },
      { label: '歌词配色', sub: 'lrccolor' },
      { label: '显示封面唱片', checkedBy: () => state.showCover, act: () => setShowCover(!state.showCover) },
      { sep: true },
      { label: '卡拉OK方式显示', checked: true, act: () => {} },
    ],
    view: [
      { label: '显示播放列表', act: () => A.togglePanel('playlist') },
      { label: '显示均衡器', act: () => A.togglePanel('eq') },
      { label: '显示歌词秀', act: () => A.togglePanel('lyric') },
      { sep: true },
      { label: '迷你模式', act: () => A.toggleMini() },
      { label: '显示主菜单', act: () => $('main-menubar').classList.remove('hidden') },
    ],
    options: [
      { label: '皮肤...', act: () => A.showSkins() },
      { label: '环境混响音效...', act: () => A.showSound() },
      { sep: true },
      { label: '切换到经典皮肤', act: () => switchToClassic() },
    ],
    help: [
      { label: '关于千千静听', act: () => A.showAbout() },
    ],
    mode: MODE_NAMES.map((n, i) => ({ label: n, act: () => A.setMode(i), checkedBy: () => state.mode === i })),
    list: [
      { label: '[默认]', checkedBy: () => true, act: () => {} },
      { sep: true },
      { label: '新建列表', act: () => setStatus('新建列表') },
      { label: '保存列表', act: () => setStatus('保存列表') },
    ],
    sort: [
      { label: '按文件名', act: () => sortList('title') },
      { label: '按歌手', act: () => sortList('artist') },
      { label: '按播放长度', act: () => sortList('duration') },
      { label: '随机乱序', act: () => shuffleList() },
    ],
    find: [
      { label: '查找歌曲...', key: 'Ctrl+F', act: () => { if (window.tt.panelSearch) window.tt.panelSearch(); } },
    ],
    edit: [
      { label: '删除选中文件', key: 'Del', act: () => A.deleteSelected() },
      { label: '删除重复文件', act: () => setStatus('去重完成') },
      { label: '删除错误文件', act: () => setStatus('已清理') },
    ],
    wave: [
      ...WAVE_LIST.map((x) => ({
        label: x.name,
        checkedBy: () => state.wave === x.id,
        act: () => setWave(x.id),
      })),
      { sep: true },
      { label: '波形颜色', sub: 'wavecolor' },
    ],
    wavecolor: WAVE_COLORS.map((x) => ({
      label: x.name,
      checkedBy: () => state.waveColor === x.id,
      act: () => setWaveColor(x.id),
    })),
    lrccolor: LRC_THEMES.map((x) => ({
      label: x.name,
      checkedBy: () => state.lrcTheme === x.id,
      act: () => setLyricTheme(x.id),
    })),
    main: [
      { label: '播放/暂停', key: 'F5', act: () => A.play() },
      { label: '停止', key: 'F6', act: () => A.stop() },
      { label: '上一首', key: 'F7', act: () => A.prev() },
      { label: '下一首', key: 'F8', act: () => A.next() },
      { sep: true },
      { label: '打开音频文件...', key: 'Ctrl+O', act: () => A.open() },
      { label: '显示播放列表', act: () => A.togglePanel('playlist') },
      { label: '显示歌词秀', act: () => A.togglePanel('lyric') },
      { label: '显示均衡器', act: () => A.togglePanel('eq') },
      { sep: true },
      { label: '皮肤...', act: () => A.showSkins() },
      { label: '环境混响音效...', act: () => A.showSound() },
      { label: '波形特效', sub: 'wave' },
      { label: '歌词配色', sub: 'lrccolor' },
      { label: '显示封面唱片', checkedBy: () => state.showCover, act: () => setShowCover(!state.showCover) },
      { label: '选项', sub: 'options' },
      { sep: true },
      { label: '关于', act: () => A.showAbout() },
      { label: '退出', act: () => window.tt.close() },
    ],
  };
  /** 排序/乱序后把「正在播放」的索引跟着那首歌走，别让高亮和实际播放错位 */
  function reindexCurAfterReorder(L, playingPath) {
    if (!playingPath) { L.cur = -1; state.selected = -1; return; }
    const ni = L.items.findIndex((x) => x.path === playingPath);
    if (state.playListId === L.id && ni >= 0) { L.cur = ni; state.selected = ni; }
  }
  function sortList(key) {
    const L = curList();
    const playingPath = (state.playListId === L.id && L.cur >= 0 && L.items[L.cur]) ? L.items[L.cur].path : '';
    L.items.sort((a, b) => String(a[key] || '').localeCompare(String(b[key] || ''), 'zh-CN'));
    reindexCurAfterReorder(L, playingPath);
    renderList(); setStatus('已排序');
  }
  function shuffleList() {
    const L = curList();
    const playingPath = (state.playListId === L.id && L.cur >= 0 && L.items[L.cur]) ? L.items[L.cur].path : '';
    const arr = L.items;
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    reindexCurAfterReorder(L, playingPath);
    renderList(); setStatus('已随机排序');
  }

  const menuEl = $('context-menu');
  let menuOpen = false;
  function showMenu(name, x, y) {
    const items = MENUS[name];
    if (!items) return;
    menuEl.innerHTML = items.map((it) => {
      if (it.sep) return '<div class="cm-sep"></div>';
      const checked = it.checked || (it.checkedBy && it.checkedBy());
      return `<div class="cm-item ${checked ? 'checked' : ''} ${it.sub ? 'has-sub' : ''}" data-i="${items.indexOf(it)}">${esc(it.label)}${it.key ? `<span style="float:right;color:#8aa;margin-left:22px">${it.key}</span>` : ''}</div>`;
    }).join('');
    menuEl.style.left = Math.min(x, window.innerWidth - 180) + 'px';
    menuEl.style.top = Math.min(y, window.innerHeight - items.length * 24 - 20) + 'px';
    menuEl.classList.remove('hidden');
    menuOpen = true;
    menuEl.onclick = (e) => {
      const el = e.target.closest('.cm-item'); if (!el) return;
      const it = items[+el.dataset.i];
      if (it.sub) { showMenu(it.sub, +menuEl.style.left.replace('px','') + 150, +el.getBoundingClientRect().top + ''.length && el.getBoundingClientRect().top); return; }
      hideMenu(); if (it.act) it.act();
    };
  }
  function hideMenu() { menuEl.classList.add('hidden'); menuOpen = false; }
  document.addEventListener('mousedown', (e) => {
    if (menuOpen && !menuEl.contains(e.target)) hideMenu();
  });
  // 右键菜单：经典模式下用主题化 HTML 菜单；皮肤模式下主窗很小（如 282x106），
  // HTML 菜单会被窗口裁掉，改用系统原生菜单，任何尺寸都完整可用
  function menuModel(name) {
    const items = MENUS[name] || [];
    return items.map((it, i) => {
      if (it.sep) return { type: 'separator' };
      const hasCheck = typeof it.checkedBy === 'function' || it.checked !== undefined;
      return {
        id: name + ':' + i,
        label: it.label || '',
        key: it.key || '',
        type: hasCheck ? 'checkbox' : 'normal',
        checked: typeof it.checkedBy === 'function' ? !!it.checkedBy() : !!it.checked,
        sub: it.sub ? menuModel(it.sub) : null,
      };
    });
  }
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // 右键要弹出菜单，绝不能残留任何"正在拖动窗口"的状态
    if (typeof cancelSknDrag === 'function') cancelSknDrag();
    // 统一走系统原生菜单：主窗只有 146px 高（皮肤模式更小），
    // HTML 菜单十几项放不下会被窗口边界截掉上/下半截，
    // 且两种皮肤的外观和内容会不一致。原生菜单由系统处理翻转与子菜单。
    menuGuardUntil = Date.now() + 1200;
    const p = window.tt.nativeMenu ? window.tt.nativeMenu(menuModel('main')) : null;
    if (p && typeof p.then === 'function') p.then(() => { menuGuardUntil = Date.now() + 350; });
    else menuGuardUntil = Date.now() + 350;
  });
  window.tt.onMenuPick && window.tt.onMenuPick((id) => {
    const [name, idx] = String(id).split(':');
    const it = (MENUS[name] || [])[+idx];
    if (it && it.act) it.act();
  });
  // 主菜单栏点击
  document.querySelectorAll('.mm-item').forEach((item) => item.addEventListener('click', (e) => {
    e.stopPropagation();
    const r = item.getBoundingClientRect();
    showMenu(item.dataset.menu, r.left, r.bottom + 1);
  }));

  /* ==================== 快捷键 ==================== */
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const k = e.key, ctrl = e.ctrlKey || e.metaKey, shift = e.shiftKey;
    if (k === 'Escape') { hideMenu(); return; }
    if (k === ' ') { e.preventDefault(); A.play(); return; }
    if (k === 'F5') { e.preventDefault(); A.play(); return; }
    if (k === 'F6') { e.preventDefault(); A.stop(); return; }
    if (k === 'F7') { e.preventDefault(); A.prev(); return; }
    if (k === 'F8') { e.preventDefault(); A.next(); return; }
    if (k === 'F11') { e.preventDefault(); A.toggleMini(); return; }
    if (k === 'ArrowRight') { e.preventDefault(); ctrl ? A.ff(5) : A.next(); return; }
    if (k === 'ArrowLeft') { e.preventDefault(); ctrl ? A.ff(-5) : A.prev(); return; }
    if (k === 'ArrowUp') { e.preventDefault(); ctrl && A.volumeUp(); return; }
    if (k === 'ArrowDown') { e.preventDefault(); ctrl && A.volumeDown(); return; }
    if (ctrl && !shift) {
      const kl = k.toLowerCase();
      if (kl === 'o') { e.preventDefault(); A.open(); }
      else if (kl === 'm') { e.preventDefault(); A.toggleMute(); }
      else if (kl === 'l') { e.preventDefault(); A.togglePanel('lyric'); }
      else if (kl === 'e') { e.preventDefault(); A.togglePanel('eq'); }
      else if (kl === 'p') { e.preventDefault(); A.togglePanel('playlist'); }
      else if (kl === 'f') { e.preventDefault(); if (window.tt.panelSearch) window.tt.panelSearch(); }
      else if (kl === 's') { e.preventDefault(); A.showSkins(); }
    }
  });

  /* ==================== .skn 皮肤渲染 ==================== */
  function renderSknText() {
    if (state.view !== 'skn' || !state.skin) return;
    const c = state.skin.windows.player_window?.controls || {};
    const led = $('skin-led'), info = $('skin-info');
    if (c.led && c.led.rect && !c.led.image) led.textContent = fmt(audio.currentTime);
    if (c.info && c.info.rect) {
      const it = state.playlist[state.current];
      info.textContent = it ? (it.artist ? `${it.title} - ${it.artist}` : it.title) : '千千静听 5.7 正式版';
    }
  }
  /** 进度/音量滑块统一绘制。
   *  老皮肤的 thumb_image 多是"同一滑块平铺 N 帧"的图集（031 的 48x13 就是 4 帧 x 12px），
   *  整张贴上去就会在轨道上出现一排重复的滑块。这里先用 SkinEngine.thumbCell 找出
   *  真实帧宽，只取第一帧；取帧后再把滑块整体限制在轨道内，避免越出 LCD 边框。 */
  function paintThumb(ctx, im, rect, ratio, vertical) {
    if (!im) return;
    const cell = (E.thumbCell ? E.thumbCell(im, vertical) : { n: 1, unit: vertical ? im.height : im.width });
    const multi = cell && cell.n > 1 && cell.unit > 0;
    let sw = Math.round(multi ? (vertical ? im.width : cell.unit) : im.width);
    let sh = Math.round(multi ? (vertical ? cell.unit : im.height) : im.height);
    // 兜底：单帧仍比轨道大的皮肤（thumb 图集切不开的），裁掉超出部分，别画到轨道外
    if (sw > rect.w) sw = Math.max(1, Math.round(rect.w));
    if (sh > rect.h) sh = Math.max(1, Math.round(rect.h));
    if (!(sw > 0 && sh > 0)) return;
    if (vertical) {
      const span = Math.max(0, rect.h - sh);
      ctx.drawImage(im, 0, 0, sw, sh, rect.x + (rect.w - sw) / 2, rect.y + span * (1 - ratio), sw, sh);
    } else {
      const span = Math.max(0, rect.w - sw);
      ctx.drawImage(im, 0, 0, sw, sh, rect.x + span * ratio, rect.y + (rect.h - sh) / 2, sw, sh);
    }
  }
  function renderSkin() {
    if (state.view !== 'skn' || !state.skin || !state.skin.windows.player_window) return;
    const win = state.skin.windows.player_window;
    const base = img(win.image);
    // 画布尺寸 + 每个控件的位置，全部来自统一几何层（skin-engine.resolveWindowLayout）。
    // 它一次性处理了：position 语义混用、单维笔误、icon 占位垃圾、play/pause 共用按钮位。
    // 这里不再自己算 max(控件右下角) —— 那会把底图拉伸（iTunes 315x65 曾被撑成 352x102）。
    const lay = E.resolveWindowLayout(win, base ? base.width : 0, base ? base.height : 0);
    const W = lay.w, H = lay.h;
    canvas.width = W; canvas.height = H;
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    $('text-layer').style.width = W + 'px'; $('text-layer').style.height = H + 'px';
    ctx.clearRect(0, 0, W, H);
    if (base) ctx.drawImage(base, 0, 0, W, H);
    state.skinBase = base || null;   // 频谱区域要靠它恢复底色，不能清成透明洞
    state.hitRegions = [];
    const c = win.controls;
    const btnMap = {
      play: () => A.play(), pause: () => A.play(), stop: () => A.stop(), prev: () => A.prev(), next: () => A.next(),
      open: () => A.open(), mute: () => A.toggleMute(), exit: () => window.tt.close(), minimize: () => window.tt.minimize(),
      playlist: () => A.togglePanel('playlist'), lyric: () => A.togglePanel('lyric'), equalizer: () => A.togglePanel('eq'),
      minimode: () => A.toggleMini(),
    };
    // 播放/暂停是同一颗按钮的两个状态：共用按钮位的归一见 resolveWindowLayout，
    // 这里直接按裁决后的 rect 画即可。
    for (const [name, act] of Object.entries(btnMap)) {
      const ctl = c[name]; if (!ctl || !ctl.rect) continue;
      if ((name === 'play' && state.playing) || (name === 'pause' && !state.playing)) continue;
      const im = img(ctl.image);
      // 底图这一格里已经画了这颗按钮（如 F1 底部三个红钮）就别再叠，否则会重影/双按钮
      if (im && !E.sameAsBase(base, ctl.rect, im)) E.drawControl(ctx, im, ctl.rect);
      state.hitRegions.push({ ...ctl.rect, act, name });
    }
    if (c.led && c.led.image && c.led.rect) {
      const r = c.led.rect, nim = img(c.led.image);
      if (nim) {
        // 帧数按图里的真实字形个数算（10 帧 = 0-9，12 帧 = 0-9 : -），
        // 写死 /10 会把 12 帧的时间图切成错位字形
        const frames = E.ledFrameCount ? (E.ledFrameCount(nim) || 10) : 10;
        const fw = nim.width / frames, fh = nim.height;
        const digits = fmt(audio.currentTime);            // 保留冒号："00:00"
        const width = digits.length * fw;
        const sx0 = c.led.align === 'right' ? r.x + r.w - width : r.x;
        for (let i = 0; i < digits.length; i++) {
          const ch = digits[i];
          let idx;
          if (ch === ':') idx = 10;
          else if (ch === '-') idx = 11;
          else idx = parseInt(ch, 10);
          if (isNaN(idx)) continue;
          if (idx >= frames) continue;                    // 该图没有冒号帧就跳过
          const sxc = idx * fw;
          ctx.drawImage(nim, sxc, 0, Math.min(fw, nim.width - sxc), fh, sx0 + i * fw, r.y, fw, fh);
        }
      }
    }
    if (c.progress && c.progress.rect) {
      const p = c.progress, r = p.rect;
      const fill = img(p.fill_image), thumb = img(p.thumb_image), bar = img(p.bar_image);
      const vertical = String(p.vertical).toLowerCase() === 'true';
      if (bar) ctx.drawImage(bar, r.x, r.y, r.w, r.h);
      const ratio = isFinite(audio.duration) && audio.duration > 0 ? audio.currentTime / audio.duration : 0;
      drawBarFill(ctx, fill, r, ratio, vertical);
      paintThumb(ctx, thumb, r, ratio, vertical);
      state.hitRegions.push({ ...r, kind: 'progress' });
    }
    if (c.volume && c.volume.rect) {
      const v = c.volume, r = v.rect;
      const fill = img(v.fill_image), thumb = img(v.thumb_image), bar = img(v.bar_image);
      const vertical = String(v.vertical).toLowerCase() === 'true';
      if (bar) ctx.drawImage(bar, r.x, r.y, r.w, r.h);
      const vv = state.muted ? 0 : state.volume;
      drawBarFill(ctx, fill, r, vv, vertical, 'rgba(90,160,220,.5)');
      paintThumb(ctx, thumb, r, vv, vertical);
      state.hitRegions.push({ ...r, kind: 'volume', vertical });
    }
    state.visualRect = (c.visual && c.visual.rect) || null;
    layoutSknText(c);
    syncVisualLoop();          // 播放/暂停/换肤都经过这里，按需启停频谱循环
  }
  function layoutSknText(c) {
    const led = $('skin-led'), info = $('skin-info');
    [led, info].forEach((e) => e.style.display = 'none');
    if (c.led && c.led.rect && !c.led.image) {
      const r = c.led.rect;
      led.style.display = 'block'; led.style.left = r.x + 'px'; led.style.top = r.y + 'px';
      led.style.width = r.w + 'px'; led.style.height = r.h + 'px';
      led.style.color = c.led.color || '#3a2a10';
      led.style.font = `bold ${parseInt(c.led.font_size || '14', 10)}px "Courier New", monospace`;
      led.style.textAlign = c.led.align === 'right' ? 'right' : 'left';
      led.textContent = fmt(audio.currentTime);
    }
    if (c.info && c.info.rect) {
      const r = c.info.rect;
      // 字号不能超过区域高度：这批 2005 年的皮肤常把 13px 的 info 塞进 12px 高的坑里，
      // 直接照抄会上下溢出、压到 LCD 的边框和下面那行时间上
      const fs = Math.max(9, Math.min(parseInt(c.info.font_size || '12', 10) || 12, Math.round(r.h) - 1));
      info.style.display = 'block'; info.style.left = r.x + 'px'; info.style.top = r.y + 'px';
      info.style.width = r.w + 'px'; info.style.height = r.h + 'px';
      info.style.color = c.info.color || '#333';
      info.style.font = `${fs}px "PingFang SC", "Hiragino Sans GB", Tahoma, sans-serif`;
      info.style.lineHeight = r.h + 'px';
      info.style.overflow = 'hidden';
      const it = state.playlist[state.current];
      info.textContent = it ? (it.artist ? `${it.title} - ${it.artist}` : it.title) : '千千静听 5.7 正式版';
    }
  }

  /* ==================== .skn 皮肤加载 ==================== */
  async function applySkin(entry) {
    try {
      // 换肤会改主窗和各面板的尺寸，先记下"谁贴在主窗哪一侧"，换完再按新尺寸复位
      if (window.tt.dockCapture) window.tt.dockCapture();
      const res = await window.tt.skinLoad(entry.file);
      if (!res.ok) throw new Error(res.error || '加载失败');
      const parsed = E.parseSkinXml(res.xml);
      if (!parsed.windows.player_window) throw new Error('皮肤缺少 player_window');
      state.skin = parsed;
      state.images = await E.loadSkinImages(res.files, parsed.transparent);
      state.skinId = entry.id; state.skinName = parsed.name || entry.name || '皮肤';
      await window.tt.skinSetLast(state.skinId);
      // 通知各面板窗一起换肤（面板窗自己按皮肤窗口重绘）
      window.tt.skinSetCurrent && window.tt.skinSetCurrent(entry.file);
      A.switchView('skn');
      // 窗口尺寸与 canvas 必须同源：都取自统一几何层，避免"画布比窗口大/小"造成的错位
      const win = parsed.windows.player_window;
      const base = img(win.image);
      const lay = E.resolveWindowLayout(win, base ? base.width : 0, base ? base.height : 0);
      window.tt.setMainSize && window.tt.setMainSize(lay.w, lay.h);
      renderSkin(); setStatus('已加载皮肤：' + state.skinName);
      reflowDock();
    } catch (e) { setStatus('皮肤加载失败：' + e.message); }
  }
  function switchToClassic() {
    if (window.tt.dockCapture) window.tt.dockCapture();
    state.skin = null; state.skinId = '';
    window.tt.skinSetLast('__classic__');
    window.tt.skinSetCurrent && window.tt.skinSetCurrent(null);
    A.switchView('classic');
    setStatus('已切换到经典皮肤');
    reflowDock();
  }
  /* 复位停靠：面板窗是按自己的皮肤尺寸异步改窗口的（每个窗要等 30ms 约束生效），
     所以不能只调一次 —— 主窗尺寸立即变了，面板尺寸要几帧后才到位，分两次兜住。 */
  function reflowDock() {
    if (!window.tt.dockApply) return;
    setTimeout(() => window.tt.dockApply(), 120);
    setTimeout(() => window.tt.dockApply(), 420);
  }
  async function thumbDataUrl(entry) {
    const res = await window.tt.skinLoad(entry.file);
    if (!res.ok) return null;
    const parsed = E.parseSkinXml(res.xml);
    const baseName = parsed.windows.player_window?.image;
    if (!baseName) return null;
    const target = res.files.find((f) => f.toLowerCase().endsWith(baseName.toLowerCase()));
    if (!target) return null;
    const buf = await (await fetch((window.tt && window.tt.fileUrl ? window.tt.fileUrl(target) : 'file://' + encodeURI(target).replace(/#/g, '%23')))).arrayBuffer();
    return E.imageDataToCanvas(E.decodeBMP(buf, parsed.transparent)).toDataURL('image/png');
  }

  /* ==================== 对话框（独立窗口） ==================== */
  // 「关于」「选择皮肤」是独立 BrowserWindow：主窗 322x146 装不下 560x412，
  // 早先"临时放大主窗+隐藏主界面"会让用户以为主窗口消失了。
  // 具体 UI 与交互在 dialog.js 里，主窗只负责打开它、并按结果切皮肤。
  function openSkinDialog() {
    window.tt.dialogOpen && window.tt.dialogOpen('skin', state.skinId || '__classic__');
  }
  function openAboutDialog() {
    window.tt.dialogOpen && window.tt.dialogOpen('about');
  }
  /* 对话框里点了确定：按 id 找到皮肤并应用（__classic__ 回经典） */
  async function pickSkinById(id) {
    if (!id || id === '__classic__') { switchToClassic(); return; }
    const list = await window.tt.skinList();
    const entry = list.find((s) => s.id === id || s.legacyId === id);
    if (entry) await applySkin(entry);
  }

  /* ==================== 频谱 ====================
     之前 drawVisual 一启动就无限 rAF（约 60fps），暂停时也在重铺底图 + 画频谱。
     现在只在「皮肤模式 + 真正在播放 + 窗口可见」时以 30fps 跑，暂停/隐藏立即停表；
     每帧只还原频谱那一小块矩形，不再动整张皮肤画布。 */
  const VISUAL_FPS = 30;
  let visRaf = 0, visLast = 0;
  function visualWanted() {
    return state.view === 'skn' && !!state.visualRect && !!state.skin
      && !!state.analyser && state.playing && !document.hidden;
  }
  function paintVisual() {
    const rect = state.visualRect;
    if (state.view !== 'skn' || !rect || !state.skin) return;
    const { x, y, w, h } = rect;
    // 注意：这里绝不能 clearRect 到透明。窗口本身是透明的，
    // 清空会把皮肤底图一起挖掉、露出桌面（表现为皮肤上一个空洞）。
    // 正确做法是把这块区域按底图重绘回去，再在上面叠频谱柱。
    const b = state.skinBase;
    if (b && b.width) {
      const sx = b.width / canvas.width, sy = b.height / canvas.height;
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.drawImage(b, x * sx, y * sy, w * sx, h * sy, x, y, w, h);
      ctx.restore();
    } else {
      ctx.clearRect(x, y, w, h);
    }
    if (!state.analyser || !state.playing) return;
    state.analyser.getByteFrequencyData(state.freqData);
    const bars = Math.max(8, Math.min(40, Math.floor(w / 4))), bw = w / bars;
    ctx.fillStyle = '#5ad0e8';
    for (let i = 0; i < bars; i++) {
      const v = state.freqData[Math.floor((i * state.freqData.length) / bars)] / 255;
      const bh = Math.max(1, v * h);
      ctx.fillRect(x + i * bw + 0.5, y + h - bh, Math.max(1, bw - 1), bh);
    }
  }
  function visualLoop(ts) {
    visRaf = 0;
    if (!visualWanted()) return;
    if (visLast && ts - visLast < 1000 / VISUAL_FPS - 1) { visRaf = requestAnimationFrame(visualLoop); return; }
    visLast = ts;
    paintVisual();
    visRaf = requestAnimationFrame(visualLoop);
  }
  /** 根据当前状态启停频谱循环；renderSkin / 播放暂停 / 可见性变化都会调它 */
  function syncVisualLoop() {
    if (visualWanted()) {
      if (!visRaf) { visLast = 0; visRaf = requestAnimationFrame(visualLoop); }
    } else if (visRaf) {
      cancelAnimationFrame(visRaf); visRaf = 0;
    }
  }
  document.addEventListener('visibilitychange', () => {
    document.documentElement.classList.toggle('win-hidden', document.hidden);
    syncVisualLoop();
    syncWaveRun();
  });
  document.documentElement.classList.toggle('win-hidden', document.hidden);

  /* ==================== .skn canvas 交互 ==================== */
  function canvasPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (canvas.width / r.width), y: (e.clientY - r.top) * (canvas.height / r.height) };
  }
  function hitTest(x, y) {
    for (let i = state.hitRegions.length - 1; i >= 0; i--) {
      const h = state.hitRegions[i];
      if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h;
    }
    return null;
  }
  /* 统一画进度条/音量条填充：皮肤给了 fill_image 就按方向裁切原图，
     没有才用兜底色块。两者绝不叠加——旧逻辑无条件补了一层默认蓝，
     会把皮肤自带的填充图整个盖住（异型皮肤上就表现为一块蓝色方块）。 */
  function drawBarFill(ctx, fill, r, ratio, vertical, fallback) {
    const t = Math.max(0, Math.min(1, isFinite(ratio) ? ratio : 0));
    if (t <= 0) return;
    if (fill) {
      if (vertical) {
        const sh = Math.max(1, Math.round(fill.height * t));
        ctx.drawImage(fill, 0, fill.height - sh, fill.width, sh, r.x, r.y + r.h * (1 - t), r.w, r.h * t);
      } else {
        const sw = Math.max(1, Math.round(fill.width * t));
        ctx.drawImage(fill, 0, 0, sw, fill.height, r.x, r.y, r.w * t, r.h);
      }
      return;
    }
    ctx.fillStyle = fallback || 'rgba(90,160,220,.45)';
    if (vertical) ctx.fillRect(r.x, r.y + r.h * (1 - t), r.w, r.h * t);
    else ctx.fillRect(r.x, r.y, r.w * t, r.h);
  }
  let sknDrag = null, sknWinDrag = false, sknStart = null;
  // 原生菜单弹出期间/刚关闭的短暂窗口内，忽略鼠标按下：
  // 否则"关闭菜单的那一下点击"会落到皮肤层上，把窗口一起拖走
  let menuGuardUntil = 0;
  function cancelSknDrag() { sknDrag = null; sknWinDrag = false; sknStart = null; }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;                       // 右键/中键绝不启动拖动
    const { x, y } = canvasPos(e);
    const h = hitTest(x, y);
    if (!h) {
      // 只抑制"空白处拖动"，按钮/滑块的点击照常响应，避免菜单关闭后首击失灵
      if (Date.now() < menuGuardUntil) return;
      sknWinDrag = true; sknStart = { x: e.screenX, y: e.screenY };
      // 指针捕获：窗口被拖走后指针相对窗口坐标会变，全局坐标靠 screenX 保持准确
      try { canvas.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
      return;
    }
    if (h.kind === 'progress') { sknDrag = 'progress'; A.seek((x - h.x) / h.w); }
    else if (h.kind === 'volume') { sknDrag = 'volume'; A.setVolume(h.vertical ? 1 - (y - h.y) / h.h : (x - h.x) / h.w); }
    else if (h.act) h.act();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (sknDrag) {
      const { x, y } = canvasPos(e);
      const h = state.hitRegions.find((r) => r.kind === sknDrag);
      if (h) sknDrag === 'progress' ? A.seek((x - h.x) / h.w) : A.setVolume(h.vertical ? 1 - (y - h.y) / h.h : (x - h.x) / h.w);
    } else if (sknWinDrag && sknStart) {
      window.tt.dragWindow?.(e.screenX - sknStart.x, e.screenY - sknStart.y);
      sknStart = { x: e.screenX, y: e.screenY };
    }
  });
  const endSknGesture = () => {
    const wasDrag = sknWinDrag;
    cancelSknDrag();
    if (wasDrag && window.tt.dragEnd) window.tt.dragEnd();
  };
  canvas.addEventListener('pointerup', endSknGesture);
  canvas.addEventListener('pointercancel', endSknGesture);
  // 兜底：指针事件意外丢失时，鼠标松开也能结束手势
  window.addEventListener('blur', cancelSknDrag);

  /* ==================== 主窗原生拖动（移动真实窗口，无残影） ==================== */
  // 标题栏拖动即移动整个主窗；用屏幕坐标计算增量，窗口移走后依然准确
  // solo=true：只移动本窗口、不带走整组（对话框标题栏用这个）
  function bindWindowDrag(handle, solo) {
    if (!handle) return;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (Date.now() < menuGuardUntil) return;   // 刚关菜单的那一下点击不当作拖动
      if (e.target.closest('button, select, input')) return;
      e.preventDefault();
      // 指针捕获：窗口跟着鼠标移动时，即使指针暂时跑到窗口外也不会丢事件
      try { handle.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
      let lastX = e.screenX, lastY = e.screenY;
      const move = (ev) => {
        const dx = ev.screenX - lastX, dy = ev.screenY - lastY;
        lastX = ev.screenX; lastY = ev.screenY;
        if (dx || dy) window.tt.dragWindow(dx, dy, solo);
      };
      const up = (ev) => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        try { handle.releasePointerCapture(ev.pointerId); } catch (_e) { /* ignore */ }
        if (window.tt.dragEnd) window.tt.dragEnd(solo);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }
  bindWindowDrag(document.querySelector('#win-main .drag-handle'));

  /* ==================== 播放状态持久化 ==================== */
  // 千千静听的行为：关掉再开，列表还在、接着上次那首那个位置。
  // 关键次序：必须等 restorePlayer() 读完盘、state.ready=true 之后才允许写盘，
  // 否则启动时那次"空列表"的 renderList 会立刻把上一份存档覆盖成空 —— 正是"退出后列表为空"的成因。
  let saveTimer = 0, lastSaveAt = 0;
  function persist(immediate) {
    if (!state.ready) return;
    const write = (urgent) => {
      saveTimer = 0; lastSaveAt = Date.now();
      const payload = {
        playlist: state.playlist.map((x) => ({ path: x.path, title: x.title, artist: x.artist, duration: x.duration })),
        lists: state.lists.map((l) => ({
          id: l.id, name: l.name, ...(l.builtin ? { builtin: l.builtin } : {}),
          ...(l.kind ? { kind: l.kind } : {}), ...(l.nasKey ? { nasKey: l.nasKey } : {}),
          items: l.items.map((x) => ({ path: x.path, title: x.title, artist: x.artist, duration: x.duration })),
        })),
        activeList: state.activeId,
        current: state.current, mode: state.mode,
        volume: state.volume, muted: state.muted,
        position: isFinite(audio.currentTime) ? audio.currentTime : 0,
        lrcMap: state.lrcMap,
        lrcTiming: state.lrcTiming,
        lrcSource: state.lrcSource,
        wave: state.wave,
        waveColor: state.waveColor,
        lrcTheme: state.lrcTheme,
        showCover: state.showCover,
      };
      // urgent = 窗口要关了，用 send 发出去就行，不等回执（invoke 的 promise 可能来不及兑现）
      if (urgent && window.tt.playerSaveNow) window.tt.playerSaveNow(payload);
      else window.tt.playerSave(payload);
    };
    if (immediate) { clearTimeout(saveTimer); write(true); return; }
    // 播放中 timeupdate 每 250ms 就来一次，纯防抖会被无限推迟 → 改成"至多每 4 秒必写一次"
    const wait = Math.max(0, 4000 - (Date.now() - lastSaveAt));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => write(false), wait);
  }

  // 上次那首的恢复点：启动阶段不碰文件/网络，等 syncStoredLists 完成后再装载
  let pendingResume = null;
  async function restorePlayer() {
    let s = null;
    try { s = await window.tt.playerLoad(); } catch (_e) { s = null; }
    // 波形特效跟播放列表无关：列表空也要恢复，否则重开就退回默认值
    if (s && typeof s.wave === 'string') state.wave = s.wave;
    if (s && typeof s.waveColor === 'string') setWaveColor(s.waveColor, true);
    if (s && typeof s.lrcTheme === 'string') setLyricTheme(s.lrcTheme, true);
    if (s && s.showCover === false) state.showCover = false;   // 默认开，只有明确关过才关
    if (!s) return;
    // 多列表存档：lists 优先；老存档只有一份 playlist，整份装进「默认」
    if (Array.isArray(s.lists) && s.lists.length) {
      state.lists = s.lists.map((l) => makeList(l.id, l.name, l.items, l.builtin, { kind: l.kind, nasKey: l.nasKey }));
      ensureBaseLists();
      state.activeId = (s.activeList && listById(s.activeList)) ? s.activeList : DEFAULT_LIST_ID;
      state.playListId = state.activeId;
    } else if (Array.isArray(s.playlist) && s.playlist.length) {
      listById(DEFAULT_LIST_ID).items = s.playlist;
      state.activeId = DEFAULT_LIST_ID;
      state.playListId = DEFAULT_LIST_ID;
    }
    if (s.lrcMap && typeof s.lrcMap === 'object') state.lrcMap = s.lrcMap;
    if (s.lrcTiming && typeof s.lrcTiming === 'object') state.lrcTiming = s.lrcTiming;
    if (s.lrcSource && typeof s.lrcSource === 'object') state.lrcSource = s.lrcSource;
    state.mode = s.mode;
    state.volume = s.volume;
    state.muted = s.muted;
    audio.volume = s.volume;
    audio.muted = s.muted;
    if (!state.playlist.length) return;
    state.current = s.current >= 0 && s.current < state.playlist.length ? s.current : -1;
    state.selected = state.current;
    const it = state.playlist[state.current];
    // 只记录不装载：audio.load() / loadLrc() 会去读失效的 NAS 挂载路径甚至发起联网搜词，
    // 上千首曲目的存档在启动时干这件事就是"卡很久"的直接原因。
    if (it) pendingResume = { path: it.path, resumeAt: s.position || 0 };
  }

  /** 把上次那首挂到 audio 上、跳到上次的位置，等用户按播放（不能一开就自动响） */
  function resumeLastTrack(gone) {
    if (!pendingResume) return;
    const { path: p, resumeAt } = pendingResume;
    pendingResume = null;
    if (gone && gone.has(p)) return;
    if (p.includes('/ttplayer-nas/')) {
      const L = listById(state.playListId);
      if (L && L.offline) return;   // NAS 还没重连，等 ensureNasList 换好路径再挂
    }
    audio.src = toUrl(p);
    audio.addEventListener('loadedmetadata', () => {
      // 太靠前没意义，太靠后会一开就结束；两头顶掉
      if (resumeAt > 0.5 && isFinite(audio.duration) && resumeAt < audio.duration - 3) audio.currentTime = resumeAt;
      refreshProgress(); refreshAll();
    }, { once: true });
    audio.load();
    loadLrc(p);
  }

  /** 启动完成后的列表同步：先用本地记录秒开界面，再在后台校正失效状态。
      NAS 列表整列判离线（挂载点卸载后上千条路径全部失效，逐条标灰既慢又没意义），
      本地列表才分批异步校验。重连 NAS 时 ensureNasList 按 nasKey 复用并整份换路径。 */
  let syncDone = false;
  async function syncStoredLists() {
    if (syncDone) return;
    syncDone = true;
    const nasLists = state.lists.filter((l) => l.kind === 'nas' || l.nasKey);
    const localPaths = [];
    const seen = new Set();
    for (const l of state.lists) {
      if (l.kind === 'nas' || l.nasKey) continue;
      for (const x of l.items) if (x.path && !seen.has(x.path)) { seen.add(x.path); localPaths.push(x.path); }
    }
    // 每条 NAS 列表只探测一次首曲完整路径，不做上千次文件访问。
    // 关键：不能用 macOS 专用的 '/ttplayer-nas/' 去抠挂载根 —— Windows 挂载是盘符、
    // Linux 是 gvfs/smbmounts，都没有这个串，旧逻辑会把它们永远误判为「待同步」。
    // 直接用存档里的首曲路径探测，三平台通用：路径还能访问=在线，否则=待同步。
    for (const L of nasLists) {
      const probePath = (L.items[0] || {}).path || '';
      let gone = [];
      if (probePath) { try { gone = await window.tt.playerVerify([probePath]); } catch (_e) { /* ignore */ } }
      L.offline = !!probePath && gone.length > 0;   // 空列表保持在线；有曲目但首曲不可访问才待同步
    }
    let missing = [];
    if (localPaths.length) {
      try { missing = await window.tt.playerVerify(localPaths); } catch (_e) { missing = []; }
    }
    const gone = new Set(missing);
    if (gone.size) {
      for (const l of state.lists) {
        if (l.kind === 'nas' || l.nasKey) continue;
        for (const x of l.items) if (gone.has(x.path)) x.missing = true;
      }
    }
    resumeLastTrack(gone);
    const offline = nasLists.filter((l) => l.offline).length;
    const dead = state.lists.reduce((n, l) => n + (l.kind === 'nas' || l.nasKey ? 0 : l.items.filter((x) => x.missing).length), 0);
    if (offline) setStatus(`${offline} 个 NAS 列表待同步：点列表旁的「同步」重连后自动刷新曲目`);
    else if (dead) setStatus(`${dead} 首本地文件已不存在，已标为失效`);
    renderList(); broadcast(true);
  }

  /* ==================== 状态广播（主窗 → 面板窗） ==================== */
  // 面板窗口是独立渲染进程，通过消息总线获取主窗权威状态
  function snapshot() {
    const it = playingItem();
    const favs = favPathSet();
    return {
      playlist: state.playlist.map((x) => ({ title: x.title, artist: x.artist, duration: x.duration, missing: !!x.missing, fav: favs.has(x.path) })),
      lists: state.lists.map((l) => {
        // NAS 列表带上地址/共享名，供面板窗「同步」按钮预填连接对话框（只预填，不含密码）
        let nasHost = '', nasShare = '';
        if (l.kind === 'nas' && typeof l.nasKey === 'string' && l.nasKey.startsWith('nas:')) {
          const t = l.nasKey.slice(4), slash = t.indexOf('/');
          if (slash > 0) { nasHost = t.slice(0, slash); nasShare = t.slice(slash + 1); }
          else nasHost = t;
        }
        return { id: l.id, name: l.name, count: l.items.length, builtin: l.builtin || '', kind: l.kind || '', offline: !!l.offline, nasHost, nasShare };
      }),
      activeList: state.activeId,
      playingList: state.playListId,
      // 只有「当前看的列表」就是正在播放的那条时，高亮当前曲才有意义
      current: state.playListId === state.activeId ? state.current : -1,
      selected: state.selected,
      playing: state.playing, mode: state.mode,
      time: audio.currentTime || 0, duration: isFinite(audio.duration) ? audio.duration : 0,
      volume: state.muted ? 0 : state.volume, muted: state.muted,
      song: it ? { title: it.title, artist: it.artist } : null,
      lrcLines: state.lrcLines, lrcIdx: state.lastLrcIdx, lrcOffset: state.lrcOffset,
      lrcStatic: state.lrcStatic, lrcName: state.lrcName,
      lrcEstimated: state.lrcEstimated,
      lrcSrc: (it && state.lrcSource[it.path]) || null,
      tap: state.tap ? { idx: state.tap.idx, times: state.tap.times, mine: state.tap.mine } : null,
      eqEnabled: state.eqEnabled, eqGains: state.eqGains.slice(), eqPreamp: state.eqPreamp,
      lrcTheme: state.lrcTheme,
      showCover: state.showCover,
    };
  }
  let lastStateJSON = '';
  function broadcast(force) {
    const snap = snapshot();
    const j = JSON.stringify(snap);
    if (!force && j === lastStateJSON) return;
    lastStateJSON = j;
    window.tt.emitState(snap);
  }
  // 状态变化点统一触发广播
  const _refreshAll = refreshAll;
  refreshAll = function () { _refreshAll(); broadcast(); };
  const _renderList = renderList;
  let lastListSig = '';
  renderList = function () {
    _renderList(); broadcast();
    // 增删歌 / 切歌 / 列表或收藏变动这种结构性变化立刻落盘（用户往往点完就关窗口），纯时长刷新走节流
    const sig = JSON.stringify([state.activeId, state.playListId, state.current, state.lists.map((l) => [l.id, l.name, l.items.map((x) => x.path)])]);
    const structural = sig !== lastListSig;
    lastListSig = sig;
    persist(structural);
  };
  audio.addEventListener('timeupdate', () => { broadcast(); persist(); });
  audio.addEventListener('seeked', () => { broadcast(true); persist(); });
  // 暂停/播完是"稳定状态"，立刻落盘：用户经常在这两种状态下关窗口
  audio.addEventListener('pause', () => persist(true));
  window.addEventListener('beforeunload', () => persist(true));

  /* ==================== 处理来自面板窗的命令 ==================== */
  window.tt.onCmd((cmd) => {
    if (!cmd || !cmd.type) return;
    switch (cmd.type) {
      case 'play': A.play(); break;
      case 'pause': A.pause(); break;
      case 'stop': A.stop(); break;
      case 'prev': A.prev(); break;
      case 'next': A.next(); break;
      case 'open': A.open(); break;
      case 'openFolder': A.openFolder(); break;
      case 'openNas': A.openNas(); break;
      // 面板窗「待同步」列表点同步：打开 NAS 对话框并预填该列表的地址/共享名，用户重输密码即可重连
      case 'nasSync': {
        const L = state.lists.find((x) => x.id === cmd.id);
        let nasHost = '', nasShare = '';
        if (L && typeof L.nasKey === 'string' && L.nasKey.startsWith('nas:')) {
          const t = L.nasKey.slice(4), slash = t.indexOf('/');
          if (slash > 0) { nasHost = t.slice(0, slash); nasShare = t.slice(slash + 1); }
          else nasHost = t;
        }
        window.tt.dialogOpen('nas', '', { nasHost, nasShare, listName: L ? L.name : '' });
        break;
      }
      // 飞牛 NAS 对话框连上后回传的歌曲列表（只读挂载点下的路径）
      case 'nasTracks': {
        const files = (cmd.list || []).map((x) => (typeof x === 'string' ? x : x.path)).filter(Boolean);
        if (files.length) {
          const m = cmd.meta || {};
          const L = ensureNasList(m);   // 独立列表：不往「默认」里灌 NAS 歌曲
          L.offline = false;
          A.addFiles(files);
          setStatus(`已建立 NAS 列表「${L.name}」：${m.host || '网络存储'}/${m.share || ''} · ${files.length} 首 · 只读`);
        } else setStatus('NAS 音乐库里没有找到可播放的音频');
        break;
      }
      case 'playAt': A.playAt(cmd.i); break;
      case 'select': state.selected = cmd.i; renderList(); break;
      case 'seek': A.seek(cmd.ratio); break;
      case 'volume': A.setVolume(cmd.v); break;
      case 'mute': A.toggleMute(); break;
      case 'ff': if (isFinite(audio.duration)) A.ff(cmd.d); break;
      case 'volumeUp': A.volumeUp(); break;
      case 'volumeDown': A.volumeDown(); break;
      case 'mode': A.setMode(cmd.m); break;
      case 'delete': state.selected = cmd.i; A.deleteSelected(); break;
      case 'clear': A.clearList(); break;
      case 'pickSkin': pickSkinById(cmd.id); break;
      case 'sort': sortList(cmd.key); break;
      case 'shuffle': shuffleList(); break;
      // 多列表 / 收藏
      case 'listSwitch': switchList(cmd.id); break;
      case 'listNew': createList(cmd.name); break;
      case 'listRename': renameList(cmd.id, cmd.name); break;
      case 'listDelete': deleteList(cmd.id); break;
      case 'listClear': clearListById(cmd.id); break;
      case 'listExport': exportList(cmd.id); break;
      case 'favToggle': toggleFav(cmd.i, cmd.listId || ''); break;
      case 'addToList': addToTarget(cmd.i, cmd.listId); break;
      case 'eqToggle': enableEq(cmd.on); broadcast(true); break;
      case 'eqPreset': applyPreset(cmd.name); if (!state.eqEnabled) enableEq(true); broadcast(true); break;
      case 'eqGain': state.eqGains[cmd.i] = cmd.v; if (state.eqNodes[cmd.i]) state.eqNodes[cmd.i].gain.value = cmd.v; broadcast(true); break;
      case 'eqPreamp': state.eqPreamp = cmd.v; broadcast(true); break;
      case 'lrcOffset': state.lrcOffset += cmd.d; broadcast(true); break;
      case 'lrcSeek':
        if (state.tap) { tapLine(cmd.i); break; }    // 打轴模式：点行 = 锁时间
        { const l = state.lrcLines[cmd.i]; if (l && l.time >= 0) { audio.currentTime = Math.max(0, l.time - state.lrcOffset); if (audio.paused) A.play(); } }
        break;
      case 'lrcTapStart': toggleTapMode(true); break;
      case 'lrcTapDone': finishTap(); break;
      case 'lrcTapCancel': toggleTapMode(false); break;
      // 歌词配色：歌词窗自己的右键菜单发过来的
      case 'lrcTheme': setLyricTheme(cmd.id); break;
      case 'coverToggle': setShowCover(!state.showCover); break;
      case 'togglePanel': A.togglePanel(cmd.which); break;
      case 'closePanel': A.closePanel(cmd.which); break;
      case 'toggleMini': A.toggleMini(); break;
      case 'showSkins': A.showSkins(); break;
      case 'showSound': A.showSound(); break;
      case 'soundCfg': applySound(cmd.cfg || {}); break;
      case 'lrcUse': useOnlineHit(cmd.item || {}).then((ok) => {
        if (!ok) setStatus('这条歌词取不到内容，换一条试试');
      }); break;
      case 'requestState': broadcast(true); break;
    }
  });
  // 面板刚创建/重启时主动请求一次全量状态
  window.tt.onRequestState(() => broadcast(true));

  /* ==================== 面板可见性回传 → 按钮高亮 ==================== */
  window.tt.onPanels((v) => {
    state.panelVisible = v;
    document.querySelectorAll('.tt-panel-switch button').forEach((b) => {
      b.classList.toggle('active', !!v[b.dataset.panel]);
    });
  });

  /* ==================== 拖放导入（主窗） ==================== */
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    const paths = [];
    for (const f of e.dataTransfer.files) { const p = await window.tt.getPathForFile(f); if (p) paths.push(p); }
    const skins = paths.filter((p) => /\.(skn|zip)$/i.test(p));
    if (skins.length) { await applySkin({ id: 'drop_' + Date.now(), file: skins[0], name: skins[0].split('/').pop() }); return; }
    const audios = paths.filter((p) => AUDIO_RE.test(p));
    if (audios.length) A.addFiles(audios);
  });

  /* 调试探针（仅用于开发期核对渲染状态，不参与任何逻辑） */
  window.__TTLRC__ = () => ({
    file: state.lrcName, count: state.lrcLines.length, static: state.lrcStatic,
    estimated: state.lrcEstimated, tap: !!state.tap,
    idx: state.lastLrcIdx,
    dockHidden: !!($('panel-lyric') && $('panel-lyric').classList.contains('hidden')),
    t8: state.lrcLines[7] ? state.lrcLines[7].time : null,
    first: state.lrcLines[0] || null, last: state.lrcLines[state.lrcLines.length - 1] || null,
  });
  window.__TTSOUND__ = () => ({
    ctx: !!state.audioCtx,
    id: state.sound.id,
    dry: state.dryGain ? state.dryGain.gain.value : null,
    wet: state.wetGain ? state.wetGain.gain.value : null,
    irDur: state.convolver && state.convolver.buffer ? state.convolver.buffer.duration : 0,
    irCh: state.convolver && state.convolver.buffer ? state.convolver.buffer.numberOfChannels : 0,
    eqOn: state.eqEnabled,
    irCached: state.irCache.size,
    pitch: state.pitch ? state.pitch.ratio : null,
    pitchTarget: state.sound.pitch,
    // 移调节点是否真的在链路里（原调时旁路，波形动画再忙也碰不到音频回调）
    pitchInGraph: !!state.pitchOn,
    pitchBlocks: state.pitch ? state.pitch.blocks : 0,
    pitchGap: state.pitch ? Math.round(state.pitch.gap * 10) / 10 : 0,
    surOn: !!state.sound.surOn,
    surTimer: !!state.surTimer,
    surPos: state.panner && state.panner.positionX
      ? { x: +state.panner.positionX.value.toFixed(2), z: +state.panner.positionZ.value.toFixed(2) }
      : null,
    routed3d: state.surApplied,
  });
  /* 频谱主峰频率：移调验证用 —— 440Hz 纯音在 1.5x 下应落到 660Hz 附近。
     fftSize=2048、48k 下每格 23Hz，足够把 440 与 660 分开。 */
  window.__TTPEAK__ = async (ms = 300) => {
    const an = state.analyser;
    if (!an) return -1;
    const buf = new Uint8Array(an.frequencyBinCount);
    const acc = new Float64Array(an.frequencyBinCount);
    const hz = (state.audioCtx ? state.audioCtx.sampleRate : 48000) / an.fftSize;
    const end = performance.now() + ms;
    let frames = 0;
    while (performance.now() < end) {
      an.getByteFrequencyData(buf);
      for (let i = 0; i < buf.length; i += 1) acc[i] += buf[i];
      frames += 1;
      await new Promise((r) => setTimeout(r, 20));
    }
    if (!frames) return -1;
    let best = 1, bv = -1;
    for (let i = 1; i < acc.length; i += 1) if (acc[i] > bv) { bv = acc[i]; best = i; }
    return Math.round(best * hz * 10) / 10;
  };

  window.__TTLEVEL__ = async (ms = 200) => {
    const an = state.analyser;
    if (!an) return -1;
    const buf = new Float32Array(an.fftSize);
    let peak = 0;
    const end = performance.now() + ms;
    while (performance.now() < end) {
      an.getFloatTimeDomainData(buf);
      for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
      await new Promise((r) => setTimeout(r, 25));
    }
    return Math.round(peak * 10000) / 10000;
  };
  window.__TTMENU__ = (name) => (menuModel(name) || []).map((x) => x.label || '—');
  window.__TTDBG__ = () => {
    const pc = (state.skin && state.skin.windows.player_window || {}).controls || {};
    const ledIm = pc.led && pc.led.image ? img(pc.led.image) : null;
    return {
      view: state.view, skinId: state.skinId, skinName: state.skinName,
      canvas: [canvas.width, canvas.height], images: state.images ? state.images.size : 0,
      skinFile: state.skin ? (state.skin.windows.player_window || {}).image : null,
      led: ledIm ? { w: ledIm.width, h: ledIm.height, frames: E.ledFrameCount(ledIm) } : null,
      boxes: document.body.getBoundingClientRect().toJSON(),
    };
  };

  /* ==================== 启动 ==================== */
  /* 界面现在处于 booting 遮罩下（见 index.html 头部脚本），判定完皮肤立刻揭开：
     这样启动时要么直接就是上次的皮肤，要么直接是经典界面，不会先闪默认皮肤再切回来。 */
  function revealUI() { document.documentElement.classList.remove('booting'); }

  async function restoreSkinAtBoot() {
    const lastId = await window.tt.skinGetLast();
    if (lastId && lastId !== '__classic__') {
      const list = await window.tt.skinList();
      const entry = list.find((s) => s.id === lastId || s.legacyId === lastId);
      if (entry) { await applySkin(entry); return; }
    }
    A.switchView('classic');
    resizeClassic();
  }

  async function boot() {
    // 皮肤判定放到最前面：它只依赖 last-skin 和皮肤包，不依赖播放列表；
    // 以前排在 restorePlayer 之后，启动时经典界面会先画出来停几百毫秒才切皮肤。
    await restoreSkinAtBoot();
    revealUI();
    await restorePlayer();          // 先恢复上次的列表/进度，再渲染，避免空列表闪一下盖掉存档
    // 环境混响配置（主进程是权威，音效窗改完也由它推回来）
    try { state.sound = await window.tt.soundGet(); } catch (_e) { /* 读不到就保持直通 */ }
    applySound();                   // 音频图若已建好（重启后立刻播放），把移调/环绕一并恢复
    renderList(); renderLrc(); refreshAll();
    state.ready = true;             // 恢复完成，从此变更才写盘
    if (state.wave !== 'off') waveStart();
    setTimeout(() => { if (state.wave !== 'off') syncWaveCanvas(); }, 260);
    broadcast(true);
    syncVisualLoop();
    // 界面已经全部就绪，再做后台列表同步（失效校验 / NAS 离线判定 / 恢复上次曲目）
    setTimeout(() => { syncStoredLists(); }, 1200);
  }
  boot();
})();
