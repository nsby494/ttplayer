process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/lrcjitter';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
require('/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23/main.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes(kw));

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) { w = find('win=main'); if (w) break; await sleep(300); }
  await sleep(900);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('window.TTActions.addFiles(["/tmp/tt-audio/long60.wav"]); 1');
  await sleep(1200);
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1800);
  const lw = find('win=lyric');
  if (!lw) { console.log('FATAL no lyric window'); app.exit(2); return; }
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));

  // 采集器：每 80ms 记一次容器 / 文档 / 窗口位置，以及当前行相对容器的位置
  await ljs(`(() => {
    window.__J = [];
    const v = document.getElementById('lyric-view');
    const t0 = performance.now();
    const tick = () => {
      const act = v.querySelector('.lyric-line.active');
      const vr = v.getBoundingClientRect();
      window.__J.push([
        Math.round(performance.now() - t0),
        Math.round(v.scrollTop),
        Math.round((document.scrollingElement || document.documentElement).scrollTop),
        Math.round(document.body.scrollHeight),
        Math.round(window.innerHeight),
        act ? Math.round(act.getBoundingClientRect().top - vr.top) : -1,
        v.querySelectorAll('.lyric-line').length,
      ]);
      if (performance.now() - t0 < 12000) setTimeout(tick, 80);
    };
    tick();
    return 1;
  })()`);

  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0; a.play(); return 1; })()');
  await sleep(12500);

  const rows = await ljs('window.__J');
  const b = lw.getBounds();
  console.log('bounds', JSON.stringify(b));
  let docMoves = 0, backJumps = 0, bigStep = 0, prev = null, prevIdx = null, lineFlips = 0, actPos = [];
  for (const r of rows) {
    const [t, st, ds, sh, ih, actTop, n] = r;
    if (ds !== 0) docMoves += 1;
    if (prev !== null && st < prev - 2) backJumps += 1;
    if (prev !== null && Math.abs(st - prev) > 90) bigStep += 1;
    if (prevIdx !== null && n !== prevIdx) lineFlips += 1;
    if (actTop > 0) actPos.push(actTop);
    prev = st; prevIdx = n;
  }
  console.log('samples', rows.length, 'docScrollMoves', docMoves, 'backJumps', backJumps, 'bigSteps', bigStep);
  console.log('scrollTop 序列:', rows.map((r) => r[1]).join(','));
  console.log('当前行相对容器 top:', actPos.join(','));
  const sh = rows[rows.length - 1][3], ih = rows[rows.length - 1][4];
  console.log('bodyScrollHeight', sh, 'innerHeight', ih, sh > ih ? '→ 文档可滚动（scrollIntoView 会牵动整窗）' : '→ 文档不可滚动');
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
