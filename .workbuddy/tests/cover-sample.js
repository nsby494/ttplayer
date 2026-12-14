process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/coversample';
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
  const dir = '/Users/dell_3390/Music';
  const all = fs.readdirSync(dir).filter((f) => /\.(mp3|flac|wav|m4a)$/i.test(f)).sort();
  const step = Math.max(1, Math.floor(all.length / 26));
  const pick = [];
  for (let i = 0; i < all.length && pick.length < 26; i += step) pick.push(all[i]);
  let miss = 0;
  for (const f of pick) {
    const base = f.replace(/\.[^.]+$/, '');
    const m = base.match(/^\s*(.+?)\s*[-–—]\s*(.+?)\s*$/);
    const title = m ? m[1] : base, artist = m ? m[2] : '';
    const t0 = Date.now();
    const r = await js(`window.tt.coverFetch(${JSON.stringify({ title, artist })}).then(v => ({ src: v.source, album: v.album, len: (v.url||'').length }))`);
    if (!r || !r.len) miss++;
    console.log((r && r.len ? 'OK  ' : 'MISS'), (Date.now() - t0 + 'ms').padEnd(7), f, '→', JSON.stringify(r));
  }
  console.log('TOTAL', pick.length, 'MISS', miss);
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
