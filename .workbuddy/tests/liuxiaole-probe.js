process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/liuxiaole';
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
  for (const f of FILES) {
    console.log('=== FILE', f.split('/').pop());
    const t0 = Date.now();
    const r = await js(`window.tt.lrcOnline({ path: ${JSON.stringify(f)}, duration: 0 })`);
    console.log('QUERY', JSON.stringify(r.query), 'hits', (r.hits || []).length, Date.now() - t0 + 'ms');
    for (const h of (r.hits || []).slice(0, 8)) {
      console.log('  HIT', h.source, h.score, h.synced, h.duration + 's', '|', h.title, '-', h.artist, '|', h.album);
    }
    const title = f.split('/').pop().replace(/\.flac$/, '').split(' - ')[0];
    const artist = '六小乐';
    const c = await js(`window.tt.coverFetch(${JSON.stringify({ title, artist })}).then(v => ({ src: v.source, album: v.album, len: (v.url||'').length, prefix: (v.url||'').slice(0,32) }))`);
    console.log('  COVER', JSON.stringify(c));
  }
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
