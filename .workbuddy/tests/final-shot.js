process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/finalshot';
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
const FILES = [
  '/Users/dell_3390/Music/大风在刮大雪在下(合唱团版) - 六小乐.flac',
  '/Users/dell_3390/Music/大风在刮大雪在下（别在这个冬把我丢下） - 六小乐.flac',
  '/tmp/lyrdemo/未收录测试曲目zzz - 无名氏.wav',
];
app.whenReady().then(async () => {
  fs.copyFileSync('/tmp/lyrdemo/晴天 - 周杰伦.wav', FILES[2]);
  fs.writeFileSync(FILES[2].replace(/\.wav$/, '.lrc'), ['[00:00.00]这是一首没有封面的歌', '[00:02.00]唱片中心换成默认封面', '[00:04.00]怀旧精典 致敬千千静听', '[00:06.00]两行烫金 老唱片厂牌', '[00:08.00]哪怕匹配不到 也有体面占位'].join('\n'));
  let w = null;
  for (let i = 0; i < 40; i++) { w = find('win=main'); if (w) break; await sleep(300); }
  await sleep(900);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js(`window.tt.panel('lyric', true); 1`);
  await sleep(1200);
  const lw = find('win=lyric');
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  const sz = lw.getContentSize();
  lw.setContentSize(sz[0] + 150, sz[1] + 110);
  await sleep(700);
  await js(`window.TTActions.addFiles(${JSON.stringify(FILES)}); 1`);
  await sleep(1200);
  for (let i = 0; i < 3; i++) {
    await js(`window.TTActions.playAt(${i}); 1`);
    let st = null, cv = null;
    for (let k = 0; k < 24; k++) {
      await sleep(700);
      st = await js(`window.__TTLRC__()`);
      cv = await js(`window.tt.coverGet()`);
      const coverDone = cv && (cv.source !== 'pending');
      if ((i === 2 || (st && st.count > 0)) && coverDone) break;
    }
    await js(`(() => { const a = document.getElementById('audio'); a.currentTime = ${i === 0 ? 52 : i === 1 ? 62 : 4.3}; a.play(); return 1; })()`);
    await sleep(2200);
    const d = await ljs('window.__TTDISC__()');
    console.log('SHOT', i, JSON.stringify({ file: st && st.file, count: st && st.count, cover: cv && cv.source, coverLen: cv && (cv.url || '').length, album: cv && cv.album, active: d && d.active && d.active.text, dx: d && d.active && d.active.dx, dy: d && d.active && d.active.dy }));
    fs.writeFileSync(`${OUT}/s${i}.png`, (await lw.capturePage()).toPNG());
  }
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
