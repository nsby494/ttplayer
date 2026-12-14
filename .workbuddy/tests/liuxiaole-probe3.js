process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/liuxiaole3';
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
  { path: '/Users/dell_3390/Music/大风在刮大雪在下(合唱团版) - 六小乐.flac', dur: 200.03 },
  { path: '/Users/dell_3390/Music/大风在刮大雪在下（别在这个冬把我丢下） - 六小乐.flac', dur: 204.28 },
];
app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) { w = find('win=main'); if (w) break; await sleep(300); }
  await sleep(900);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  for (const c of CASES) {
    console.log('=== FILE', c.path.split('/').pop(), 'dur', c.dur);
    const r = await js(`window.tt.lrcOnline({ path: ${JSON.stringify(c.path)}, duration: ${c.dur} })`);
    const hits = r.hits || [];
    for (const h of hits.filter((x) => x.score >= 1.1).slice(0, 8)) {
      const got = await js(`window.tt.lrcOnlineGet(${JSON.stringify({ ...h, path: c.path })}).then(g => ({ ok: g.ok, reason: g.reason, len: (g.text||'').length, head: (g.text||'').slice(0,40) }))`);
      console.log('  TRY', String(h.score).padEnd(5), h.source.padEnd(7), h.duration + 's', h.id, '|', h.title, '-', h.artist, '=>', JSON.stringify(got));
    }
  }
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
