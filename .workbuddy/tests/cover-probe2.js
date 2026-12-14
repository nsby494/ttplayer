process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/coverprobe2';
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
  await sleep(800);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('window.TTActions.addFiles(["/tmp/tt-audio/稻香 - 周杰伦.wav"]); 1');
  await sleep(1500);
  console.log('now playing', JSON.stringify(await js('({t:document.getElementById("title")&&document.getElementById("title").textContent})')));
  console.log('cover state', JSON.stringify(await js('window.__TTCOVER__ && window.__TTCOVER__()')));
  await sleep(3000);
  console.log('cover state +3s', JSON.stringify(await js('window.__TTCOVER__ && window.__TTCOVER__()')));
  console.log('item', JSON.stringify(await js('JSON.stringify(window.__TTSTATE__ && window.__TTSTATE__().playlist[0])')));
  console.log('coverGet', JSON.stringify(await js('window.tt.coverGet().then(v=>({t:v.title,a:v.artist,src:v.source,len:(v.url||"").length}))')));
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1600);
  const lw = find('win=lyric');
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  console.log('disc', JSON.stringify(await ljs('window.__TTDISC__()')));
  console.log('cache', fs.existsSync(OUT + '/covers') ? fs.readdirSync(OUT + '/covers').length : 0);
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
