process.stdout.on('error', () => {});

/* 五种波形 + 音效窗 截图（用于目检：去掉 shadowBlur / 分档 LED 后画面是否还好看） */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');

const OUT = '/tmp/waveshot';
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
  await sleep(1500);

  for (const m of ['bars', 'scope', 'leds', 'ripple', 'stars']) {
    await js(`window.TTActions.setWave(${JSON.stringify(m)}, true); 1`);
    await sleep(1500);
    const img = await w.capturePage();
    fs.writeFileSync(`/tmp/waveshot/${m}.png`, img.toPNG());
    console.log('shot', m, JSON.stringify(await js('window.__TTWAVE__()')).slice(0, 160));
  }

  await js('window.tt.dialogOpen("sound"); 1');
  await sleep(1600);
  const dlg = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=dialog'));
  if (dlg) fs.writeFileSync('/tmp/waveshot/sound.png', (await dlg.capturePage()).toPNG());
  console.log('done');
  app.exit(0);
}).catch((e) => { console.log('FATAL', e); app.exit(2); });
