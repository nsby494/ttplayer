/* ============================================================
   面板窗口脚本（role = playlist / eq / lyric / mini）
   每个模块独立窗口：本脚本只渲染自己那个模块，
   状态从主窗（role=main，持有 audio 引擎）经消息总线同步，
   用户操作以命令（bus:cmd）回传给主窗执行。
   ============================================================ */
(() => {
  const ROLE = window.__WIN_ROLE__ || (new URLSearchParams(location.search).get('win')) || 'main';
  if (ROLE === 'main') return; // 主窗由 renderer.js 负责
  if (ROLE === 'dialog') return; // 对话框窗口由 dialog.js 负责

  const tt = window.tt;
  const $ = (id) => document.getElementById(id);
  const fmt = (s) => {
    if (!isFinite(s) || s < 0) s = 0;
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const send = (cmd) => tt.emitCmd(cmd);

  /* 歌词配色方案（id 与 renderer.js 的 LRC_THEMES 一致，色值在 styles.css）
     面板窗不需要知道色值，只要把选中的 id 回传给主窗，主窗广播后各窗统一 apply。 */
  const LRC_THEMES = [
    { id: 'night', name: '经典夜蓝' },
    { id: 'midnight', name: '午夜黑' },
    { id: 'paper', name: '米黄书页' },
    { id: 'ink', name: '水墨' },
    { id: 'bamboo', name: '竹林' },
    { id: 'neon', name: '霓虹' },
  ];

  /* ==================== 皮肤状态 ==================== */
  const E = window.SkinEngine;
  const SKIN_WIN_KEY = { playlist: 'playlist_window', eq: 'equalizer_window', lyric: 'lyric_window', mini: 'mini_window' };
  let skinOn = false, skinCfg = null, skinFile = '', classicSize = null;
  // 皮肤模式下把内容渲染到皮肤层的内容槽，经典模式下仍是原来的 DOM
  const hostList = () => (skinOn ? $('skn-list') : $('playlist'));
  const hostEq = () => (skinOn ? $('skn-eq') : $('eq-bars'));
  const hostLyric = () => (skinOn ? $('skn-list') : $('lyric-view'));

  /* ==================== 原生窗口拖动 ==================== */
  // 拖动标题栏 = 移动真实窗口（系统原生合成，不会留下透明区域残影）
  function bindWindowDrag(handle) {
    if (!handle) return;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, select, input')) return;
      e.preventDefault();
      // 指针捕获：窗口跟着鼠标移动，指针短暂跑出窗口也不会断掉拖动
      try { handle.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
      let lastX = e.screenX, lastY = e.screenY;
      const move = (ev) => {
        const dx = ev.screenX - lastX, dy = ev.screenY - lastY;
        lastX = ev.screenX; lastY = ev.screenY;
        if (dx || dy) tt.dragWindow(dx, dy);
      };
      const up = (ev) => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        try { handle.releasePointerCapture(ev.pointerId); } catch (_e) { /* ignore */ }
        tt.dragEnd();
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }
  document.querySelectorAll('.drag-handle').forEach(bindWindowDrag);

  // 关闭本面板
  document.querySelectorAll('[data-panel-close]').forEach((b) => {
    b.addEventListener('click', (e) => { e.stopPropagation(); tt.panel(b.dataset.panelClose, false); });
  });

  /* ==================== 轻量弹出菜单（面板窗内部） ==================== */
  let menuEl = null;
  function closeMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
    document.removeEventListener('mousedown', onDocDown, true);
  }
  function onDocDown(e) { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }
  // 菜单是 fixed 的自动宽度容器，一行超长歌名会把整个菜单撑宽：按码点截断只显示前面一段，完整名放进 title
  function clipLabel(s, max) {
    const a = Array.from(String(s || ''));
    return a.length > max ? a.slice(0, max).join('') + '…' : a.join('');
  }
  function showMenu(items, x, y) {
    closeMenu();
    const box = document.createElement('div');
    box.className = 'panel-menu';
    // 皮肤列表窗可能很小（如 F1 只有 302x142）：紧凑行高 + 限高滚动，避免菜单被窗口裁掉下半截
    if (window.innerHeight < 260) box.classList.add('compact');
    for (const it of items) {
      if (it.sep) { const s = document.createElement('div'); s.className = 'pm-sep'; box.appendChild(s); continue; }
      if (it.head) {
        const h = document.createElement('div'); h.className = 'pm-head';
        h.textContent = clipLabel(it.label, 20);
        h.title = String(it.label || '');
        box.appendChild(h); continue;
      }
      const row = document.createElement('div');
      row.className = 'pm-item' + (it.checked ? ' checked' : '');
      row.innerHTML = `<span>${esc(it.label)}</span>${it.key ? `<em>${esc(it.key)}</em>` : ''}`;
      row.addEventListener('click', () => { closeMenu(); it.act && it.act(); });
      box.appendChild(row);
    }
    document.body.appendChild(box);
    const r = box.getBoundingClientRect();
    box.style.left = Math.max(2, Math.min(x, window.innerWidth - r.width - 2)) + 'px';
    box.style.top = Math.max(2, Math.min(y, window.innerHeight - r.height - 2)) + 'px';
    menuEl = box;
    setTimeout(() => document.addEventListener('mousedown', onDocDown, true), 0);
  }

  /* ==================== 窗口拉伸（列表 / 歌词） ==================== */
  // 拖右下角/右边缘/下边缘改变真实窗口尺寸，内容由 CSS flex 自适应
  function bindResize() {
    document.querySelectorAll('.rz-grip').forEach((g) => {
      if (g.dataset.rzBound) return;          // 皮肤层的抓手是后挂的，允许重复调用
      g.dataset.rzBound = '1';
      g.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        try { g.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
        const dir = g.dataset.rz;
        let lastX = e.screenX, lastY = e.screenY;
        const move = (ev) => {
          const dx = dir === 's' ? 0 : ev.screenX - lastX;
          const dy = dir === 'e' ? 0 : ev.screenY - lastY;
          lastX = ev.screenX; lastY = ev.screenY;
          if (dx || dy) tt.resizeBy(dx, dy);
        };
        const up = (ev) => {
          g.removeEventListener('pointermove', move);
          g.removeEventListener('pointerup', up);
          g.removeEventListener('pointercancel', up);
          try { g.releasePointerCapture(ev.pointerId); } catch (_e) { /* ignore */ }
          tt.resizeEnd();
        };
        g.addEventListener('pointermove', move);
        g.addEventListener('pointerup', up);
        g.addEventListener('pointercancel', up);
      });
    });
  }

  /* ==================== 状态接收 ==================== */
  let st = {
    playlist: [], current: -1, selected: -1, playing: false, mode: 0,
    lists: [], activeList: 'default', playingList: 'default',
    time: 0, duration: 0, volume: 0.7, muted: false, song: null,
    lrcLines: [], lrcIdx: -1, lrcOffset: 0, eqEnabled: false, eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    lrcTheme: 'night', showCover: true,
  };
  tt.onState((snap) => { st = snap; render(); });

  /* 封面由主进程广播（抓取结果 / 缓存命中都会来一条），面板只负责贴图。
     注意别把它塞进 st：st 每次都被整份 snapshot 覆盖，封面字段会被抹掉。 */
  let coverUrl = '';
  let coverAlbum = '';        // 封面源匹配到的专辑名（酷我/网易云/iTunes），拿不到就是空
  tt.onCover && tt.onCover((payload) => {
    coverUrl = (payload && payload.url) || '';
    coverAlbum = (payload && payload.album) || '';
    if (ROLE === 'lyric') renderDisc();
  });

  /* ==================== 多列表 / 收藏 界面工具 ====================
     列表数据由主窗持有，这里只渲染树/条、收集输入并发命令。
     新建/重命名/删除确认都用窗内小弹窗（Electron 不支持 window.prompt）。 */
  const LIST_NAME_MAX = 24;
  const activeListInfo = () => (st.lists || []).find((l) => l.id === st.activeList)
    || { id: 'default', name: '默认', count: 0, builtin: 'default' };

  let toastEl = null, toastTimer = 0;
  function toast(msg) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'pl-toast'; document.body.appendChild(toastEl); }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (toastEl) toastEl.classList.remove('show'); }, 1500);
  }

  let modalEl = null;
  function closeModal() {
    if (!modalEl) return;
    modalEl.remove(); modalEl = null;
  }
  /** 窗内命名/确认弹窗：返回输入字符串（取消为 null）或布尔（确认弹窗） */
  function askModal({ title, value = '', placeholder = '', okText = '确定', message = '', input = true }) {
    return new Promise((resolve) => {
      closeModal();
      const wrap = document.createElement('div');
      wrap.className = 'list-modal';
      wrap.innerHTML = `<div class="lm-card">
        <div class="lm-title">${esc(title)}</div>
        ${input
    ? `<input type="text" class="lm-input" maxlength="${LIST_NAME_MAX}" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off">`
    : `<div class="lm-msg">${esc(message)}</div>`}
        <div class="lm-btns"><button type="button" class="lm-cancel">取消</button><button type="button" class="lm-ok">${esc(okText)}</button></div>
      </div>`;
      document.body.appendChild(wrap);
      modalEl = wrap;
      const inp = wrap.querySelector('.lm-input');
      const finish = (v) => {
        if (modalEl !== wrap) return;
        wrap.remove(); modalEl = null;
        resolve(v);
      };
      wrap.querySelector('.lm-cancel').addEventListener('click', (e) => { e.stopPropagation(); finish(input ? null : false); });
      wrap.querySelector('.lm-ok').addEventListener('click', (e) => { e.stopPropagation(); finish(input ? (inp ? inp.value.trim() : '') : true); });
      wrap.addEventListener('mousedown', (e) => { e.stopPropagation(); if (e.target === wrap) finish(input ? null : false); });
      wrap.addEventListener('pointerdown', (e) => e.stopPropagation());
      wrap.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(input ? (inp ? inp.value.trim() : '') : true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(input ? null : false); }
      });
      if (inp) {
        inp.value = value || '';
        setTimeout(() => { try { inp.focus(); inp.select(); } catch (_e) { /* ignore */ } }, 0);
      }
    });
  }
  const askName = (title, value, placeholder) => askModal({ title, value, placeholder, input: true });

  function newListFlow() {
    askName('新建列表', '', '给新列表起个名字').then((name) => {
      if (!name) return;
      send({ type: 'listNew', name });
      toast(`已新建「${name}」`);
    });
  }
  function renameListFlow(l) {
    if (!l || l.builtin === 'fav') { toast('内置「收藏」列表不能改名'); return; }
    askName('重命名列表', l.name, '列表名称').then((name) => {
      if (!name || name === l.name) return;
      send({ type: 'listRename', id: l.id, name });
      toast(`已重命名为「${name}」`);
    });
  }
  function deleteListFlow(l) {
    if (!l || l.builtin) return;
    askModal({ title: '删除列表', message: `确定删除列表「${l.name}」吗？其中的 ${l.count} 首歌会一并移除（不会删除磁盘文件）。`, okText: '删除', input: false }).then((yes) => {
      if (!yes) return;
      send({ type: 'listDelete', id: l.id });
      toast(`已删除「${l.name}」`);
    });
  }
  function clearListFlow(l) {
    if (!l || !l.count) return;
    askModal({ title: '清空列表', message: `确定清空「${l.name}」里的 ${l.count} 首歌吗？`, okText: '清空', input: false }).then((yes) => {
      if (!yes) return;
      send({ type: 'clear' });
      toast(`已清空「${l.name}」`);
    });
  }

  /** 列表管理菜单：经典工具条「列表」与皮肤工具条第 3 格共用 */
  function openListMenu(x, y) {
    const lists = (st.lists && st.lists.length) ? st.lists : [{ id: 'default', name: '默认', count: 0, builtin: 'default' }];
    const cur = activeListInfo();
    const rows = [{ head: true, label: '播放列表' }];
    lists.slice(0, 14).forEach((l) => rows.push({
      label: `${l.kind === 'nas' ? '◉ ' : (l.builtin === 'fav' ? '♥ ' : '')}${l.name} (${l.count})${l.offline ? ' · 待同步' : ''}`,
      checked: l.id === st.activeList,
      act: () => send({ type: 'listSwitch', id: l.id }),
    }));
    rows.push({ sep: true });
    rows.push({ label: '新建列表…', act: newListFlow });
    if (cur.builtin !== 'fav') rows.push({ label: '重命名当前列表…', act: () => renameListFlow(cur) });
    rows.push({ label: '保存当前列表…', key: 'M3U', act: () => send({ type: 'listExport', id: st.activeList }) });
    if (cur.count) rows.push({ label: '清空当前列表', act: () => clearListFlow(cur) });
    if (!cur.builtin) rows.push({ label: '删除当前列表', act: () => deleteListFlow(cur) });
    showMenu(rows, x, y);
  }

  /* ==================== 播放列表 ==================== */
  const MODE_NAMES = ['顺序播放', '循环播放', '随机播放', '单曲播放', '单曲循环'];

  /* ---------- 歌曲搜索 ----------
     经典皮肤用工具条下方的 #pl-search，皮肤模式用浮在列表槽顶部的 #skn-search；
     两边共用同一份状态（searchOpen / searchQuery），过滤逻辑只改「显示哪些行」，
     行的 data-i 仍是原始列表索引，所以选中/双击播放/上下跳转都不会错位。 */
  let searchOpen = false;
  let searchQuery = '';
  let searchHits = [];        // 命中的原始索引（对应 st.playlist）
  let searchScrollTo = -1;    // 下一次重绘后需要滚到可见的原始索引

  const searchTerms = () => searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  function computeSearchHits() {
    const terms = searchTerms();
    if (!terms.length) return [];
    const out = [];
    st.playlist.forEach((it, i) => {
      const hay = `${it.title || ''} ${it.artist || ''}`.toLowerCase();
      if (terms.every((w) => hay.includes(w))) out.push(i);
    });
    return out;
  }
  const rxEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** 把命中关键词包成 <mark>；按原文切分后再逐段转义，不会在 HTML 实体里乱匹配 */
  function markName(text, terms) {
    const raw = String(text || '');
    if (!terms || !terms.length) return esc(raw);
    const re = new RegExp('(' + terms.slice().sort((a, b) => b.length - a.length).map(rxEsc).join('|') + ')', 'gi');
    return raw.split(re).map((part, i) => (i % 2 ? `<mark class="pl-hl">${esc(part)}</mark>` : esc(part))).join('');
  }
  const searchInputEl = () => (skinOn ? $('skn-search-input') : $('pl-search-input'));

  /** 同步搜索条的显隐、输入值与命中计数（不重绘列表） */
  function syncSearchUi() {
    searchHits = computeSearchHits();
    for (const pre of ['pl', 'skn']) {
      const box = $(pre + '-search'), inp = $(pre + '-search-input'), cnt = $(pre + '-search-cnt');
      if (box) box.classList.toggle('hidden', !searchOpen || (pre === 'skn' && !skinOn));
      if (inp && inp.value !== searchQuery) inp.value = searchQuery;
      if (cnt) {
        const terms = searchTerms();
        cnt.textContent = terms.length ? (searchHits.length ? `${searchHits.length} 首` : '无匹配') : '';
        cnt.classList.toggle('none', !!terms.length && !searchHits.length);
      }
    }
  }

  function ensureSearchBuilt() {
    if (ensureSearchBuilt.done) return;
    ensureSearchBuilt.done = true;
    for (const pre of ['pl', 'skn']) {
      const inp = $(pre + '-search-input');
      if (!inp) continue;
      inp.addEventListener('input', () => {
        searchQuery = inp.value;
        if (pre === 'skn') $('pl-search-input').value = inp.value; else if ($('skn-search-input')) $('skn-search-input').value = inp.value;
        searchScrollTo = -1;
        plSig = '';
        syncSearchUi();
        renderPlaylist();
      });
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); jumpSearchHit(e.shiftKey ? -1 : 1); }
        else if (e.key === 'Escape') { e.preventDefault(); closeSearch(true); }
      });
      inp.addEventListener('pointerdown', (e) => e.stopPropagation());
      const closeBtn = $(pre + '-search-close');
      if (closeBtn) closeBtn.addEventListener('click', (e) => { e.stopPropagation(); closeSearch(true); });
      const prev = $(pre + '-search-prev'), next = $(pre + '-search-next');
      if (prev) prev.addEventListener('click', (e) => { e.stopPropagation(); jumpSearchHit(-1); });
      if (next) next.addEventListener('click', (e) => { e.stopPropagation(); jumpSearchHit(1); });
    }
  }

  function openSearch() {
    if (ROLE !== 'playlist') return;
    ensureSearchBuilt();
    searchOpen = true;
    if (skinOn) layoutPanelSkin();     // 皮肤槽要给搜索条让出顶部位置
    plSig = '';
    syncSearchUi();
    renderPlaylist();
    const inp = searchInputEl();
    if (inp) { inp.focus(); inp.select(); }
  }

  function closeSearch(clear) {
    if (!searchOpen && !clear) return;
    searchOpen = false;
    if (clear) { searchQuery = ''; searchScrollTo = -1; }
    plSig = '';
    if (skinOn) layoutPanelSkin();
    syncSearchUi();
    renderPlaylist();
  }

  /** 从当前选中项出发跳到下一个/上一个命中（循环），发送原始索引让主窗选中 */
  function jumpSearchHit(dir) {
    searchHits = computeSearchHits();
    if (!searchHits.length) return;
    const curPos = searchHits.indexOf(st.selected);
    const pos = curPos >= 0 ? (curPos + dir + searchHits.length) % searchHits.length : (dir < 0 ? searchHits.length - 1 : 0);
    const idx = searchHits[pos];
    searchScrollTo = idx;
    send({ type: 'select', i: idx });
    // 状态回传会重绘列表；先滚一次让即时反馈不卡顿，重绘后按 searchScrollTo 再定位
    const el = hostList() && hostList().querySelector(`.pl-item[data-i="${idx}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }

  let plSig = '';
  let treeSig = '';
  let listBarSig = '';

  /** 经典皮肤左侧列表树：收藏 / 默认 / 用户列表 + 新建按钮 */
  function renderTree() {
    if (ROLE !== 'playlist' || skinOn) return;
    const tree = $('pl-tree');
    if (!tree) return;
    const lists = st.lists || [];
    const sig = JSON.stringify([lists, st.activeList]);
    if (sig === treeSig) return;
    treeSig = sig;
    const rows = lists.map((l) => {
      const ico = l.kind === 'nas' ? '◉' : (l.builtin === 'fav' ? '♥' : (l.builtin === 'default' ? '♪' : '≡'));
      const cls = [l.id === st.activeList ? 'active' : '', l.builtin === 'fav' ? 'fav' : '', l.kind === 'nas' ? 'nas' : '', l.offline ? 'offline' : ''].filter(Boolean).join(' ');
      const tip = l.offline ? '&#10;NAS 未连接，点「同步」重连后自动刷新曲目' : '';
      const tail = l.offline
        ? `<button class="pl-tree-sync" data-sync="${esc(l.id)}" title="重连 NAS 并刷新曲目">同步</button>`
        : `<span class="pl-tree-cnt">${l.count}</span>`;
      return `<div class="pl-tree-item ${cls}" data-list="${esc(l.id)}" title="${esc(l.name)}（${l.count} 首）${tip}&#10;单击切换 · 双击重命名 · 右键更多">
        <span class="pl-tree-ico">${ico}</span><span class="pl-tree-name">${esc(l.name)}</span>${tail}
      </div>`;
    }).join('');
    tree.innerHTML = rows + '<div class="pl-tree-add" title="新建列表">＋ 新建列表</div>';
  }

  /** 皮肤模式列表槽顶部的列表条：显示当前列表名与首数，点一下打开列表管理菜单 */
  function syncListBar() {
    if (ROLE !== 'playlist' || !skinOn) return;
    const lb = $('skn-listbar');
    if (!lb) return;
    const cur = activeListInfo();
    const sig = `${cur.id}|${cur.name}|${cur.count}|${cur.builtin || ''}|${cur.kind || ''}`;
    if (sig === listBarSig) return;
    listBarSig = sig;
    const ico = cur.kind === 'nas' ? '◉' : (cur.builtin === 'fav' ? '♥' : '≡');
    lb.innerHTML = `<span class="slb-ico">${ico}</span><span class="slb-name">${esc(cur.name)}</span><span class="slb-cnt">${cur.count} 首</span><span class="slb-arrow">▾</span>`;
    lb.title = `当前列表：${cur.name}（${cur.count} 首）· 点击切换 / 管理列表`;
  }

  function renderPlaylist() {
    renderTree();
    syncListBar();
    const listEl = hostList();
    if (!listEl) return;
    const terms = searchTerms();
    const filtering = terms.length > 0;
    const hits = filtering ? computeSearchHits() : [];
    searchHits = hits;
    const cur = activeListInfo();
    // 只有列表/进度/搜索/当前列表变化才重绘，避免 timeupdate 每秒多次重建 DOM
    const sig = JSON.stringify([st.playlist, st.current, st.selected, st.mode, skinOn, st.activeList, filtering ? searchQuery.trim().toLowerCase() : '']);
    if (sig === plSig) return;
    plSig = sig;
    const keepScroll = listEl.scrollTop;
    if (!st.playlist.length) {
      const msg = cur.builtin === 'fav'
        ? '收藏列表为空<br><small>在任意歌曲上右键，选择「添加到收藏」</small>'
        : cur.builtin === 'default'
          ? '播放列表为空<br><small>点击「添加」或把音频拖到主控制条</small>'
          : `「${esc(cur.name)}」还是空的<br><small>点「添加」加入文件，或用歌曲右键「添加到列表」</small>`;
      listEl.innerHTML = `<div class="lyric-empty" style="margin-top:24px">${msg}</div>`;
    } else if (filtering && !hits.length) {
      listEl.innerHTML = `<div class="lyric-empty pl-nohit">没有找到匹配「${esc(searchQuery.trim())}」的歌曲<br><small>换个关键词试试，或按 Esc 清除搜索</small></div>`;
    } else {
      const rows = filtering ? hits : st.playlist.map((_, i) => i);
      listEl.innerHTML = rows.map((i) => {
        const it = st.playlist[i];
        const name = it.artist ? `${it.title} - ${it.artist}` : it.title;
        return `
        <div class="pl-item ${i === st.current ? 'active' : ''} ${i === st.selected ? 'selected' : ''} ${it.missing ? 'missing' : ''}" data-i="${i}">
          <span class="pl-idx">${i + 1}</span>
          <span class="pl-name"${it.missing ? ' title="文件已不存在，可能被移动或删除"' : ''}>${markName(name, filtering ? terms : null)}${it.missing ? '<em class="pl-gone">失效</em>' : ''}</span>
          ${it.fav ? '<span class="pl-fav" title="已收藏">♥</span>' : ''}
          <span class="pl-dur">${esc(it.duration || '')}</span>
        </div>`;
      }).join('');
    }
    listEl.scrollTop = keepScroll;
    if (searchScrollTo >= 0) {
      const el = listEl.querySelector(`.pl-item[data-i="${searchScrollTo}"]`);
      if (el) el.scrollIntoView({ block: 'nearest' });
      searchScrollTo = -1;
    }
    const status = $('pl-status');
    if (status && !skinOn) {
      if (filtering) status.textContent = `${cur.name} · 搜索「${searchQuery.trim()}」：匹配 ${hits.length} 首 / 共 ${st.playlist.length} 首`;
      else status.textContent = `${cur.name} · 共 ${st.playlist.length} 首${st.current >= 0 ? ` · ${st.playing ? '正在播放' : '当前曲目'} ${st.current + 1}` : ''} · ${MODE_NAMES[st.mode] || ''}`;
    }
  }
  function bindListEvents(el) {
    if (!el || el.dataset.bound) return;
    el.dataset.bound = '1';
    el.addEventListener('click', (e) => {
      const item = e.target.closest('.pl-item');
      if (item) send({ type: 'select', i: +item.dataset.i });
    });
    el.addEventListener('dblclick', (e) => {
      const item = e.target.closest('.pl-item');
      if (item) send({ type: 'playAt', i: +item.dataset.i });
    });
    // 歌曲右键：播放 / 收藏 / 复制到其它列表 / 删除
    el.addEventListener('contextmenu', (e) => {
      const item = e.target.closest('.pl-item');
      if (!item) return;
      e.preventDefault(); e.stopPropagation();
      const i = +item.dataset.i;
      const it = st.playlist && st.playlist[i];
      if (!it) return;
      const inFav = !!it.fav;
      const rows = [
        { head: true, label: it.artist ? `${it.title} - ${it.artist}` : it.title },
        { label: '播放', act: () => send({ type: 'playAt', i }) },
        { sep: true },
        {
          label: inFav ? '从收藏中移除' : '添加到收藏', key: inFav ? '' : '♥',
          act: () => { send({ type: 'favToggle', i }); toast(inFav ? '已从收藏中移除' : '已添加到收藏 ♥'); },
        },
      ];
      const others = (st.lists || []).filter((l) => l.builtin !== 'fav' && l.id !== st.activeList);
      if (others.length) {
        rows.push({ sep: true }, { head: true, label: '添加到列表' });
        others.slice(0, 6).forEach((l) => rows.push({
          label: l.name, act: () => { send({ type: 'addToList', i, listId: l.id }); toast(`已添加到「${l.name}」`); },
        }));
      }
      rows.push({ sep: true }, { label: '从当前列表删除', key: 'Del', act: () => send({ type: 'delete', i }) });
      showMenu(rows, e.clientX, e.clientY);
    });
  }
  function bindTree() {
    const tree = $('pl-tree');
    if (!tree || tree.dataset.bound) return;
    tree.dataset.bound = '1';
    tree.addEventListener('click', (e) => {
      if (e.target.closest('.pl-tree-add')) { newListFlow(); return; }
      const syncBtn = e.target.closest('.pl-tree-sync');
      if (syncBtn) { e.stopPropagation(); send({ type: 'nasSync', id: syncBtn.dataset.sync }); return; }
      const it = e.target.closest('.pl-tree-item');
      if (it) send({ type: 'listSwitch', id: it.dataset.list });
    });
    tree.addEventListener('dblclick', (e) => {
      const it = e.target.closest('.pl-tree-item');
      if (!it) return;
      const l = (st.lists || []).find((x) => x.id === it.dataset.list);
      if (l && l.builtin !== 'fav') { e.stopPropagation(); renameListFlow(l); }
      else if (l && l.builtin === 'fav') toast('内置「收藏」列表不能改名');
    });
    tree.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const it = e.target.closest('.pl-tree-item');
      if (!it) { showMenu([{ label: '新建列表…', act: newListFlow }], e.clientX, e.clientY); return; }
      const l = (st.lists || []).find((x) => x.id === it.dataset.list);
      if (!l) return;
      const rows = [
        { head: true, label: `${l.name} · ${l.count} 首` },
        { label: l.id === st.activeList ? '当前列表' : '切换到此列表', checked: l.id === st.activeList, act: () => send({ type: 'listSwitch', id: l.id }) },
      ];
      if (l.offline) rows.push({ label: '↻ 重连 NAS 并同步曲目', act: () => send({ type: 'nasSync', id: l.id }) });
      rows.push({ label: '保存列表…', key: 'M3U', act: () => send({ type: 'listExport', id: l.id }) });
      if (l.builtin !== 'fav') rows.push({ label: '重命名…', act: () => renameListFlow(l) });
      if (l.count) rows.push({ label: '清空列表', act: () => send({ type: 'listClear', id: l.id }) });
      if (!l.builtin) rows.push({ sep: true }, { label: '删除列表', act: () => deleteListFlow(l) });
      showMenu(rows, e.clientX, e.clientY);
    });
  }
  function bindPlaylist() {
    bindListEvents($('playlist'));
    if (skinOn) bindListEvents($('skn-list'));
    bindTree();
    ensureSearchBuilt();
    const lb = $('skn-listbar');
    if (lb) {
      lb.addEventListener('pointerdown', (e) => e.stopPropagation());
      lb.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = lb.getBoundingClientRect();
        openListMenu(Math.round(r.left), Math.round(r.bottom));
      });
    }
    document.querySelectorAll('.pl-toolbar button').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = b.getBoundingClientRect();
        const a = b.dataset.pl;
        if (a === 'add') showMenu([
          { label: '添加文件…', act: () => send({ type: 'open' }) },
          { label: '添加文件夹…', act: () => send({ type: 'openFolder' }) },
          { label: '从 NAS 添加（只读）…', act: () => send({ type: 'openNas' }) },
        ], r.left, r.bottom);
        else if (a === 'del') send({ type: 'delete', i: st.selected });
        else if (a === 'sort') showMenu([
          { label: '按文件名', act: () => send({ type: 'sort', key: 'title' }) },
          { label: '按歌手', act: () => send({ type: 'sort', key: 'artist' }) },
          { label: '按播放长度', act: () => send({ type: 'sort', key: 'duration' }) },
          { sep: true },
          { label: '随机乱序', act: () => send({ type: 'shuffle' }) },
        ], r.left, r.bottom);
        else if (a === 'mode') showMenu(MODE_NAMES.map((n, i) => ({
          label: n, checked: st.mode === i, act: () => send({ type: 'mode', m: i }),
        })), r.left, r.bottom);
        else if (a === 'edit') showMenu([
          { label: '删除选中文件', key: 'Del', act: () => send({ type: 'delete', i: st.selected }) },
          { label: '清空当前列表', act: () => send({ type: 'clear' }) },
        ], r.left, r.bottom);
        else if (a === 'list') openListMenu(Math.round(r.left), Math.round(r.bottom));
        else if (a === 'find') openSearch();
      });
    });
  }

  /* ==================== 均衡器 ==================== */
  const EQ_LABELS = ['60', '170', '310', '600', '1K', '3K', '6K', '12K', '14K', '16K'];
  const EQ_PRESETS = [
    ['flat', '平坦'], ['rock', '摇滚'], ['pop', '流行'],
    ['jazz', '爵士'], ['classical', '古典'], ['bass', '重低音'],
  ];
  let eqBuiltHost = null;
  function buildEq() {
    const box = hostEq();
    if (!box || eqBuiltHost === box) return;
    eqBuiltHost = box;
    // 皮肤模式：每段滑块按 eqfactor 的位置 + eq_interval 间距排布
    // 千千静听里 eq_interval 是"相邻两段之间的空隙"，不是段宽：
    // 每段的步进 = 段宽 + eq_interval。之前用 max(段宽, interval) 会让
    // 10 段整体压向左侧（F1 皮肤 4+2 被算成 4，Half-Life 11+6 被算成 11）。
    const lay = skinOn && skinCfg && skinCfg.win.controls.eqfactor ? skinCfg.win.controls.eqfactor.rect : null;
    const gap = skinOn && skinCfg ? (Number(skinCfg.win.eqInterval) || 0) : 0;
    const step = lay ? Math.max(1, lay.w + gap) : 0;
    box.innerHTML = EQ_LABELS.map((f, i) => {
      const style = lay ? ` style="left:${i * step}px;top:0;width:${lay.w}px;height:${lay.h}px"` : '';
      return `<div class="eq-bar-col"${style}><input type="range" min="-12" max="12" value="0" data-eq="${i}" orient="vertical"><label>${f}</label></div>`;
    }).join('');
    box.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', () => send({ type: 'eqGain', i: +inp.dataset.eq, v: +inp.value }));
      // 拖动时不让滑块把窗口一起拖走
      inp.addEventListener('mousedown', (e) => e.stopPropagation());
      inp.addEventListener('pointerdown', (e) => e.stopPropagation());
    });
  }
  function bindEq() {
    buildEq();
    const toggle = $('eq-toggle');
    if (toggle) toggle.addEventListener('click', (e) => { e.stopPropagation(); send({ type: 'eqToggle', on: !st.eqEnabled }); });
    const reset = $('eq-reset');
    if (reset) reset.addEventListener('click', (e) => { e.stopPropagation(); send({ type: 'eqPreset', name: 'flat' }); });
    const prof = $('eq-profile');
    if (prof) prof.addEventListener('change', (e) => { e.stopPropagation(); send({ type: 'eqPreset', name: e.target.value }); });
    const pre = $('eq-preamp-range');
    if (pre) pre.addEventListener('input', (e) => { send({ type: 'eqPreamp', v: +e.target.value }); });
  }
  function renderEq() {
    const box = hostEq();
    if (!box) return;
    const toggle = $('eq-toggle');
    if (toggle && !skinOn) toggle.classList.toggle('on', !!st.eqEnabled);
    box.querySelectorAll('input').forEach((inp, i) => {
      const v = (st.eqGains && st.eqGains[i]) || 0;
      if (+inp.value !== v && document.activeElement !== inp) inp.value = v;
    });
    const pre = skinOn ? $('skn-preamp')?.querySelector('input') : $('eq-preamp-range');
    if (pre && document.activeElement !== pre && typeof st.eqPreamp === 'number') pre.value = st.eqPreamp;
  }

  /* ==================== 歌词秀 ==================== */
  let lySig = '';
  let lyAct = null;          // 当前高亮的那个 .lyric-line 节点（换行只切 class，不重建 DOM）
  function fmtSec(t) {
    const m = Math.floor(t / 60), s = t - m * 60;
    return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
  }
  /** 打轴条：只在默认皮肤 + 主窗处于打轴模式时出现 */
  function renderTapBar() {
    const bar = $('lrc-tap-bar');
    if (!bar) return;
    const on = !!st.tap && !skinOn;
    const hint = !on && st.lrcEstimated && !skinOn && (st.lrcLines || []).length > 0;
    bar.classList.toggle('hidden', !on && !hint);
    bar.classList.toggle('hint', !on && hint);
    const el = $('lrc-tap-txt');
    if (on) {
      const done = (st.tap.mine || []).filter(Boolean).length;
      if (el) el.textContent = `打轴：播到哪行点哪行（已锁 ${done}/${(st.lrcLines || []).length} 行）`;
    } else if (hint && el) {
      el.textContent = '时间轴为估算 · 右键 → 歌词 → 手动对齐时间轴';
    }
  }
  function renderLyric() {
    const view = hostLyric();
    if (!view) return;
    renderTapBar();
    observeLyricHost();
    syncLyricPad(view);
    // 唱片节点要在重建 DOM 时保住：先摘下来，画完再塞回最前面（动画不重来）
    const keepDisc = view.querySelector('.lrc-stage');
    const paint = (html) => {
      view.innerHTML = html;
      if (keepDisc) view.insertBefore(keepDisc, view.firstChild);
    };
    const lines = st.lrcLines || [];
    const tapSig = st.tap ? st.tap.times.map((t, i) => (st.tap.mine && st.tap.mine[i] ? 'M' : '') + (typeof t === 'number' ? t : '-')).join(',') : '';
    // 签名里刻意不含 lrcIdx：换行只切两个 class，绝不重建 DOM。
    // 原来把 idx 也放进来，于是每换一行 innerHTML 全部重写一次，
    // 浏览器滚动锚定会把这刚滚好的位置又拽回去 —— 播放时歌词窗就在那儿一顿一顿地跳。
    const sig = `${lines.length}|${st.song ? st.song.title : ''}|${skinOn}|${st.lrcStatic ? 1 : 0}`
      + `|${st.lrcName || ''}|${st.lrcEstimated ? 1 : 0}|${st.lrcLoading ? 1 : 0}|${tapSig}`
      + `|${lines.length ? lines[0].text : ''}|${lines.length ? lines[lines.length - 1].text : ''}`;
    if (sig !== lySig) {
      lySig = sig;
      lyAct = null;
      // has-lines：有词时才给上下留白（首行/末行也能滚到盘心），空状态不要留。
      // 经典歌词窗和皮肤歌词槽走同一套，不再按 skinOn 分叉 —— 分叉那会儿皮肤槽里
      // 既没留白也没渐隐，首尾几行滚不到正中，看着就是"别的皮肤高亮居中不正常"。
      view.classList.toggle('has-lines', lines.length > 0);
      if (!lines.length) {
        if (st.lrcLoading) {
          paint('<div class="lyric-empty">正在联网匹配歌词…<br><small>网易云音乐 / 酷我音乐 / lrclib</small></div>');
          return;
        }
        const sub = st.song ? (st.lrcName === '' ? '<br><small>未找到同名 .lrc</small>' : '') : '';
        paint(`<div class="lyric-empty">${st.song ? '暂无歌词' : '千千静听<br><small>双击列表中的歌曲开始播放</small>'}${sub}</div>`);
        return;
      }
      paint(lines.map((l, i) => {
        const t = st.tap && st.tap.times ? st.tap.times[i] : null;
        const cls = ['lyric-line'];
        if (typeof t === 'number') cls.push('tapped');
        if (st.tap && st.tap.mine && st.tap.mine[i]) cls.push('pinned');
        const badge = st.tap && typeof t === 'number' ? `<span class="ly-tap">${fmtSec(t)}</span>` : '';
        return `<div class="${cls.join(' ')}" data-i="${i}">${esc(l.text)}${badge}</div>`;
      }).join(''));
      syncActiveLine(view, true);        // 刚重建：直接定位，不做动画（换歌时不要从上一首的位置滑过来）
      return;
    }
    syncActiveLine(view, false);
  }

  /* 上下留白 = 半个视口高 - 半行高：有它，第一行也能停在盘心，
     以前首行贴着顶、末行贴着底，高亮永远到不了唱盘正中。
     视口高度随窗口拉伸变，所以尺寸一变就重算。
     宿主一律用 hostLyric()：经典是 #lyric-view，皮肤是 #skn-list.skn-lyric。 */
  function syncLyricPad(view) {
    view = view || hostLyric();
    if (!view) return;
    const h = view.clientHeight;
    if (!h) return;
    const pad = Math.max(18, Math.round(h / 2 - 16));
    if (view.dataset.pad !== String(pad)) { view.dataset.pad = pad; view.style.setProperty('--lrc-pad', pad + 'px'); }
  }
  /* 视口变高变矮 / 换皮肤换槽位后：重算留白、把高亮行拉回正中、刷新渐隐。
     经典窗和皮肤槽共用这一个入口，判断逻辑只有一份。 */
  function recenterLyric(view) {
    view = view || hostLyric();
    if (!view) return;
    syncLyricPad(view);
    const act = view.querySelector('.lyric-line.active');
    if (act) centerLine(view, act, true);
    paintFade(view);
  }
  let lyRO = null, lyObs = null;
  function observeLyricHost() {
    if (typeof ResizeObserver === 'undefined') return;
    const host = hostLyric();
    if (!host || host === lyObs) return;
    if (lyRO) lyRO.disconnect();
    lyObs = host;
    lyRO = new ResizeObserver(() => {
      renderDisc();
      // 视口变高变矮后，原来滚好的居中位置会偏掉（实测拉大后偏 16px）——
      // 等这一帧布局落定再拉回盘心，并且下一帧再校一次（窗口拖动是一串连续 resize）
      recenterLyric(host);
      requestAnimationFrame(() => recenterLyric(host));
    });
    lyRO.observe(host);
    recenterLyric(host);
  }

  /* 上下歌词渐变隐藏：按"行中心到盘心的距离"逐行算透明度，越远越淡，到盘沿上下就归零。
     顶部还要给曲目信息条让位（顶 48px 内直接压到 0），所以边缘是"淡出"而不是硬裁。
     滚动插值每一帧都调一次 —— 行在动，透明度和位置得一起变，看着才是渐隐不是跳变。 */
  const FADE_MAX = 0.74;     // 非当前行的最高不透明度（比高亮行低一档）
  function paintFade(view) {
    const act = view.querySelector('.lyric-line.active');
    if (!view.classList.contains('has-lines')) return;
    const vr = view.getBoundingClientRect();
    if (!vr.height) return;
    const cy = vr.height / 2;
    // 渐隐范围跟着视口高度走（不再写死像素）：经典歌词窗 h≈330 → zone 34 / span 92，
    // 皮肤歌词槽只有 40~150 高，等比缩到 12~15 / 28~42，不然一句话都露不出来。
    const zone = Math.max(12, Math.min(40, Math.round(vr.height * 0.103)));
    const span = Math.max(28, Math.min(110, Math.round(vr.height * 0.279)));
    // 盘顶信息条真有占位才给它留净空；皮肤歌词槽里 .lrc-head 是 display:none（offsetHeight=0）
    const head = view.querySelector('.lrc-head');
    const headH = head ? head.offsetHeight : 0;
    const topClear = headH ? headH + 6 : 4;
    const topSpan = Math.max(14, Math.min(34, Math.round(vr.height * 0.103)));
    const botSpan = Math.max(14, Math.min(26, Math.round(vr.height * 0.079)));
    const lines = view.querySelectorAll('.lyric-line');
    for (const el of lines) {
      if (el === act) { el.style.opacity = '1'; continue; }
      const r = el.getBoundingClientRect();
      if (r.bottom < vr.top - 40 || r.top > vr.bottom + 40) continue;   // 视口外的不用算
      const mid = r.top + r.height / 2 - vr.top;
      const d = Math.abs(mid - cy);
      let o = Math.max(0, Math.min(1, 1 - (d - zone) / span)) * FADE_MAX;
      const edgeTop = Math.max(0, Math.min(1, (r.top - vr.top - topClear) / topSpan));
      const edgeBot = Math.max(0, Math.min(1, (vr.bottom - r.bottom - 2) / botSpan));
      o *= edgeTop * edgeBot;
      el.style.opacity = o.toFixed(3);
    }
  }

  /* 只切高亮 + 居中，不碰其余行 */
  function syncActiveLine(view, jump) {
    const idx = st.lrcIdx;
    if (lyAct && lyAct.isConnected && lyAct.classList.contains('active')
        && Number(lyAct.dataset.i) === idx) return;
    const prev = view.querySelector('.lyric-line.active');
    if (prev) prev.classList.remove('active');
    if (idx < 0) { lyAct = null; paintFade(view); if (jump) view.scrollTop = 0; return; }
    const next = view.querySelector(`.lyric-line[data-i="${idx}"]`);
    if (!next) { lyAct = null; return; }
    next.classList.add('active');
    lyAct = next;
    centerLine(view, next, jump);
    paintFade(view);
  }

  /* 让某一行滚到容器正中。
     不用 scrollIntoView：它会把**所有**可滚动祖先一起带动（包括文档），
     而且新的一行到来时会打断上一次平滑滚动，播放时看着就是抖；
     这里自己插值，随时可以被打断重定向，且只动这一个容器。 */
  function centerLine(view, el, jump) {
    const vr = view.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const max = Math.max(0, view.scrollHeight - view.clientHeight);
    const target = Math.max(0, Math.min(max,
      view.scrollTop + (er.top - vr.top) - (view.clientHeight - er.height) / 2));
    if (view._lrcRaf) { cancelAnimationFrame(view._lrcRaf); view._lrcRaf = 0; }
    const from = view.scrollTop;
    const dist = target - from;
    if (jump || Math.abs(dist) < 1) { view.scrollTop = target; paintFade(view); return; }
    const dur = Math.min(420, 180 + Math.abs(dist) * 1.6);   // 走得越远给的时间越多，但不拖沓
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2;   // easeInOutQuad
      view.scrollTop = from + dist * e;
      paintFade(view);
      view._lrcRaf = k < 1 ? requestAnimationFrame(step) : 0;
    };
    view._lrcRaf = requestAnimationFrame(step);
  }
  function bindLyricEvents(el) {
    if (!el || el.dataset.lyBound) return;
    el.dataset.lyBound = '1';
    el.addEventListener('click', (e) => {
      const line = e.target.closest('.lyric-line');
      if (line) send({ type: 'lrcSeek', i: +line.dataset.i });
    });
  }

  /* ==================== 封面老唱片（歌词秀背景） ====================
     画的是「转盘 + 唱片 + 唱臂」三件套：
       · 黑胶盘面是底，静止 —— 真唱片上你看到的是纹路在走，而这里纹路是一圈圈
         各向同性的东西，转了也看不出来，反而每帧重绘整盘（还带滤镜）很贵；
       · 转动改由「金色五线谱」承担：5 条同心谱线绕盘一圈分成三段，
         配几个音符一起顺时针走，走到哪段哪段亮 —— 就是 Win10 开机那个转圈的观感；
       · 中心封面是唱片标签，按真唱片不转，比例从 46% 提到 62%。
     唱臂（磁针）画在外侧右上：底座压在盘沿外 12%，臂杆斜插到封面外侧的纹路上，
     静态不动（真唱机工作时臂也是不动的），只有 a11y 上标 aria-hidden。
     全部 CSS 动画，不占主线程；暂停只切 animation-play-state，不销毁节点，
     所以不会因为"重新挂载"把角度重置回 0（那看着像卡一下）。 */
  const DISC_VER = '15';
  const DEFAULT_COVER = 'assets/default-cover.jpg';   // 匹配不到封面时的两行烫金占位图
  function discHost() { return ROLE === 'lyric' ? hostLyric() : null; }

  /* 谱线半径 / 每段弧长：五条同心环，半径 70→88（封面临界半径 62，
     内圈留 8 的间隙；外圈维持 88 不动，只把内侧收起来 —— 既收窄了带宽（18），
     又不往盘沿挤，外边仍留 12 的黑边）。
     每圈按周长算 dasharray：三段各占 68.4°（和原来一样长，收窄只动径向厚度），
     剩下 108° 是空档。
     空档是必要的：弧段连成一整圈就看不出在转，断成三节才有 Win10 那个"一圈在走"的读感。
     dashoffset 把图案起点推到 8°：和音符的起始角对齐，五条线的三段弧才会真正同角度。 */
  const STAFF_R = [70, 74.5, 79, 83.5, 88];
  const ARC_DEG = 360 / 3, SEG_DEG = ARC_DEG * 0.57, PAD_DEG = 8;
  const STAFF_BARS = STAFF_R.map((r) => {
    const c = 2 * Math.PI * r;
    const dash = c * (SEG_DEG / 360);
    return {
      r,
      dash: `${dash.toFixed(2)} ${(c / 3 - dash).toFixed(2)}`,
      off: (-c * (PAD_DEG / 360)).toFixed(2),
    };
  });

  /* 圆谱上的"音高坐标"：最外那条线当第一线，一个音级 = 半个线距（2.75），
     级数 0 落在最低线、8 落在最高线 —— 五条线刚好收一个八度。
     符干**一律朝圆心**：圆谱没有"上下"，朝外那一侧符干会顶出盘沿
     （r=90 + 符干 9.5 就出去了），朝里还能被封面挡住，边界永远是干净的。 */
  const NOTE_BASE_R = 88, NOTE_STEP_R = 2.25;

  /* 圆谱填的是国歌《义勇军进行曲》开头（1=G 2/4）—— 一条金弧放一段：
       ① 前奏号角动机「1. 3 5 5 | 6 5」
       ② 「起来！不愿做奴隶的人们」的「5 | 1. 1 | 1. 1 5 6 7」
       ③ 「把我们的血肉」的「3 1 2 3 | 5 5」
     简谱级数转谱面级数：1→0 2→1 3→2 4→3 5→4 6→5 7→6。
     'q' 四分音符 / 'e' 八分音符（简谱里底下带一条横线的那种）。 */
  const ANTHEM = [
    [[0, 'q'], [2, 'e'], [4, 'q'], [4, 'e'], [5, 'e'], [4, 'q']],
    [[4, 'e'], [7, 'q'], [7, 'e'], [7, 'e'], [4, 'e'], [5, 'q'], [6, 'e']],
    [[2, 'q'], [0, 'e'], [1, 'e'], [2, 'q'], [4, 'e'], [4, 'q']],
  ];

  /* 音符用矢量画，不用 ♪♫ 字符：字符要靠字体兜底，系统缺字形时会变成小方块或糊成一点。
     局部坐标里 -y 是"朝盘外"，所以整组 scale(1,-1) 翻过来，符干/符尾才朝圆心。
     符干 7.5：低音（级数 7）符头落在 r≈72，符干朝内 7.5 止于 65 附近，
     正好停在封面外圈投影之外，不会被封面压掉。 */
  function noteShape(kind) {
    const head = '<ellipse cx="0" cy="0" rx="3.4" ry="2.5" transform="rotate(-22)"/>';
    const stem = '<rect x="2.6" y="-7.5" width="1.5" height="7.5"/>';
    const flag = '<path d="M4.1 -7.5 q3.7 2.3 2.5 6.4 q1.2 -3.7 -2.5 -4.8 z"/>';
    const body = head + stem + (kind === 'e' ? flag : '');
    return `<g transform="scale(1 -1)">${body}</g>`;
  }

  /* 唱臂（磁针）按实物照片重画：机座压在盘沿右侧、配重从转轴背后伸到盘外、
     一条钢管顺着盘沿绕到右下、末端是唱头 + 金色针尖，旁边一根抬臂杆。
     走"贴着封面外侧"这条线是有意的：封面占 62%，臂杆再往里就要压住封面了。
     静态不动，所以全部是死坐标，不用每帧算。 */
  function armMarkup() {
    /* 唱臂直接用参考照片抠出来的位图（assets/arm.png，Vision 前景分割 + 去底）。
       试过手画 SVG：法兰的层次、配重的黑亮、钢管的反射，画到死也不像实物，
       而照片抠图一贴就是"真唱机"。代价是只能在盘面上做等比缩放 + 旋转。
       坐标系仍是 0..100 的盘面框（盘心 50,50、盘沿 r=50）：
         · 法兰中心 A 放在 (91.7,8.3)，离盘心 59 —— 法兰半径 9，内缘落在 r=50 上，
           整块机座坐在盘沿外侧，一个像素都不压盘面；
         · 整组绕 A 转 -25°，让臂管顺着盘沿垂下来、唱头落在 4 点半的外圈（r≈39），
           既压不到封面，也顺着金环的走向。
       图片里法兰中心的位置是固定的比例（0.7158, 0.3317），改图要一起改。 */
    const A = { x: 99.4, y: 14.2, rot: -13 };
    const IMG = { w: 35.1, h: 65.6, fx: 0.7158, fy: 0.3317 };
    return `
      <svg class="lrc-arm" viewBox="0 0 100 100" aria-hidden="true">
        <g transform="rotate(${A.rot} ${A.x} ${A.y})">
          <image href="assets/arm.png" x="${(A.x - IMG.fx * IMG.w).toFixed(2)}"
                 y="${(A.y - IMG.fy * IMG.h).toFixed(2)}"
                 width="${IMG.w}" height="${IMG.h}" preserveAspectRatio="none"/>
        </g>
      </svg>`;
  }

  function discMarkup() {
    const rail = STAFF_BARS.map(({ r }) => `<circle cx="100" cy="100" r="${r}"/>`).join('');
    const glow = STAFF_BARS.map(({ r, dash, off }) =>
      `<circle class="lrc-bar-glow" cx="100" cy="100" r="${r}" stroke-dasharray="${dash}" stroke-dashoffset="${off}"/>`).join('');
    const bars = STAFF_BARS.map(({ r, dash, off }) =>
      `<circle class="lrc-bar" cx="100" cy="100" r="${r}" stroke-dasharray="${dash}" stroke-dashoffset="${off}"/>`).join('');
    /* 音符按角度铺进各自那条金弧，起始角与 dashoffset 同源（90° + 8°），
       所以音符一定落在金弧那一段里，不会跑到空档上 */
    const ARC = ARC_DEG, ARC_SPAN = SEG_DEG, PAD = PAD_DEG;
    const notes = ANTHEM.map((phrase, k) => {
      const a0 = 90 + k * ARC + PAD;
      const gap = (ARC_SPAN - PAD * 2) / Math.max(1, phrase.length - 1);
      return phrase.map(([lv, kind], i) => {
        const r = Math.min(NOTE_BASE_R, NOTE_BASE_R - lv * NOTE_STEP_R);
        return `<g transform="translate(100 100) rotate(${(a0 + i * gap).toFixed(2)})`
          + ` translate(0 ${(-r).toFixed(2)})">${noteShape(kind)}</g>`;
      }).join('');
    }).join('');
    return `
      <div class="lrc-disc-plate"></div>
      <svg class="lrc-staff" viewBox="0 0 200 200" aria-hidden="true">
        <g class="lrc-staff-rail">${rail}</g>
        <g class="lrc-sweep">${glow}${bars}<g class="lrc-notes">${notes}</g></g>
      </svg>
      <div class="lrc-disc-cover"></div>
      <span class="lrc-disc-hole"></span>
      <div class="lrc-disc-scrim"></div>
      ${armMarkup()}`;
  }

  function renderDisc() {
    const host = discHost();
    if (!host) return;
    syncMeta();
    /* 只要开关打开就要有唱片：抓不到封面时用盘面本身的暗底当占位。
       以前这里要求 !!coverUrl，于是"封面匹配失败"= 整张唱片消失（连金环都没了）。 */
    const want = !!st.showCover;
    let stage = host.querySelector('.lrc-stage');
    if (!stage || stage.dataset.ver !== DISC_VER) {
      if (stage) stage.remove();
      stage = document.createElement('div');
      stage.className = 'lrc-stage';
      stage.dataset.ver = DISC_VER;
      stage.innerHTML = `<div class="lrc-disc">${discMarkup()}</div>`
        + '<div class="lrc-head"><div class="lrc-head-title"></div><div class="lrc-head-sub"></div></div>';
      host.insertBefore(stage, host.firstChild);
    }
    syncMeta(stage);
    // 关掉封面唱片：只摘掉盘，曲目信息条留在盘顶原位（唱盘位置本身不动）
    if (!want) { const old = stage.querySelector('.lrc-disc'); if (old) old.remove(); return; }
    let disc = stage.querySelector('.lrc-disc');
    if (!disc) {
      stage.insertAdjacentHTML('afterbegin', `<div class="lrc-disc">${discMarkup()}</div>`);
      disc = stage.firstElementChild;
    }
    disc.classList.toggle('paused', !st.playing);
    // 默认封面是亮底纸标，盘心那层压暗 scrim 对它收一点（.82），否则纸标会被压成暗褐一片
    disc.classList.toggle('dflt', !coverUrl);
    const cover = disc.querySelector('.lrc-disc-cover');
    if (cover && cover.dataset.src !== coverUrl) {
      cover.dataset.src = coverUrl;
      // 匹配不到封面时贴内置默认封面（assets/default-cover.jpg，「怀旧精典 / 致敬千千静听」两行烫金），
      // 不再是空占位；dataset.src 仍保留真实封面地址（空 = 用的是默认图），探针据此判断命中与否。
      cover.style.backgroundImage = `url("${coverUrl || DEFAULT_COVER}")`;
    }
    // 直径取内容区短边的 82%，跟随窗口尺寸；太小（皮肤槽很窄）就退回一个可辨认的下限。
    // 尺寸没变就不写 style：每次状态广播都写一次会白白让浏览器重排
    const w = host.clientWidth || 320, h = host.clientHeight || 230;
    const d = Math.max(40, Math.round(Math.min(w, h) * 0.82));
    if (disc.dataset.d !== String(d)) {
      disc.dataset.d = d;
      disc.style.width = d + 'px';
      disc.style.height = d + 'px';
      // stage 是高度 0 的 sticky，百分比 top 无从解析 —— 竖直居中得自己算，
      // 顺便给唱臂在盘沿外留出那一点空间（钉在 top:0 时底座会被歌词区裁掉）
      disc.style.top = Math.max(0, Math.round((h - d) / 2)) + 'px';
    }
  }
  /* 歌词窗顶部的曲目信息：歌名一行，下面「歌手 · 专辑 …」一行（和酷我歌词页一样先报家门）。
     它挂在标题栏与歌词区之间，是独立的布局块 —— 歌词在下面滚、从它下面过，不会和它叠字。
     用 textContent / esc 填，避免歌名里带 < > 把结构冲坏。 */
  function syncMeta(stage) {
    const box = stage && stage.querySelector('.lrc-head');
    if (!box) return;
    const title = st.song ? (st.song.title || '') : '';
    const artist = st.song ? (st.song.artist || '') : '';
    const album = coverAlbum || '';
    const key = `${title}\u0000${artist}\u0000${album}`;
    if (box.dataset.k === key) return;
    box.dataset.k = key;
    const tEl = box.querySelector('.lrc-head-title');
    const sEl = box.querySelector('.lrc-head-sub');
    if (tEl) tEl.textContent = title || '千千静听';
    if (sEl) {
      const parts = [];
      if (artist) parts.push(`<span class="lrc-head-artist">${esc(artist)}</span>`);
      if (album) parts.push(`<span class="lrc-head-album"><i>专辑</i>${esc(album)}</span>`);
      sEl.innerHTML = parts.join('<span class="dot">·</span>');
      sEl.classList.toggle('off', !parts.length);
    }
  }

  function bindLyric() {
    bindLyricEvents($('lyric-view'));
    const tapDone = $('lrc-tap-done'), tapCancel = $('lrc-tap-cancel');
    if (tapDone) tapDone.addEventListener('click', (e) => { e.stopPropagation(); send({ type: 'lrcTapDone' }); });
    if (tapCancel) tapCancel.addEventListener('click', (e) => { e.stopPropagation(); send({ type: 'lrcTapCancel' }); });
    if (skinOn) bindLyricEvents($('skn-list'));
    document.querySelectorAll('.lyric-controls button').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const a = b.dataset.lyric;
        if (a === 'offset-') send({ type: 'lrcOffset', d: -0.5 });
        else if (a === 'offset+') send({ type: 'lrcOffset', d: 0.5 });
        else if (a === 'prev' || a === 'next') {
          const cur = st.lrcIdx < 0 ? (a === 'next' ? -1 : 0) : st.lrcIdx;
          const target = a === 'next' ? cur + 1 : cur - 1;
          if (target >= 0 && target < st.lrcLines.length) send({ type: 'lrcSeek', i: target });
        }
      });
    });
    // 歌词窗里的右键：直接换配色（最顺手的入口，改完立刻看到效果）
    document.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showMenu([
        { head: true, label: '歌词配色' },
        ...LRC_THEMES.map((t) => ({
          label: t.name,
          checked: (st.lrcTheme || 'night') === t.id,
          act: () => send({ type: 'lrcTheme', id: t.id }),
        })),
        { sep: true },
        { label: '显示封面唱片', checked: !!st.showCover, act: () => send({ type: 'coverToggle' }) },
      ], e.clientX, e.clientY);
    });
  }

  /* ==================== 迷你模式 ==================== */
  function bindMini() {
    if (!$('mini-window')) return;
    document.querySelectorAll('#mini-window [data-act]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        send({ type: b.dataset.act === 'play' ? (st.playing ? 'pause' : 'play') : b.dataset.act });
      });
    });
    $('mini-restore').addEventListener('click', (e) => { e.stopPropagation(); tt.mini(false); });
    $('mini-close').addEventListener('click', (e) => { e.stopPropagation(); tt.close(); });
  }
  let miniPlaying = null;
  function renderMini() {
    if (skinOn) {
      if (miniPlaying !== st.playing) {
        miniPlaying = st.playing;
        paintPanelSkin();
        layoutPanelSkin();
      }
      return;
    }
    const t = $('mini-time');
    if (t) t.textContent = st.duration ? `${fmt(st.time)}/${fmt(st.duration)}` : fmt(st.time);
    const btn = $('btn-play-mini');
    if (btn) btn.innerHTML = `<span class="${st.playing ? 'ic-pause' : 'ic-play'}"></span>`;
  }

  /* ==================== 皮肤渲染（面板窗跟随主窗换肤） ==================== */
  function place(el, r) {
    if (!el || !r) return;
    el.style.left = r.x + 'px'; el.style.top = r.y + 'px';
    el.style.width = r.w + 'px'; el.style.height = r.h + 'px';
  }
  const pickCtl = (c, names) => { for (const n of names) if (c[n] && c[n].rect) return c[n]; return null; };
  function ctlImage(ctl, key) {
    if (!ctl || !ctl[key] || !skinCfg) return null;
    const n = String(ctl[key]).split(/[\\/]/).pop().toLowerCase();
    return skinCfg.imgs.get(n) || null;
  }
  /* ---------------- 皮肤窗口的九宫格拉伸 ----------------
     千千静听的老皮肤只有一个固定像素的底图，默认是"多大就多大"。但用户对列表窗的
     期待和默认皮肤一样：往下一拉，多露出几行歌。所以把底图拆成九块：
     内容槽（playlist / lyric 控件那块）当伸缩区，标题栏、工具条、状态栏、边框
     全部保持原始像素并贴边 —— 拉大窗口时只有列表区域变长，按钮不会跟着变形。
     控件的落位规则同样简单：横/纵中心落在右带、下带就跟着边一起移动，落在中间就
     原地不动（工具条多在中间带，宽度不必拉满）。 */
  let sknMetrics = null;

  function computeMetrics() {
    const W = Math.max(1, window.innerWidth);
    const H = Math.max(1, window.innerHeight);
    const bgW = skinCfg ? skinCfg.bg.width : W;
    const bgH = skinCfg ? skinCfg.bg.height : H;
    const c = skinCfg ? skinCfg.win.controls : {};
    const ctl = c.playlist || c.lyric || c.eqfactor || null;
    const cr = ctl && ctl.rect ? { ...ctl.rect } : { x: 0, y: Math.min(24, bgH), w: bgW, h: Math.max(8, bgH - 24) };
    // 内容槽越界要夹回底图内（LCD 的 playlist 宽 273 从 x=10 起，底图只有 282 宽）
    cr.x = Math.max(0, Math.min(cr.x, bgW - 8));
    cr.w = Math.max(8, Math.min(cr.w, bgW - cr.x));
    cr.y = Math.max(0, Math.min(cr.y, bgH - 8));
    cr.h = Math.max(8, Math.min(cr.h, bgH - cr.y));
    sknMetrics = { W, H, bgW, bgH, dw: W - bgW, dh: H - bgH, cr };
    return sknMetrics;
  }

  /** 皮肤坐标 → 当前窗口坐标（只做锚边平移，不做缩放） */
  function mapRect(rc) {
    if (!rc) return null;
    const m = sknMetrics || computeMetrics();
    if (!m.dw && !m.dh) return rc;
    let x = rc.x, y = rc.y;
    const cx = rc.x + rc.w / 2, cy = rc.y + rc.h / 2;
    if (cx > m.cr.x + m.cr.w) x = rc.x + m.dw;      // 右带：跟着右边缘走
    if (cy > m.cr.y + m.cr.h) y = rc.y + m.dh;      // 下带：跟着下边缘走
    return { x, y, w: rc.w, h: rc.h };
  }

  /** 内容槽（列表 / 歌词）跟着窗口一起长 */
  function mapContentRect() {
    const m = sknMetrics || computeMetrics();
    return { x: m.cr.x, y: m.cr.y, w: Math.max(16, m.cr.w + m.dw), h: Math.max(12, m.cr.h + m.dh) };
  }

  function drawNine(ctx, img, m) {
    const sw = img.width, sh = img.height;
    const l = Math.max(0, Math.min(m.cr.x, sw - 1));
    const t = Math.max(0, Math.min(m.cr.y, sh - 1));
    const r = Math.max(0, Math.min(sw - (m.cr.x + m.cr.w), sw - l - 1));
    const b = Math.max(0, Math.min(sh - (m.cr.y + m.cr.h), sh - t - 1));
    const mw0 = Math.max(1, sw - l - r), mh0 = Math.max(1, sh - t - b);
    const mw = Math.max(1, mw0 + m.dw), mh = Math.max(1, mh0 + m.dh);
    const src = [
      [0, 0, l, t], [l, 0, mw0, t], [sw - r, 0, r, t],
      [0, t, l, mh0], [l, t, mw0, mh0], [sw - r, t, r, mh0],
      [0, sh - b, l, b], [l, sh - b, mw0, b], [sw - r, sh - b, r, b],
    ];
    const dst = [
      [0, 0, l, t], [l, 0, mw, t], [l + mw, 0, r, t],
      [0, t, l, mh], [l, t, mw, mh], [l + mw, t, r, mh],
      [0, t + mh, l, b], [l, t + mh, mw, b], [l + mw, t + mh, r, b],
    ];
    for (let i = 0; i < 9; i += 1) {
      const [sx, sy, sw2, sh2] = src[i];
      const [dx, dy, dw2, dh2] = dst[i];
      if (sw2 <= 0 || sh2 <= 0 || dw2 <= 0 || dh2 <= 0) continue;
      try { ctx.drawImage(img, sx, sy, sw2, sh2, dx, dy, dw2, dh2); } catch (_e) { /* ignore */ }
    }
  }

  /* 皮肤模式下也要能拉：给皮肤层补三个透明抓手（右下角 / 右边缘 / 下边缘），
     复用经典皮肤那套 tt.resizeBy（主进程按当前皮肤底图算上下限）。 */
  let gripsMade = false;
  function ensureSkinGrips() {
    if (gripsMade || (ROLE !== 'playlist' && ROLE !== 'lyric')) return;
    gripsMade = true;
    const host = $('skn-panel');
    if (!host) return;
    for (const dir of ['e', 's', 'se']) {
      const g = document.createElement('div');
      g.className = 'rz-grip rz-' + dir + ' skn-grip';
      g.dataset.rz = dir;
      host.appendChild(g);
    }
    bindResize();
  }

  function paintPanelSkin() {
    if (!skinCfg) return;
    const { win, bg } = skinCfg;
    const canvas = $('skn-canvas'), layer = $('skn-layer');
    if (!canvas) return;
    const m = computeMetrics();
    const ctx = canvas.getContext('2d');
    const W = m.W, H = m.H;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    layer.style.width = W + 'px'; layer.style.height = H + 'px';
    ctx.clearRect(0, 0, W, H);
    if (W === m.bgW && H === m.bgH) ctx.drawImage(bg, 0, 0);
    else drawNine(ctx, bg, m);
    const c = win.controls;
    const btn = (name, frame) => {
      const ctl = c[name];
      if (!ctl || !ctl.rect) return;
      const im = ctlImage(ctl, 'image');
      if (!im) return;
      // 底图这块已经画的就是这个按钮（Half-Life 的 EQ 三键、F1 的红色按钮排）→ 别再叠一层
      // frame>0 表示要显示"按下/开启"帧，必须叠，否则状态切换看不出来
      if (!frame && E.sameAsBase(bg, ctl.rect, im)) return;
      E.drawControl(ctx, im, mapRect(ctl.rect), frame || 0);
    };
    if (ROLE === 'playlist') {
      btn('toolbar'); btn('close'); btn('exit');
    } else if (ROLE === 'lyric') {
      btn('ontop'); btn('close'); btn('exit');
    } else if (ROLE === 'eq') {
      btn('enabled', st.eqEnabled ? 1 : 0);
      btn('profile'); btn('reset'); btn('close'); btn('exit');
    } else if (ROLE === 'mini') {
      btn(st.playing ? 'pause' : 'play');
      ['stop', 'prev', 'next', 'open', 'mute'].forEach((n) => btn(n));
      btn('minimode'); btn('minimize'); btn('exit');
    }
  }

  /** 把内容槽（列表 / 歌词 / 十段滑块 / 前置）和按钮热点摆到皮肤坐标上 */
  function layoutPanelSkin() {
    if (!skinCfg) return;
    const c = skinCfg.win.controls;
    const hits = $('skn-hits');
    const listEl = $('skn-list'), eqEl = $('skn-eq');
    if (!hits || !listEl || !eqEl) return;
    hits.innerHTML = '';
    listEl.className = 'skn-list hidden';
    eqEl.className = 'skn-eq hidden';
    $('skn-listbar')?.classList.add('hidden');

    const addHit = (ctl, act, title) => {
      if (!ctl || !ctl.rect) return;
      const d = document.createElement('div');
      d.className = 'skn-hit';
      place(d, mapRect(ctl.rect));
      if (title) d.title = title;
      d.addEventListener('pointerdown', (e) => e.stopPropagation());
      d.addEventListener('click', (e) => { e.stopPropagation(); act(); });
      hits.appendChild(d);
    };
    const closeCtl = pickCtl(c, ['close', 'exit']);
    const closeAct = () => (ROLE === 'mini' ? tt.close() : tt.panel(ROLE, false));
    // 不少皮肤的列表/歌词窗口没有自带关闭按钮，补一个，否则无法关掉面板
    if (!closeCtl) {
      const fb = document.createElement('div');
      fb.className = 'skn-hit skn-fallback-close';
      fb.textContent = '×';
      fb.title = ROLE === 'mini' ? '关闭' : '关闭' + ROLE;
      fb.addEventListener('pointerdown', (e) => e.stopPropagation());
      fb.addEventListener('click', (e) => { e.stopPropagation(); closeAct(); });
      hits.appendChild(fb);
    }

    if (ROLE === 'playlist') {
      // 皮肤工具条是一整张图：按 7 个功能（添加/删除/列表/排序/查找/编辑/模式）等分命中
      const tb = c.toolbar;
      if (tb && tb.rect) {
        const tbr = mapRect(tb.rect);
        const n = 7, bw = tbr.w / n;
        const acts = [
          ['添加', (x, y) => showMenu([
            { label: '添加文件…', act: () => send({ type: 'open' }) },
            { label: '添加文件夹…', act: () => send({ type: 'openFolder' }) },
            { label: '从 NAS 添加（只读）…', act: () => send({ type: 'openNas' }) },
          ], x, y)],
          ['删除选中', () => send({ type: 'delete', i: st.selected })],
          ['列表管理', (x, y) => openListMenu(x, y)],
          ['排序', (x, y) => showMenu([
            { label: '按文件名', act: () => send({ type: 'sort', key: 'title' }) },
            { label: '按歌手', act: () => send({ type: 'sort', key: 'artist' }) },
            { label: '按播放长度', act: () => send({ type: 'sort', key: 'duration' }) },
            { sep: true },
            { label: '随机乱序', act: () => send({ type: 'shuffle' }) },
          ], x, y)],
          ['查找', () => openSearch()],
          ['编辑', (x, y) => showMenu([
            { label: '删除选中文件', key: 'Del', act: () => send({ type: 'delete', i: st.selected }) },
            { label: '清空播放列表', act: () => send({ type: 'clear' }) },
          ], x, y)],
          ['播放模式', (x, y) => showMenu(MODE_NAMES.map((nm, i) => ({
            label: nm, checked: st.mode === i, act: () => send({ type: 'mode', m: i }),
          })), x, y)],
        ];
        acts.forEach(([title, act], i) => {
          const x = tbr.x + i * bw, y = tbr.y + tbr.h;
          addHit({ rect: { x, y: tbr.y, w: bw, h: tbr.h } },
            () => act(Math.round(x), Math.round(y)), title);
        });
      }
      addHit(closeCtl, closeAct, '关闭');
      if (c.playlist && c.playlist.rect) {
        const cr = mapContentRect();
        // 列表槽顶部先让出一条「当前列表」条（显示列表名/首数，点击可切换与管理列表）
        const lb = $('skn-listbar');
        let top = cr.y, restH = cr.h;
        syncListBar();
        if (lb && ROLE === 'playlist') {
          const lbh = Math.min(20, Math.max(15, Math.round(cr.h * 0.17)));
          place(lb, { x: cr.x, y: cr.y, w: cr.w, h: lbh });
          lb.classList.remove('hidden');
          top = cr.y + lbh;
          restH = Math.max(10, cr.h - lbh);
        }
        const bar = $('skn-search');
        if (searchOpen && bar && ROLE === 'playlist') {
          // 搜索条紧贴列表条下方，列表整体下移让出这两条（关掉后恢复原槽位）
          const bh = Math.min(24, Math.max(18, Math.round(restH * 0.24)));
          place(bar, { x: cr.x, y: top, w: cr.w, h: bh });
          bar.classList.remove('hidden');
          place(listEl, { x: cr.x, y: top + bh, w: cr.w, h: Math.max(10, restH - bh) });
        } else {
          if (bar) bar.classList.add('hidden');
          place(listEl, { x: cr.x, y: top, w: cr.w, h: restH });
        }
        listEl.className = 'skn-list';
        listEl.style.overflowY = 'auto';
        bindListEvents(listEl);
      }
    }

    if (ROLE === 'lyric') {
      addHit(closeCtl, closeAct, '关闭');
      if (c.lyric && c.lyric.rect) {
        place(listEl, mapContentRect());
        listEl.className = 'skn-list skn-lyric';
        listEl.style.overflowY = 'auto';
        // className 整串重置会把 has-lines 打掉 —— 皮肤槽重排后必须补回来，
        // 否则留白和渐隐全丢，高亮行又滚不到正中
        listEl.classList.toggle('has-lines', (st.lrcLines || []).length > 0);
        bindLyricEvents(listEl);
        syncLyricPad(listEl);
        recenterLyric(listEl);
      }
    }

    if (ROLE === 'eq') {
      addHit(c.enabled, () => send({ type: 'eqToggle', on: !st.eqEnabled }), '启用/关闭均衡器');
      addHit(c.reset, () => send({ type: 'eqPreset', name: 'flat' }), '重置');
      const pf = c.profile;
      if (pf && pf.rect) {
        addHit(pf, () => showMenu(EQ_PRESETS.map(([k, label]) => ({
          label, checked: false, act: () => send({ type: 'eqPreset', name: k }),
        })), pf.rect.x, pf.rect.y + pf.rect.h), '预设');
      }
      addHit(closeCtl, closeAct, '关闭');
      if (c.eqfactor && c.eqfactor.rect) {
        const r = c.eqfactor.rect;
        const gap = Number(skinCfg.win.eqInterval) || 0;
        const step = Math.max(1, r.w + gap);
        // 10 段滑块的总跨度 = 9 个步进 + 最后一段的宽度
        place(eqEl, { x: r.x, y: r.y, w: 9 * step + r.w, h: r.h });
        eqEl.className = 'skn-eq';
        // 推子宽度跟段宽走，避免窄段位上互相覆盖
        eqEl.style.setProperty('--skn-eq-thumb-w', Math.max(3, r.w + 2) + 'px');
        eqBuiltHost = null;   // 皮肤层重新构建滑块
        buildEq();
      }
      // 前置增益：皮肤 preamp 控件位置放一个竖排滑块
      const oldPre = document.getElementById('skn-preamp');
      if (oldPre) oldPre.remove();
      if (c.preamp && c.preamp.rect) {
        const r = c.preamp.rect;
        const wrap = document.createElement('div');
        wrap.id = 'skn-preamp';
        wrap.className = 'skn-preamp';
        wrap.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;--skn-eq-thumb-w:${Math.max(3, r.w + 2)}px`;
        wrap.innerHTML = `<input type="range" min="-12" max="12" value="${st.eqPreamp || 0}" orient="vertical">`;
        $('skn-layer').appendChild(wrap);
        const inp = wrap.querySelector('input');
        inp.addEventListener('input', () => send({ type: 'eqPreamp', v: +inp.value }));
        inp.addEventListener('pointerdown', (e) => e.stopPropagation());
      }
    }

    if (ROLE === 'mini') {
      addHit(pickCtl(c, st.playing ? ['pause'] : ['play']), () => send({ type: st.playing ? 'pause' : 'play' }), '播放/暂停');
      addHit(c.stop, () => send({ type: 'stop' }), '停止');
      addHit(c.prev, () => send({ type: 'prev' }), '上一首');
      addHit(c.next, () => send({ type: 'next' }), '下一首');
      addHit(c.open, () => send({ type: 'open' }), '打开');
      addHit(c.mute, () => send({ type: 'mute' }), '静音');
      addHit(c.lyric, () => send({ type: 'togglePanel', which: 'lyric' }), '歌词');
      addHit(c.minimode, () => tt.mini(false), '恢复普通模式');
      addHit(closeCtl, closeAct, '关闭');
    }
  }

  /** 皮肤配色：优先读皮肤自带的 playlist.xml / lyric.xml，缺失时按背景亮度自适配 */
  function applySkinColors() {
    const root = document.documentElement;
    const aux = (skinCfg && skinCfg.aux) || {};
    const attr = (txt, name) => {
      const m = String(txt || '').match(new RegExp(name + '="([^"]*)"', 'i'));
      return m ? m[1] : '';
    };
    // 背景平均亮度
    let luma = 128;
    try {
      const bg = skinCfg.bg;
      const cv = document.createElement('canvas');
      cv.width = 16; cv.height = 16;
      const cx = cv.getContext('2d');
      cx.drawImage(bg, 0, 0, 16, 16);
      const d = cx.getImageData(0, 0, 16, 16).data;
      let sum = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 8) continue; sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n++; }
      if (n) luma = sum / n;
    } catch (_e) { /* ignore */ }
    const dark = luma < 128;
    const autoText = dark ? '#e8eef6' : '#1c2b3a';
    const autoHi = dark ? '#ffffff' : '#ffffff';
    const autoHiBg = dark ? 'rgba(70,130,205,.8)' : 'rgba(35,85,160,.85)';

    const pl = aux['playlist.xml'] || '';
    const ly = aux['lyric.xml'] || '';
    const text = attr(pl, 'Color_Text') || (ROLE === 'lyric' ? attr(ly, 'TextColor') : '') || autoText;
    const hi = attr(pl, 'Color_Hilight') || (ROLE === 'lyric' ? attr(ly, 'HilightColor') : '') || autoHi;
    root.style.setProperty('--skn-text', text);
    root.style.setProperty('--skn-hi', hi);
    root.style.setProperty('--skn-hi-bg', autoHiBg);
    root.style.setProperty('--skn-ly-text', attr(ly, 'TextColor') || autoText);
    root.style.setProperty('--skn-ly-hi', attr(ly, 'HilightColor') || autoHi);
    root.style.setProperty('--skn-ly-bg', dark ? 'rgba(255,255,255,.10)' : 'rgba(0,0,0,.10)');
    // 列表搜索条：跟皮肤明暗自适配，不依赖某款皮肤的固定配色
    root.style.setProperty('--skn-search-bg', dark ? 'rgba(16,22,30,.80)' : 'rgba(255,255,255,.82)');
    root.style.setProperty('--skn-search-line', dark ? 'rgba(255,255,255,.26)' : 'rgba(0,0,0,.22)');
  }

  function setSkinMode(on) {
    skinOn = on;
    document.documentElement.classList.toggle('skn-mode', on);
    const panel = $('skn-panel');
    if (panel) panel.classList.toggle('hidden', !on);
    if (!on) {
      $('skn-list')?.classList.add('hidden');
      $('skn-eq')?.classList.add('hidden');
      $('skn-listbar')?.classList.add('hidden');
      $('skn-search')?.classList.add('hidden');
      const hits = $('skn-hits'); if (hits) hits.innerHTML = '';
      const pre = document.getElementById('skn-preamp'); if (pre) pre.remove();
      eqBuiltHost = null;
      plSig = ''; lySig = '';
      listBarSig = ''; treeSig = '';
    }
  }

  /* 面板窗口同样在 booting 遮罩下启动：首次判定完皮肤（或确认是经典）才揭开 */
  function revealPanel() { document.documentElement.classList.remove('booting'); }
  /* 正在应用的请求：null = 空闲；'' = 经典；其它 = 皮肤文件。
     注意不能再用 null 同时表示"空闲"和"切回经典"：之前 `skinApplying === want`
     在切回经典时会误判成"同一请求进行中"直接 return，主窗变了、面板窗停在旧皮肤上。
     seq 每次请求递增，晚到的旧请求发现令牌变了就丢弃结果。 */
  let skinApplying = null;
  let skinSeq = 0;

  async function applyPanelSkin(file) {
    const want = file || '';
    const cur = skinOn ? skinFile : '';
    // 已经在目标状态且没有别的切换在途：只需保证遮罩已揭开
    if (want === cur && skinApplying === null) { revealPanel(); return; }
    if (skinApplying === want) return;    // 同一目标正在加载，合并并发请求
    skinApplying = want;
    const seq = ++skinSeq;
    // 回退到经典布局并恢复经典窗口尺寸：既用于主动切回经典，也用于
    // 本窗在这款皮肤里没有定义（如 Half-Life 2 没有 mini_window）的情况 ——
    // 否则面板会停在上一款皮肤的窗口尺寸上，经典内容被裁切。
    const fallbackClassic = async () => {
      setSkinMode(false);
      skinFile = ''; skinCfg = null;
      if (classicSize) await tt.setPanelSize(ROLE, classicSize.w, classicSize.h, false);
      if (seq !== skinSeq) return;
      plSig = ''; lySig = ''; miniPlaying = null;
      syncSearchUi();
      render();
      revealPanel();
    };
    try {
      if (!want) { await fallbackClassic(); return; }
      const res = await tt.skinLoad(want);
      if (seq !== skinSeq) return;
      if (!res || !res.ok) { console.warn('[skin]', ROLE, 'load failed', res && res.error); return; }
      let skin;
      try { skin = E.parseSkinXml(res.xml); } catch (err) { console.warn('[skin]', ROLE, 'parse failed', err.message); return; }
      const win = skin.windows[SKIN_WIN_KEY[ROLE]];
      if (!win || !win.image) { console.warn('[skin]', ROLE, 'no window def, fallback classic', Object.keys(skin.windows)); await fallbackClassic(); return; }
      const need = new Set([String(win.image).toLowerCase()]);
      for (const ctl of Object.values(win.controls)) {
        for (const k of ['image', 'bar_image', 'fill_image', 'thumb_image', 'buttons_image']) {
          if (ctl[k]) need.add(String(ctl[k]).split(/[\\/]/).pop().toLowerCase());
        }
      }
      const wanted = res.files.filter((f) => need.has(f.split(/[\\/]/).pop().toLowerCase()));
      const imgs = await E.loadSkinImages(wanted, skin.transparent);
      const bg = imgs.get(String(win.image).toLowerCase());
      if (!bg) { console.warn('[skin]', ROLE, 'bg decode failed, fallback classic', win.image, wanted.length); await fallbackClassic(); return; }
      // 请求期间又切了另一款皮肤：丢弃这次结果
      if (seq !== skinSeq) return;
      if (!classicSize) classicSize = { w: window.innerWidth, h: window.innerHeight };
      skinFile = want;
      // 控件位置统一裁决：和主窗用同一套（语义归一 / 剔除 icon 占位 / play-pause 共位）。
      // 面板窗以前直接读 ctl.rect，遇到 mini_window.play="8,3,49,27"（底图 25 高）这类
      // 越界值就会把按钮画到窗口外，两边各修一次还容易不一致。
      E.resolveWindowLayout(win, bg.width, bg.height);
      skinCfg = { skin, win, imgs, bg, aux: res.aux || {} };
      setSkinMode(true);
      plSig = ''; lySig = ''; miniPlaying = null;
      applySkinColors();
      paintPanelSkin();
      layoutPanelSkin();
      ensureSkinGrips();
      syncSearchUi();
      // 等窗口真正改到皮肤尺寸再揭遮罩，避免先以经典窗大小露一帧
      await tt.setPanelSize(ROLE, bg.width, bg.height, true);
      if (seq !== skinSeq) return;
      render();
    } finally {
      if (seq === skinSeq) { skinApplying = null; revealPanel(); }
    }
  }

  /* 皮肤层也能拖窗口：列表/歌词只允许拖顶部 22px，迷你条整条可拖 */
  const sknCanvas = $('skn-canvas');
  if (sknCanvas) {
    sknCanvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (ROLE !== 'mini' && e.offsetY > 22) return;
      if (e.target.closest('input, .skn-hit')) return;
      e.preventDefault();
      try { sknCanvas.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
      let lx = e.screenX, ly = e.screenY;
      const move = (ev) => {
        const dx = ev.screenX - lx, dy = ev.screenY - ly;
        lx = ev.screenX; ly = ev.screenY;
        if (dx || dy) tt.dragWindow(dx, dy);
      };
      const up = (ev) => {
        sknCanvas.removeEventListener('pointermove', move);
        sknCanvas.removeEventListener('pointerup', up);
        sknCanvas.removeEventListener('pointercancel', up);
        try { sknCanvas.releasePointerCapture(ev.pointerId); } catch (_e) { /* ignore */ }
        tt.dragEnd();
      };
      sknCanvas.addEventListener('pointermove', move);
      sknCanvas.addEventListener('pointerup', up);
      sknCanvas.addEventListener('pointercancel', up);
    });
  }

  /* ==================== 统一渲染 ==================== */
  function render() {
    // 歌词配色：所有面板窗都同步一份，皮肤浮层里的歌词也跟着变色
    document.documentElement.dataset.lrc = st.lrcTheme || 'night';
    if (ROLE === 'playlist') renderPlaylist();
    else if (ROLE === 'eq') renderEq();
    else if (ROLE === 'lyric') { renderLyric(); renderDisc(); }
    else if (ROLE === 'mini') renderMini();
  }

  /* ==================== 快捷键转发 ====================
     面板窗是独立窗口，点击后主窗失去焦点；把常用快捷键转成命令发给主窗，
     这样无论点哪个模块，F5/F6/F7/F8、空格、Ctrl+方向 都照旧可用。 */
  document.addEventListener('keydown', (e) => {
    const k = e.key, ctrl = e.ctrlKey || e.metaKey, shift = e.shiftKey;
    // 列表窗：Ctrl+F 打开搜索、F3 / Shift+F3 在命中项之间跳（输入框内由搜索框自己处理）
    if (ROLE === 'playlist' && ctrl && !shift && k.toLowerCase() === 'f') { e.preventDefault(); openSearch(); return; }
    if (ROLE === 'playlist' && k === 'F3') { e.preventDefault(); if (searchOpen) jumpSearchHit(shift ? -1 : 1); else openSearch(); return; }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (k === ' ') { e.preventDefault(); send({ type: 'play' }); return; }
    if (k === 'F5') { e.preventDefault(); send({ type: 'play' }); return; }
    if (k === 'F6') { e.preventDefault(); send({ type: 'stop' }); return; }
    if (k === 'F7') { e.preventDefault(); send({ type: 'prev' }); return; }
    if (k === 'F8') { e.preventDefault(); send({ type: 'next' }); return; }
    if (k === 'F11') { e.preventDefault(); send({ type: 'toggleMini' }); return; }
    if (k === 'ArrowRight') { e.preventDefault(); ctrl ? send({ type: 'ff', d: 5 }) : send({ type: 'next' }); return; }
    if (k === 'ArrowLeft') { e.preventDefault(); ctrl ? send({ type: 'ff', d: -5 }) : send({ type: 'prev' }); return; }
    if (k === 'ArrowUp') { e.preventDefault(); if (ctrl) send({ type: 'volumeUp' }); return; }
    if (k === 'ArrowDown') { e.preventDefault(); if (ctrl) send({ type: 'volumeDown' }); return; }
    if (ctrl && !shift) {
      const kl = k.toLowerCase();
      if (kl === 'o') { e.preventDefault(); send({ type: 'open' }); }
      else if (kl === 'm') { e.preventDefault(); send({ type: 'mute' }); }
      else if (kl === 'l') { e.preventDefault(); send({ type: 'togglePanel', which: 'lyric' }); }
      else if (kl === 'e') { e.preventDefault(); send({ type: 'togglePanel', which: 'eq' }); }
      else if (kl === 'p') { e.preventDefault(); send({ type: 'togglePanel', which: 'playlist' }); }
      else if (kl === 's') { e.preventDefault(); send({ type: 'showSkins' }); }
    }
  });

  /* ==================== 启动 ==================== */
  // 面板晚于主窗打开时，封面早就广播过了 —— 主动要一份
  if (tt.coverGet) tt.coverGet().then((c) => { coverUrl = (c && c.url) || ''; if (ROLE === 'lyric') renderDisc(); }).catch(() => {});

  // 窗口被拉伸：皮肤层按新尺寸重画（九宫格），歌词窗顺便重算唱片大小
  let rzRaf = 0;
  window.addEventListener('resize', () => {
    if (rzRaf) cancelAnimationFrame(rzRaf);
    rzRaf = requestAnimationFrame(() => {
      rzRaf = 0;
      if (skinOn && skinCfg) { paintPanelSkin(); layoutPanelSkin(); }
      if (ROLE === 'lyric') renderDisc();
    });
  });

  // 窗口隐藏/最小化时给根节点挂标记，CSS 里把常驻动画（唱盘旋转等）暂停，
  // 不让看不见的窗口继续合成耗 GPU；重新可见时恢复
  const syncHiddenAnim = () => document.documentElement.classList.toggle('win-hidden', document.hidden);
  document.addEventListener('visibilitychange', syncHiddenAnim);
  syncHiddenAnim();

  bindResize();
  if (ROLE === 'playlist') bindPlaylist();
  else if (ROLE === 'eq') bindEq();
  else if (ROLE === 'lyric') bindLyric();
  else if (ROLE === 'mini') bindMini();
  render();

  // 主窗可能还没加载完监听器，多次请求保证拿到初始状态
  [0, 300, 900, 2000].forEach((ms) => setTimeout(() => tt.requestState(), ms));

  // 跟随主窗当前皮肤（主窗先加载完 / 本窗先加载完 两种情况都覆盖）
  tt.onSkinCurrent && tt.onSkinCurrent((file) => { applyPanelSkin(file); });
  // 主窗右键「查找歌曲...」/ Ctrl+F：把列表窗抬出来并展开搜索条
  tt.onPanelSearch && tt.onPanelSearch(() => { if (ROLE === 'playlist') openSearch(); });
  // 主进程在创建窗口之前就按 last-skin 解析好了当前皮肤文件，所以第一次查询就是最终答案：
  // 有文件就应用皮肤、没有就是经典 —— 直接揭开遮罩，不再先按默认皮肤画一帧。
  (async () => {
    try {
      const f = await tt.skinGetCurrent();
      await applyPanelSkin(f || null);
    } catch (_e) { revealPanel(); }
  })();

  /* 探针：唱片是否画出来 / 封面贴上了没 / 转与停 */
  window.__TTDISC__ = () => {
    // 必须按当前宿主找：经典界面的 #lyric-view 在皮肤模式下只是 display:none，
    // 里面的旧唱片 rect 恒为 0，用 document.querySelector 会量错那个
    const host = hostLyric();
    const d = host ? host.querySelector('.lrc-disc') : null;
    const cv = host ? host.querySelector('.lrc-disc-cover') : null;
    const arm = host ? host.querySelector('.lrc-arm') : null;
    const sweep = host ? host.querySelector('.lrc-sweep') : null;
    const plate = host ? host.querySelector('.lrc-disc-plate') : null;
    const dsz = d ? d.getBoundingClientRect() : { width: 0, height: 0 };
    const csz = cv ? cv.getBoundingClientRect() : { width: 0 };
    const asz = arm ? arm.getBoundingClientRect() : { width: 0, left: 0 };
    const anim = (el) => {
      if (!el) return '';
      const cs = getComputedStyle(el);
      return `${cs.animationName}/${cs.animationPlayState}`;
    };
    return {
      has: !!d,
      paused: !!(d && d.classList.contains('paused')),
      cover: (cv && cv.dataset && cv.dataset.src) ? 1 : 0,
      size: Math.round(dsz.width),
      hostW: host ? host.clientWidth : 0,
      hostH: host ? host.clientHeight : 0,
      // 封面占比 / 谱线环是否在转 / 盘面是否静止 / 唱臂是否在图内
      coverPct: dsz.width ? Math.round((csz.width / dsz.width) * 100) : 0,
      sweep: anim(sweep),
      plate: anim(plate),
      arm: !!arm,
      armW: Math.round(asz.width),
      armRight: arm ? Math.round(asz.left + asz.width - (dsz.left + dsz.width)) : 0,
      notes: host ? host.querySelectorAll('.lrc-notes > g').length : 0,
      bars: host ? host.querySelectorAll('.lrc-bar').length : 0,
      rail: host ? host.querySelectorAll('.lrc-staff-rail circle').length : 0,
      shadow: d ? getComputedStyle(d).boxShadow.slice(0, 60) : '',
      metaTitle: host && host.querySelector('.lrc-head-title') ? (host.querySelector('.lrc-head-title').textContent || '') : '',
      metaSub: host && host.querySelector('.lrc-head-sub') ? (host.querySelector('.lrc-head-sub').textContent || '') : '',
      active: (() => {
        const a = host ? host.querySelector('.lyric-line.active') : null;
        if (!a || !d) return null;
        const ar = a.getBoundingClientRect();
        return {
          text: a.textContent.trim().slice(0, 24),
          dx: Math.round(ar.left + ar.width / 2 - (dsz.left + dsz.width / 2)),
          dy: Math.round(ar.top + ar.height / 2 - (dsz.top + dsz.height / 2)),
          fs: getComputedStyle(a).fontSize,
        };
      })(),
    };
  };
  /* 探针：列表窗当前列表/收藏/播放归属（开发期核对多列表状态用） */
  window.__TTLIST__ = () => ({
    activeList: st.activeList, playingList: st.playingList, current: st.current, selected: st.selected,
    lists: (st.lists || []).map((l) => ({ id: l.id, name: l.name, count: l.count, builtin: l.builtin || '' })),
    items: (st.playlist || []).map((x) => ({ title: x.title, artist: x.artist, fav: !!x.fav })),
    song: st.song || null,
  });
  /* 探针：皮肤窗口当前画布 / 内容槽尺寸（验证九宫格拉伸） */
  window.__TTSKN__ = () => {
    const cv = $('skn-canvas');
    const list = $('skn-list');
    const layer = $('skn-layer');
    return {
      on: skinOn,
      bg: skinCfg ? { w: skinCfg.bg.width, h: skinCfg.bg.height } : null,
      win: { w: window.innerWidth, h: window.innerHeight },
      canvas: cv ? { w: cv.width, h: cv.height } : null,
      layer: layer ? { w: Math.round(layer.getBoundingClientRect().width) } : null,
      slot: list && !list.classList.contains('hidden')
        ? { x: Math.round(list.getBoundingClientRect().left), y: Math.round(list.getBoundingClientRect().top), w: list.clientWidth, h: list.clientHeight, cls: list.className }
        : null,
    };
  };

  // 双击标题栏不选中文字
  document.addEventListener('selectstart', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
})();
