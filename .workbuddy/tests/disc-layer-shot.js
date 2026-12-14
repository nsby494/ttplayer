process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/lrclayer';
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
  await js('window.TTActions.addFiles(["/tmp/lyrdemo/晴天 - 周杰伦.wav"]); 1');
  await sleep(1400);
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1500);
  const lw = find('win=lyric');
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0; a.play(); return 1; })()');
  await sleep(2500);
  fs.writeFileSync(`${OUT}/dark.png`, (await lw.capturePage()).toPNG());
  for (const id of ['paper', 'ink']) {
    await js(`window.TTActions.setLyricTheme(${JSON.stringify(id)}, true); 1`);
    await sleep(900);
    fs.writeFileSync(`${OUT}/${id}.png`, (await lw.capturePage()).toPNG());
    console.log('TH', id, JSON.stringify(await ljs(`(() => { const d=document.querySelector('.lrc-disc'); const a=document.querySelector('.lrc-arm'); const cs=getComputedStyle(d); return d ? [cs.getPropertyValue('--disc-a').trim(), getComputedStyle(a).opacity, getComputedStyle(d.querySelector('.lrc-disc-plate')).opacity] : null; })()`)));
  }
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
