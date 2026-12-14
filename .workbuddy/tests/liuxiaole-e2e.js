process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/liuxiaole-e2e';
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
];
app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) { w = find('win=main'); if (w) break; await sleep(300); }
  await sleep(900);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js(`window.tt.panel('lyric', true); 1`);
  await sleep(1200);
  const lw = find('win=lyric');
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js(`window.TTActions.addFiles(${JSON.stringify(FILES)}); 1`);
  for (let i = 0; i < 2; i++) {
    await js(`window.TTActions.playAt(${i}); 1`);
    for (let k = 0; k < 16; k++) {
      await sleep(800);
      const st = await js(`window.__TTLRC__()`);
      const cv = await js(`window.tt.coverGet()`);
      if ((st.lines > 0 && cv && cv.source && cv.source !== 'pending') || k === 15) {
        console.log('IDX', i, 'lines', JSON.stringify(st).slice(0, 200));
        console.log('  COVER', JSON.stringify({ src: cv.source, album: cv.album, len: (cv.url || '').length }));
        console.log('  DISC', JSON.stringify(await ljs(`window.__TTDISC__()`)).slice(0, 400));
        break;
      }
    }
  }
  fs.writeFileSync(`${OUT}/lyric.png`, (await lw.capturePage()).toPNG());
  const mw = find('win=main');
  fs.writeFileSync(`${OUT}/main.png`, (await mw.capturePage()).toPNG());
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
