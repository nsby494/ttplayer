process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/waveshot3';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
require('/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23/main.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BEAT = '/tmp/tt-audio/beat120.wav';
app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) {
    w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=main'));
    if (w) break;
    await sleep(300);
  }
  await sleep(900);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js(`window.TTActions.addFiles([${JSON.stringify(BEAT)}]); 1`);
  await sleep(1200);
  await js('window.TTActions.setMode(1); 1');
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0; a.play(); return 1; })()');
  await sleep(1600);
  const cost = {};
  for (const m of ['bars', 'scope', 'leds', 'ripple', 'stars']) {
    await js(`window.TTActions.setWave(${JSON.stringify(m)}, true); 1`);
    await sleep(2400);
    const st = await js('window.__TTWAVE__()');
    cost[m] = st.cost;
    fs.writeFileSync(`${OUT}/${m}.png`, (await w.capturePage()).toPNG());
  }
  fs.writeFileSync('/tmp/waveshot3/cost.json', JSON.stringify(cost));
  await js('window.tt.dialogOpen("sound"); 1');
  await sleep(2500);
  const dlg = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=dialog'));
  if (dlg) {
    await sleep(600);
    fs.writeFileSync(`${OUT}/sound.png`, (await dlg.capturePage()).toPNG());
  }
  console.log('cost', JSON.stringify(cost));
  app.exit(0);
}).catch((e) => { console.log('FATAL', e); app.exit(2); });
