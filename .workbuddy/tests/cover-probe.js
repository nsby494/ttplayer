process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/coverprobe';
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
  console.log('api keys', JSON.stringify(await js('Object.keys(window.tt).filter(k=>/cover/i.test(k))')));
  for (const q of [
    { title: '稻香', artist: '周杰伦' },
    { title: '稻香(搞笑版)', artist: '周杰伦' },
    { title: '晴天', artist: '周杰伦' },
    { title: '一剪梅', artist: '费玉清' },
  ]) {
    const t0 = Date.now();
    const r = await js(`window.tt.coverFetch(${JSON.stringify(q)}).then(v=>({src:v.source,len:(v.url||'').length,host:(v.url||'').slice(0,40)}))`);
    console.log(q.title, JSON.stringify(r), Date.now() - t0 + 'ms');
  }
  const files = fs.existsSync(OUT + '/covers') ? fs.readdirSync(OUT + '/covers') : [];
  console.log('cache files', files.length);
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
