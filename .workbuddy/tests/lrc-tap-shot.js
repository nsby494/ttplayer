process.stdout.on('error', () => {});
/* 截图：估算配轴后歌词跟随播放 + 打轴模式 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/flactap3';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

require('../../main.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) {
    w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=main'));
    if (w) break;
    await sleep(300);
  }
  await sleep(700);
  const js = (c) => w.webContents.executeJavaScript(c);
  await js(`window.tt.panel('lyric', true); 1`);
  await sleep(1000);
  const lw = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=lyric'));
  await lw.setSize(322, 330);
  await sleep(300);
  const ljs = (c) => lw.webContents.executeJavaScript(c);

  const f = '/Users/dell_3390/Downloads/抖抖 - 五百年桑田沧海(国庆版).flac';
  await js(`window.TTActions.addFiles([${JSON.stringify(f)}]); 1`);
  await sleep(1600);
  if (await js(`document.getElementById('audio').paused`)) await js(`window.TTActions.play(); 1`);
  await js(`document.getElementById('audio').currentTime = 40; 1`);   // 第 9 行附近
  await sleep(1200);
  fs.writeFileSync('/tmp/flactap3/shot-follow.png', (await lw.webContents.capturePage()).toPNG());

  // 打轴模式：锁两行
  await js(`window.TTActions.toggleTap(); 1`);
  await sleep(300);
  await js(`document.getElementById('audio').currentTime = 52; 1`);
  await sleep(400);
  await ljs(`document.querySelectorAll('#lyric-view .lyric-line')[9].click()`);
  await sleep(400);
  await js(`document.getElementById('audio').currentTime = 58; 1`);
  await sleep(400);
  await ljs(`document.querySelectorAll('#lyric-view .lyric-line')[10].click()`);
  await sleep(600);
  fs.writeFileSync('/tmp/flactap3/shot-tap.png', (await lw.webContents.capturePage()).toPNG());

  console.log('[TEST] shots ok', await js(`JSON.stringify({idx:window.__TTLRC__().idx, est:window.__TTLRC__().estimated, tap:window.__TTLRC__().tap})`));
  app.exit(0);
});
