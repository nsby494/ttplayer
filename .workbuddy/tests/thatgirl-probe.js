process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/thatgirl';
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
const P = '/Users/dell_3390/Music/That Girl - Olly Murs.mp3';
app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) { w = find('win=main'); if (w) break; await sleep(300); }
  await sleep(900);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  const r = await js(`window.tt.lrcOnline({ path: ${JSON.stringify(P)}, duration: 177 })`);
  for (const h of (r.hits || []).filter((x) => x.source === 'kuwo')) {
    const req = JSON.stringify({ ...h, path: P });
    const g = await js(`window.tt.lrcOnlineGet(${req}).then(v => ({ ok: v.ok, len: (v.text || '').length, head: (v.text || '').slice(0, 36), reason: v.reason }))`);
    console.log(String(h.score).padEnd(5), h.duration + 's', '|', h.title, '-', h.artist, '=>', JSON.stringify(g));
  }
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
