process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/liuxiaole2';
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
const CASES = [
  { path: '/Users/dell_3390/Music/大风在刮大雪在下(合唱团版) - 六小乐.flac', dur: 200 },
  { path: '/Users/dell_3390/Music/大风在刮大雪在下（别在这个冬把我丢下） - 六小乐.flac', dur: 200 },
];
app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) { w = find('win=main'); if (w) break; await sleep(300); }
  await sleep(900);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  for (const c of CASES) {
    console.log('=== FILE', c.path.split('/').pop(), 'dur', c.dur);
    const r = await js(`window.tt.lrcOnline({ path: ${JSON.stringify(c.path)}, duration: ${c.dur} })`);
    console.log('QUERY', JSON.stringify(r.query), 'hits', (r.hits || []).length);
    for (const h of (r.hits || [])) {
      console.log('  HIT', String(h.score).padEnd(5), h.source.padEnd(7), h.duration + 's', '|', h.title, '-', h.artist);
    }
  }
  for (const q of [
    { title: '大风在刮大雪在下', artist: '六小乐' },
    { title: '大风在刮大雪在下(合唱团版)', artist: '六小乐' },
    { title: '大风在刮大雪在下（别在这个冬把我丢下）', artist: '六小乐' },
  ]) {
    const r = await js(`window.tt.coverFetch(${JSON.stringify(q)}).then(v => ({ src: v.source, album: v.album, len: (v.url||'').length }))`);
    console.log('COVER', q.title, '→', JSON.stringify(r));
  }
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
