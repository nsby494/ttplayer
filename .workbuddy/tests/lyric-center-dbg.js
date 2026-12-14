process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/lrcdbg';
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
  await js('window.TTActions.addFiles(["/tmp/tt-audio/long60.wav"]); 1');
  await sleep(1400);
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1500);
  const lw = find('win=lyric');
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0; a.play(); return 1; })()');
  await sleep(5200);
  console.log('DBG', JSON.stringify(await ljs(`(() => {
    const v = document.getElementById('lyric-view');
    const act = v.querySelector('.lyric-line.active');
    const vr = v.getBoundingClientRect(), ar = act.getBoundingClientRect();
    const d = v.querySelector('.lrc-disc').getBoundingClientRect();
    const cs = getComputedStyle(v);
    const b4 = getComputedStyle(v, '::before');
    return {
      cls: v.className, padVar: cs.getPropertyValue('--lrc-pad'), ph: b4.height, pdisp: b4.display,
      st: v.scrollTop, sh: v.scrollHeight, ch: v.clientHeight, vtop: vr.top, vh: vr.height,
      atop: ar.top, ah: ar.height, abot: ar.bottom,
      actTopRel: ar.top - vr.top, actMidRel: ar.top + ar.height/2 - vr.top,
      discTop: d.top - vr.top, discMidRel: d.top + d.height/2 - vr.top, discH: d.height,
      lh: getComputedStyle(act).lineHeight, fs: getComputedStyle(act).fontSize,
      lines: v.querySelectorAll('.lyric-line').length,
    };
  })()`)));
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
