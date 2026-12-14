process.stdout.on('error', () => {});

/* 酷我源加入后的交付截图：
   ① 候选窗三源并列（酷我 标签可见）
   ② 应用一条酷我结果后，歌词窗在跟唱，来源标为酷我 */

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/lrckuwo-shot';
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

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) {
    w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=main'));
    if (w) break;
    await sleep(300);
  }
  await sleep(600);
  const js = (c) => w.webContents.executeJavaScript(c).catch(() => null);

  // 只留这首歌，避免列表里别的歌影响观感
  await js(`window.TTActions.addFiles([${JSON.stringify(SONG)}]); 1`);
  await sleep(2500);

  // ① 候选窗
  await js('window.TTActions.openLrcPicker(); 1');
  let dw = null;
  for (let i = 0; i < 25; i++) {
    dw = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('kind=lyric'));
    if (dw) break;
    await sleep(300);
  }
  if (!dw) { console.log('[SHOT] 候选窗没开到'); app.exit(1); return; }
  await sleep(4200);
  const djs = (c) => dw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  const info = await djs(`({
    n: document.querySelectorAll('.lrc-item').length,
    kuwo: [...document.querySelectorAll('.lrc-item')].filter((el) => (el.querySelector('.lrc-src') || {}).textContent === '酷我').length,
    status: document.getElementById('lrc-status').textContent,
  })`);
  console.log('[SHOT] 候选窗', JSON.stringify(info));
  fs.writeFileSync(path.join(OUT, 'picker.png'), (await dw.webContents.capturePage()).toPNG());

  // ② 点一条酷我结果（要真取到词才关窗）
  const clicked = await djs(`(async () => {
    const rows = [...document.querySelectorAll('.lrc-item')];
    const name = (r) => (r.querySelector('.lrc-name') || {}).textContent || '';
    const src = (r) => (r.querySelector('.lrc-src') || {}).textContent || '';
    const el = rows.find((r) => src(r) === '酷我' && !/[+＋]|纯音乐|伴奏|现场/.test(name(r)))
      || rows.find((r) => src(r) === '酷我') || rows[0];
    el.click();
    return (el.querySelector('.lrc-name') || {}).textContent;
  })()`);
  console.log('[SHOT] 点击', clicked);
  await sleep(1200);
  const title = await js('document.title');
  console.log('[SHOT] 主窗状态:', title);
  await sleep(1200);
  const st = await js('window.__TTLRC__()');
  console.log('[SHOT] 应用后', JSON.stringify({ count: st.count, src: st.lrcSrc, first: st.first && st.first.time }));

  // ③ 歌词窗跟唱
  await js('window.tt.panel("lyric", true); 1');
  await sleep(700);
  const t = await js(`(() => {
    const a = document.getElementById('audio');
    const L = window.__TTLRC__();
    a.currentTime = (typeof L.t8 === 'number' && L.t8 > 0) ? L.t8 + 0.3 : 30;
    return a.currentTime;
  })()`);
  await js('(() => { const a = document.getElementById("audio"); if (a.paused) a.play(); return 1; })()');
  await sleep(2200);
  const hi = await js('({ idx: window.__TTLRC__().idx, t: +document.getElementById("audio").currentTime.toFixed(1), t8: window.__TTLRC__().t8 })');
  console.log('[SHOT] 歌词窗高亮', JSON.stringify(hi), 'seek→', t);
  const lw = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=lyric'));
  if (lw) {
    fs.writeFileSync(path.join(OUT, 'lyric.png'), (await lw.webContents.capturePage()).toPNG());
    console.log('[SHOT] 歌词窗已截图');
  } else console.log('[SHOT] 歌词窗没开');
  app.exit(0);
});
