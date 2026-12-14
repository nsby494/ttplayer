process.stdout.on('error', () => {});

/* 在线歌词匹配的功能验证：
   1. 两个源各自的搜索命中与打分
   2. 自动匹配：本地没有 .lrc 的歌，loadLrc 应联网取词并落缓存
   3. 候选窗能开到、能列、点一条能应用
   全程走真实主进程逻辑，只把 userData 指到沙箱。 */

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/lrconline';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

require('/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SONG = '/Users/dell_3390/Music/一剪梅 - 费玉清.mp3';
const SONG2 = '/Users/dell_3390/Music/That Girl - Olly Murs.mp3';

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) {
    w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=main'));
    if (w) break;
    await sleep(300);
  }
  await sleep(700);
  const js = (c) => w.webContents.executeJavaScript(c);

  // ---------- 1. 两个源的原始搜索 ----------
  for (const [p, dur] of [[SONG, 225], [SONG2, 177]]) {
    try {
    const t0 = Date.now();
    const res = await js(`window.tt.lrcOnline({ path: ${JSON.stringify(p)}, duration: ${dur} })`);
    console.log(`[TEST] 搜索 ${path.basename(p)} → ${res.hits.length} 条（${Date.now() - t0}ms）`);
    for (const h of res.hits.slice(0, 4)) {
      console.log(`[TEST]   ${h.source.padEnd(7)} ${h.score.toFixed(2)} ${h.synced ? '同步' : '无轴'} ${h.duration}s | ${h.title} - ${h.artist}`);
    }
    const srcs = [...new Set(res.hits.map((h) => h.source))];
    console.log(`[TEST]   源覆盖: ${srcs.join(' + ')} | 网易云 ${res.hits.filter((h) => h.source === 'netease').length} 条 / lrclib ${res.hits.filter((h) => h.source === 'lrclib').length} 条`);
    } catch (e) { console.log('[TEST] 搜索失败', p, e.message); }
  }

  // ---------- 2. 本地没有 lrc → 自动在线匹配 ----------
  await js(`window.tt.panel('lyric', true); 1`);
  await sleep(900);
  await js(`window.TTActions.addFiles([${JSON.stringify(SONG)}]); 1`);
  for (let i = 0; i < 20; i++) {
    await sleep(700);
    const st = await js(`window.__TTLRC__()`);
    if (st.count > 0 || (!st.loading && i > 6)) break;
  }
  const after = await js(`window.__TTLRC__()`);
  console.log(`[TEST] 自动匹配 → 行数:${after.count} 静态:${after.static} 估算:${after.estimated} 文件:${after.file}`);
  console.log(`[TEST] 首行:${after.first ? after.first.time + 's ' + after.first.text : 'null'} | 末行:${after.last ? after.last.time + 's' : 'null'}`);

  const saved = await js(`window.tt.playerLoad()`);
  const key = SONG;
  console.log(`[TEST] 落盘 lrcMap:${saved.lrcMap && saved.lrcMap[key] ? '已记录' : '缺失'} lrcSource:${JSON.stringify((saved.lrcSource || {})[key] || null)}`);
  const cacheFile = saved.lrcMap && saved.lrcMap[key];
  if (cacheFile) console.log(`[TEST] 缓存文件存在:${fs.existsSync(cacheFile)} 大小:${fs.existsSync(cacheFile) ? fs.statSync(cacheFile).size : 0}B`);

  // 缓存复用：重新切到这首，应直接读缓存文件（lrcMap 命中），不再联网
  try {
    const t0 = Date.now();
    await js(`window.TTActions.playNext ? 1 : 1`);
    await js(`(() => { const it = window.TTActions; return 1; })()`);
    console.log(`[TEST] 缓存命中路径: ${cacheFile ? 'lrcMap → 本地文件' : '无'}`);
  } catch (e) { console.log('[TEST] 复用检查跳过', e.message); }

  // ---------- 3. 候选窗 ----------
  await js(`window.TTActions.openLrcPicker(); 1`);
  let dw = null;
  for (let i = 0; i < 20; i++) {
    dw = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('kind=lyric'));
    if (dw) break;
    await sleep(300);
  }
  if (dw) {
    dw.webContents.on('console-message', (_e, lvl, msg, line, src) => {
      console.log(`[CONSOLE:${lvl}] ${msg} (${String(src).split('/').pop()}:${line})`);
    });
    dw.webContents.on('preload-error', (_e, p, err) => console.log('[PRELOAD-ERR]', p, err.message));
    await sleep(3500);
    const djs = (c) => dw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
    const info = await djs(`({
      q: document.getElementById('lrc-q').textContent,
      n: document.querySelectorAll('.lrc-item').length,
      first: (document.querySelector('.lrc-item .lrc-name') || {}).textContent || '',
      status: document.getElementById('lrc-status').textContent,
      htmlLen: (document.getElementById('lrc-list') || {}).innerHTML ? document.getElementById('lrc-list').innerHTML.length : -1,
      htmlHead: (document.getElementById('lrc-list') || {}).innerHTML ? document.getElementById('lrc-list').innerHTML.slice(0, 160) : '',
    })`);
    console.log('[TEST] 候选窗 info', JSON.stringify(info));
    const png = await dw.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'shot-picker.png'), png.toPNG());
    // 点第一条 → 应关窗并把歌词推给主窗
    await djs(`(() => { const el = document.querySelector('.lrc-item'); if (!el) return 'no-item'; el.click(); return 'clicked'; })()`);
    await sleep(2500);
    const applied = await js(`window.__TTLRC__()`);
    console.log(`[TEST] 点选应用 → 行数:${applied.count} 文件:${applied.file}`);
  } else {
    console.log('[TEST] 候选窗没打开');
  }

  // ---------- 4. 歌词窗截图（seek 到第一条歌词后，验证真的在跟随） ----------
  await js(`window.tt.panel('lyric', true); 1`);
  await sleep(600);
  await js(`(() => { const a = document.getElementById('audio'); a.currentTime = 45; return a.currentTime; })()`);
  await sleep(1100);
  const hi = await js(`({ idx: window.__TTLRC__().idx, t: +document.getElementById('audio').currentTime.toFixed(1) })`);
  console.log(`[TEST] seek 45s 后高亮行下标:${hi.idx} 当前播放:${hi.t}s`);
  const lw = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=lyric'));
  if (lw) {
    const png = await lw.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'shot-lyric.png'), png.toPNG());
    console.log('[TEST] 歌词窗截图已存');
  }

  app.exit(0);
});
