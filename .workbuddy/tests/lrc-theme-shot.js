process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/lrcshot';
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
  await js('window.TTActions.addFiles(["/tmp/tt-audio/beat120.wav"]); 1');
  await sleep(1200);
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 9.5; a.play(); return 1; })()');
  await sleep(1200);
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1600);
  const lw = find('win=lyric');
  console.log('lyric win', !!lw, JSON.stringify(await js('({lines: window.__TTLRC__().count, idx: window.__TTLRC__().idx})')));
  for (const id of ['night', 'midnight', 'paper', 'ink', 'bamboo', 'neon']) {
    await js(`window.TTActions.setLyricTheme(${JSON.stringify(id)}, true); 1`);
    await sleep(700);
    if (lw) fs.writeFileSync(`${OUT}/lrc-${id}.png`, (await lw.capturePage()).toPNG());
  }
  console.log('done');
  app.exit(0);
}).catch((e) => { console.log('FATAL', e); app.exit(2); });
