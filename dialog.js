/* 独立对话框窗口（关于 / 选择皮肤）
   每个对话框是单独的 BrowserWindow（?win=dialog&kind=skin|about），
   主窗尺寸与内容完全不受影响——这是"主窗口消失"的根治方式。 */
(() => {
  const ROLE = window.__WIN_ROLE__ || (new URLSearchParams(location.search).get('win')) || 'main';
  if (ROLE !== 'dialog') return;

  const KIND = window.__WIN_KIND__ || (new URLSearchParams(location.search).get('kind')) || 'about';
  const $ = (id) => document.getElementById(id);
  const E = window.SkinEngine;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- 拖标题栏移动本窗口 ---------- */
  document.querySelectorAll('.modal-title').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button')) return;
      e.preventDefault();
      try { handle.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
      let lx = e.screenX, ly = e.screenY;
      const move = (ev) => {
        const dx = ev.screenX - lx, dy = ev.screenY - ly;
        lx = ev.screenX; ly = ev.screenY;
        if (dx || dy) window.tt.dragWindow(dx, dy, true);
      };
      const up = (ev) => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        try { handle.releasePointerCapture(ev.pointerId); } catch (_e) { /* ignore */ }
        window.tt.dragEnd(true);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  });

  const close = () => window.tt.dialogClose();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  // 本窗口只承载一个对话框：把它从 .hidden 里放出来
  const box = KIND === 'skin' ? $('skin-dialog')
    : KIND === 'sound' ? $('sound-dialog')
      : KIND === 'lyric' ? $('lyric-dialog')
        : KIND === 'nas' ? $('nas-dialog')
          : KIND === 'file' ? $('file-dialog')
            : $('about-dialog');
  if (box) box.classList.remove('hidden');

  /* ---------- 飞牛 NAS 只读连接 ---------- */
  if (KIND === 'nas') {
    const setMsg = (text, ok) => {
      const m = $('nas-msg'); if (!m) return;
      m.textContent = text || ''; m.classList.toggle('ok', !!ok);
    };
    $('nas-close').addEventListener('click', close);
    $('nas-cancel').addEventListener('click', close);
    // 预填记住的账号
    window.tt.nasSavedUser().then((u) => { if (u && $('nas-user')) $('nas-user').value = u.split('@')[0]; }).catch(() => {});
    // 「待同步」列表点「同步」过来时，预填该列表的地址/共享名/列表名（不含密码，需用户重输）
    window.tt.dialogContext().then((c) => {
      const p = c || {};
      if (p.nasHost && $('nas-host')) $('nas-host').value = p.nasHost;
      if (p.nasShare && $('nas-share')) $('nas-share').value = p.nasShare;
      if (p.listName && $('nas-list')) $('nas-list').value = p.listName;
      if (p.nasHost) setMsg('已带入该列表的 NAS 地址与共享名，输入密码重连后将自动刷新曲目。', false);
    }).catch(() => {});
    const doConnect = async () => {
      const opts = {
        host: $('nas-host').value.trim(),
        share: $('nas-share').value.trim(),
        user: $('nas-user').value.trim(),
        password: $('nas-pass').value,
        remember: !!$('nas-remember').checked,
      };
      if (!opts.host || !opts.share || !opts.user || !opts.password) {
        setMsg('请填写 NAS 地址、共享目录、账号和密码（不提供默认地址）', false);
        return;
      }
      setMsg('正在连接并只读扫描音乐，请稍候…', false);
      $('nas-connect').disabled = true;
      try {
        const r = await window.tt.nasConnect(opts);
        if (!r || !r.ok) { setMsg(r?.error || '连接失败', false); return; }
        // 把列表交给主窗
        const listName = $('nas-list')?.value.trim() || '';
        window.tt.nasResult({ type: 'connected', list: r.list, meta: { host: r.host, share: r.share, user: r.user, reused: !!r.reused, listName } });
        setMsg(`已读取 ${r.list.length} 首音频（只读），正在建立独立 NAS 列表…`, true);
        setTimeout(close, 700);
      } catch (e) { setMsg('连接异常：' + (e?.message || e), false); }
      finally { $('nas-connect').disabled = false; }
    };
    $('nas-connect').addEventListener('click', doConnect);
    ['nas-host', 'nas-share', 'nas-list', 'nas-user', 'nas-pass'].forEach((id) => {
      $(id)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') doConnect(); });
    });
    $('nas-disconnect').addEventListener('click', async () => {
      await window.tt.nasDisconnect().catch(() => {});
      setMsg('已断开 NAS 连接', true);
    });
    return;
  }

  /* ---------- 自绘文件选择 ----------
     原生 NSOpenPanel 展示要 1.5~2 秒且同步冻结主进程；这里改成主进程异步 readdir
     + 复用预热好的对话框窗口，出现只要几十毫秒，也不阻塞其它窗口。 */
  if (KIND === 'file') { initFilePicker(); return; }
  async function initFilePicker() {
    const listEl = $('file-list'), pathEl = $('file-path'), msgEl = $('file-msg'),
      rootsEl = $('file-roots'), selEl = $('file-sel'), okBtn = $('file-ok'), folderBtn = $('file-folder');
    let mode = 'files', cwd = '', parent = '', home = '', roots = [], entries = [];
    let selected = new Set(), lastIdx = -1, booted = false, seq = 0;

    const setMsg = (t) => { if (msgEl) msgEl.textContent = t || ''; };
    const showSel = () => {
      if (selEl) selEl.textContent = mode === 'files'
        ? (selected.size ? `已选 ${selected.size} 首` : '可多选：⌘/Ctrl 点选，Shift 连选')
        : '进入目录后点「选择当前文件夹」';
    };
    const paintRoots = () => {
      rootsEl.innerHTML = roots.map((r) => `<button data-p="${esc(r.path)}" class="${r.path === cwd ? 'cur' : ''}">${esc(r.name)}</button>`).join('');
      rootsEl.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => load(b.dataset.p)));
    };
    const paintSel = () => {
      listEl.querySelectorAll('.file-item').forEach((el) => {
        const e = entries[+el.dataset.i];
        if (e) el.classList.toggle('sel', selected.has(e.path));
      });
      showSel();
    };
    const paint = () => {
      pathEl.textContent = cwd;
      paintRoots();
      if (!entries.length) listEl.innerHTML = '<div class="file-empty">这个目录里没有子文件夹或音频文件</div>';
      else {
        listEl.innerHTML = entries.map((e, i) =>
          `<div class="file-item ${selected.has(e.path) ? 'sel' : ''}" data-i="${i}" title="${esc(e.name)}">` +
          `<span class="fi-ico">${e.dir ? '▸' : '♪'}</span><span class="fi-name">${esc(e.name)}</span>` +
          (e.dir ? '<span class="fi-tag">目录</span>' : '') + '</div>').join('');
        listEl.querySelectorAll('.file-item').forEach((el) => {
          const i = +el.dataset.i;
          el.addEventListener('click', (ev) => select(i, ev));
          el.addEventListener('dblclick', () => dbl(i));
        });
      }
      showSel();
    };
    const select = (i, ev) => {
      const e = entries[i]; if (!e) return;
      if (e.dir) { load(e.path); return; }               // 点目录 = 进入
      if (ev.shiftKey && lastIdx >= 0) {
        const [a, b] = [Math.min(lastIdx, i), Math.max(lastIdx, i)];
        for (let j = a; j <= b; j++) if (entries[j] && !entries[j].dir) selected.add(entries[j].path);
      } else if (ev.metaKey || ev.ctrlKey) {
        if (selected.has(e.path)) selected.delete(e.path); else selected.add(e.path);
      } else { selected.clear(); selected.add(e.path); }
      lastIdx = i;
      paintSel();
    };
    const dbl = (i) => {
      const e = entries[i]; if (!e) return;
      if (e.dir) { load(e.path); return; }
      if (mode === 'files') { selected.clear(); selected.add(e.path); commit([...selected]); }
    };
    const load = async (dir) => {
      const my = ++seq;
      setMsg('');
      let r;
      try { r = await window.tt.fsList(dir); } catch (_err) { setMsg('读取目录失败'); return; }
      if (my !== seq) return;   // 快速连点时只认最后一次
      cwd = r.cwd; parent = r.parent; home = r.home; roots = r.roots || [];
      entries = r.entries || [];
      selected.clear(); lastIdx = -1;
      if (r.error) setMsg(r.error);
      paint();
      listEl.scrollTop = 0;
    };
    const commit = (paths) => { window.tt.filePick(paths); };

    $('file-close').addEventListener('click', close);
    $('file-cancel').addEventListener('click', () => commit([]));
    $('file-up').addEventListener('click', () => { if (parent && parent !== cwd) load(parent); });
    $('file-home').addEventListener('click', () => load(home));
    okBtn.addEventListener('click', () => commit(mode === 'folder' ? [cwd] : [...selected]));
    folderBtn.addEventListener('click', () => commit([cwd]));
    listEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') okBtn.click();
      else if (e.key === 'Backspace') { $('file-up').click(); e.preventDefault(); }
    });

    const boot = (m, start) => {
      mode = m === 'folder' ? 'folder' : 'files';
      booted = true;
      $('file-title').textContent = mode === 'folder' ? '选择音乐文件夹' : '打开音频文件';
      folderBtn.classList.toggle('hidden', mode !== 'folder');
      okBtn.textContent = mode === 'folder' ? '打开当前目录' : '打开';
      load(start || home);
    };
    // 首次加载从窗口上下文取模式；窗口被复用（纯 show）时主进程发 file:init 重置
    window.tt.onFileInit((m, start) => boot(m, start));
    window.tt.dialogContext().then((c) => {
      if (!booted) boot(c && c.fileMode, c && c.fileStart);
    }).catch(() => { if (!booted) boot('files', ''); });
  }

  /* ---------- 环境混响音效 ---------- */
  // 这个窗只改配置（存主进程），真正的卷积在拥有 <audio> 的主窗里做
  if (KIND === 'sound') {
    initSound().catch(() => { $('so-cur').textContent = '音效配置读取失败'; });
    return;
  }

  /* ---------- 在线歌词候选 ---------- */
  if (KIND === 'lyric') { initLrcPicker(); return; }

  /* ---------- 关于 ---------- */
  if (KIND !== 'skin') {
    $('about-ok').addEventListener('click', close);
    $('about-close').addEventListener('click', close);
    if (KIND === 'about') {
      // 版本号/作者/项目地址只从主进程读一次，避免 HTML 里另写一份
      window.tt.appInfo().then((info) => {
        if (!info) return;
        if ($('about-version')) $('about-version').textContent = info.version || '';
        const link = $('about-repo');
        if (link && info.repo) { link.href = info.repo; link.textContent = info.repo.replace(/^https?:\/\//, ''); }
      }).catch(() => {});
      const link = $('about-repo');
      if (link) link.addEventListener('click', (e) => {
        e.preventDefault();
        window.tt.openExternal && window.tt.openExternal(link.href);
      });
    }
    return;
  }

  /* ---------- 选择皮肤 ---------- */
  async function thumbDataUrl(entry) {
    const res = await window.tt.skinLoad(entry.file);
    if (!res || !res.ok) return null;
    const parsed = E.parseSkinXml(res.xml);
    const baseName = parsed.windows.player_window && parsed.windows.player_window.image;
    if (!baseName) return null;
    const target = res.files.find((f) => f.toLowerCase().endsWith(baseName.toLowerCase()));
    if (!target) return null;
    const buf = await (await fetch((window.tt && window.tt.fileUrl ? window.tt.fileUrl(target) : 'file://' + encodeURI(target).replace(/#/g, '%23')))).arrayBuffer();
    return E.imageDataToCanvas(E.decodeBMP(buf, parsed.transparent)).toDataURL('image/png');
  }

  let entries = [];
  let picked = '__classic__';
  const listEl = $('sd-list');

  async function preview(s) {
    const frame = $('sd-preview');
    if (!s) return;
    if (s.classic) {
      frame.innerHTML = '<div style="text-align:center"><div style="width:200px;height:70px;margin:0 auto 8px;background:linear-gradient(160deg,#3a5f88,#1e3b5a);border:1px solid #7c98b6;border-radius:3px;box-shadow:0 2px 6px rgba(0,0,0,.3)"></div><span style="font-size:11px;color:#4a6580">经典蓝灰磨砂皮肤</span></div>';
      $('sd-info').textContent = '经典皮肤（默认）· 蓝灰磨砂 · 多窗口停靠式布局';
      return;
    }
    frame.innerHTML = '<div class="sd-preview-empty">预览生成中…</div>';
    let url = null;
    try { url = await thumbDataUrl(s); } catch (_e) { url = null; }
    if (url) {
      frame.innerHTML = `<img src="${url}">`;
      $('sd-info').textContent = `${s.name} · 作者 ${s.author || '未知'} · ${s.source === 'builtin' ? '内置' : '导入'}`;
    } else {
      frame.innerHTML = '<div class="sd-preview-empty">无法生成预览</div>';
      $('sd-info').textContent = `${s.name || ''} · 无法生成预览（皮肤包底图读取失败）`;
    }
  }

  function selectItem(i) {
    listEl.querySelectorAll('.sd-skin-item').forEach((x) => x.classList.remove('selected'));
    const it = listEl.querySelector(`.sd-skin-item[data-i="${i}"]`);
    if (it) it.classList.add('selected');
    picked = entries[i].id;
  }

  async function renderList() {
    const list = await window.tt.skinList();
    entries = [{ id: '__classic__', name: '经典皮肤（默认）', fileName: '内置', source: 'builtin', classic: true }, ...list];
    const ctx = await window.tt.dialogContext();
    picked = (ctx && ctx.skinId) || '__classic__';
    if (!entries.some((s) => s.id === picked)) picked = '__classic__';
    listEl.innerHTML = entries.map((s, i) => `
      <div class="sd-skin-item ${s.id === picked ? 'selected' : ''}" data-i="${i}">
        <div class="thumb-mini" ${s.thumb ? `style="background-image:url(${s.thumb})"` : ''}></div>
        <span class="si-name">${esc(s.name)}</span>
        ${s.source === 'imported' ? '<span class="si-badge">导入</span>' : ''}
      </div>`).join('');
    listEl.querySelectorAll('.sd-skin-item').forEach((it) => it.addEventListener('click', async () => {
      listEl.querySelectorAll('.sd-skin-item').forEach((x) => x.classList.remove('selected'));
      it.classList.add('selected');
      picked = entries[+it.dataset.i].id;
      await preview(entries[+it.dataset.i]);
    }));
    const cur = entries.find((s) => s.id === picked) || entries[0];
    await preview(cur);
  }

  $('sd-close').addEventListener('click', close);
  $('sd-cancel').addEventListener('click', close);
  $('sd-ok').addEventListener('click', () => window.tt.dialogPick(picked));
  $('sd-import').addEventListener('click', async () => {
    const btn = $('sd-import');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const r = await window.tt.skinImport();
      if (!r || r.canceled) return;
      await renderList();
      const failed = r.failed || [];
      if (r.count) {
        // 新皮肤排在列表最底部（内置 12 款之后），不滚过去用户会以为"导入完什么都没发生"
        const bases = new Set((r.imported || []).map((x) => x.base));
        const hits = [];
        entries.forEach((s, i) => { if (s.source === 'imported' && bases.has(s.fileName)) hits.push(i); });
        if (hits.length) {
          selectItem(hits[0]);
          await preview(entries[hits[0]]);
          hits.forEach((i) => {
            const it = listEl.querySelector(`.sd-skin-item[data-i="${i}"]`);
            if (!it) return;
            it.classList.remove('just-imported');
            void it.offsetWidth;      // 重启动画
            it.classList.add('just-imported');
          });
          const first = listEl.querySelector(`.sd-skin-item[data-i="${hits[0]}"]`);
          // 导入项追加在列表末尾，直接滚到底，保证同批导入的每一款都在视野里
          listEl.scrollTop = listEl.scrollHeight;
          if (first && hits.length === 1) first.scrollIntoView({ block: 'nearest' });
        }
        const names = (r.imported || []).map((x) => x.name || x.base).join('、');
        $('sd-info').textContent = `已导入 ${r.count} 款皮肤：${names}` + (failed.length ? `；${failed.length} 个文件未能导入` : '');
      } else {
        $('sd-info').textContent = failed.length
          ? `未导入：${failed.map((f) => `${f.file}（${f.reason}）`).join('；')}`
          : '没有选择任何文件';
      }
    } catch (e) {
      $('sd-info').textContent = '导入失败：' + (e && e.message ? e.message : e);
    } finally {
      btn.disabled = false;
    }
  });

  renderList().catch(() => { $('sd-info').textContent = '皮肤列表读取失败'; });

  /* ---------- 环境混响音效：预设按钮 + 干湿比 ---------- */
  async function initSound() {
    const presets = window.SOUND_PRESETS || [];
    const chips = $('so-chips');
    // 老版本存档里没有这三个字段，读出来补默认值（主进程也会补，这里兜底防 undefined 显示）
    const D = { pitch: 1, surSpeed: 25, surDist: 5 };
    let cfg = (await window.tt.soundGet()) || { id: 'none', dry: 1, wet: 0 };
    ['pitch', 'surSpeed', 'surDist'].forEach((k) => { if (typeof cfg[k] !== 'number') cfg[k] = D[k]; });
    if (typeof cfg.surOn !== 'boolean') cfg.surOn = false;

    const pct = (v) => Math.round((Number(v) || 0) * 100) + '%';
    const times = (v) => (Math.round((Number(v) || 1) * 100) / 100).toFixed(2) + 'x';

    function render() {
      chips.innerHTML = presets.map((p) => `
        <button type="button" class="so-chip${cfg.id === p.id ? ' on' : ''}" data-id="${p.id}"
          title="${esc(p.desc || '')}">${esc(p.name)}</button>`).join('');
      const off = cfg.id === 'none';
      // 关闭混响时干湿比没有意义：置灰，避免"拖了却没反应"
      ['so-dry', 'so-wet'].forEach((id) => {
        const el = $(id);
        el.disabled = off;
        el.value = Math.round((Number(id === 'so-dry' ? cfg.dry : cfg.wet) || 0) * 100);
      });
      $('so-dry-val').textContent = pct(cfg.dry);
      $('so-wet-val').textContent = pct(cfg.wet);
      $('so-off').disabled = off;

      $('so-pitch').value = Math.round(cfg.pitch * 100);
      $('so-pitch-val').textContent = times(cfg.pitch);
      $('so-pitch-reset').disabled = Math.abs(cfg.pitch - 1) < 0.005;

      $('so-sur').checked = !!cfg.surOn;
      $('so-spd').value = cfg.surSpeed;
      $('so-dist').value = cfg.surDist;
      $('so-spd-val').textContent = cfg.surSpeed;
      $('so-dist-val').textContent = cfg.surDist;
      // 关着的时候这两条也允许调：先调好再开，比"开了才准调"顺手
      $('so-spd').closest('.so-ctl').classList.toggle('dim', !cfg.surOn);
      $('so-dist').closest('.so-ctl').classList.toggle('dim', !cfg.surOn);

      const cur = presets.find((p) => p.id === cfg.id) || presets[0];
      const extra = [];
      if (Math.abs(cfg.pitch - 1) > 0.005) extra.push(`移调 ${times(cfg.pitch)}`);
      if (cfg.surOn) extra.push(`3D 环绕 ${cfg.surSpeed}/${cfg.surDist}`);
      const tail = extra.length ? ` · ${extra.join(' · ')}` : '';
      $('so-cur').textContent = (off ? '当前：关闭（直通，不做任何空间处理）'
        : `当前：${cur.name} · ${cur.desc || ''}`) + tail;
    }
    async function apply(patch) {
      cfg = (await window.tt.soundSet(patch)) || cfg;
      render();
    }

    chips.addEventListener('click', (e) => {
      const b = e.target.closest('.so-chip');
      if (b && b.dataset.id !== cfg.id) apply({ id: b.dataset.id });
    });
    $('so-off').addEventListener('click', () => apply({ id: 'none' }));
    $('so-close').addEventListener('click', close);

    // 滑块：即时更新数值文字，落盘做 120ms 合并，避免拖动时狂写文件
    const bind = (id, key, toVal, fmt) => {
      let timer = 0;
      $(id).addEventListener('input', (e) => {
        const v = toVal(+e.target.value);
        cfg[key] = v;
        const out = fmt === 'pct' ? pct(v) : fmt === 'x' ? times(v) : String(v);
        $(id + '-val').textContent = out;
        clearTimeout(timer); timer = setTimeout(() => apply({ [key]: v }), 120);
      });
    };
    bind('so-dry', 'dry', (n) => n / 100, 'pct');
    bind('so-wet', 'wet', (n) => n / 100, 'pct');
    bind('so-pitch', 'pitch', (n) => n / 100, 'x');
    bind('so-spd', 'surSpeed', (n) => n, 'raw');
    bind('so-dist', 'surDist', (n) => n, 'raw');

    $('so-pitch-reset').addEventListener('click', () => apply({ pitch: 1 }));
    $('so-sur').addEventListener('change', (e) => apply({ surOn: e.target.checked }));
    $('so-sur-reset').addEventListener('click', () => apply({ surSpeed: D.surSpeed, surDist: D.surDist }));

    render();
  }

  /* ==================== 在线歌词候选窗 ====================
     三个源的搜索结果合并展示，点一条先验词、再有词才关窗（取词与落盘在主进程，
     应用歌词在主窗 —— 这个窗只负责"选哪一条"）。 */
  async function initLrcPicker() {
    // 注意：这些常量必须留在函数体内。放到 IIFE 顶层会踩 TDZ ——
    // 本函数在 IIFE 开头就被调用，而顶层 const 还没执行到。
    const SRC_LABEL = { netease: '网易云', kuwo: '酷我', lrclib: 'lrclib' };
    const fmtDur = (sec) => {
      const v = Math.round(Number(sec) || 0);
      if (!v) return '--:--';
      return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
    };
    const ctx = await window.tt.dialogContext();
    const req = (ctx && ctx.lrcReq) || {};
    const list = $('lrc-list');
    const qEl = $('lrc-q');
    const stEl = $('lrc-status');
    const close = () => window.tt.dialogClose();
    $('lrc-close').addEventListener('click', close);
    $('lrc-cancel').addEventListener('click', close);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

    const run = async () => {
      list.innerHTML = '<div class="lrc-tip">正在搜索网易云音乐 / 酷我音乐 / lrclib…</div>';
      stEl.textContent = '搜索中';
      let res = null;
      try {
        res = await window.tt.lrcOnline({ path: req.path, title: req.title, artist: req.artist, duration: req.duration });
      } catch (_e) { res = null; }
      const q = (res && res.query) || {};
      qEl.textContent = `匹配「${q.title || req.title || '?'}${q.artist ? ' - ' + q.artist : ''}」${q.duration ? ' · ' + fmtDur(q.duration) : ''}`;
      const hits = (res && res.hits) || [];
      if (!hits.length) {
        list.innerHTML = '<div class="lrc-tip">三个源都没有搜到。可以试试「手动选择歌词文件」，或检查文件名是否为「歌名 - 歌手」。</div>';
        stEl.textContent = '0 条结果';
        return;
      }
      stEl.textContent = `${hits.length} 条结果 · 点一条即应用`;
      list.innerHTML = hits.map((h, i) => `
        <div class="lrc-item" data-i="${i}">
          <div class="lrc-name">${esc(h.title)}<span class="lrc-artist">${esc(h.artist || '未知歌手')}</span></div>
          <div class="lrc-meta">
            <span class="lrc-src s-${esc(h.source)}">${esc(SRC_LABEL[h.source] || h.source)}</span>
            <span>${fmtDur(h.duration)}</span>
            ${h.synced ? '<span class="lrc-ok">同步</span>' : '<span class="lrc-nosync">无时间轴</span>'}
            <span class="lrc-score">匹配度 ${Number(h.score).toFixed(1)}</span>
          </div>
        </div>`).join('');
      list.querySelectorAll('.lrc-item').forEach((el) => {
        el.addEventListener('click', async () => {
          const h = hits[+el.dataset.i];
          if (!h || el.classList.contains('busy')) return;
          // 先取词再关窗：酷我里"有条目但没歌词"（纯音乐、冷门英文歌）不少，
          // 直接关窗会让用户白点一次，还得重开候选窗。
          el.classList.add('busy');
          stEl.textContent = '正在取歌词…';
          let got = null;
          try { got = await window.tt.lrcOnlineGet({ ...h, path: req.path }); } catch (_e) { got = null; }
          el.classList.remove('busy');
          if (!got || !got.ok) {
            el.classList.add('off');
            stEl.textContent = '这条没有歌词内容，换一条试试';
            return;
          }
          el.classList.add('on');
          stEl.textContent = '已应用';
          window.tt.lrcUse({ ...h, path: req.path });
          setTimeout(close, 140);
        });
      });
    };
    $('lrc-research').addEventListener('click', run);
    await run();
  }
})();
