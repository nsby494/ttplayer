process.stdout.on('error', () => {});
/* 截图：默认皮肤下歌词窗显示静态歌词（用户的真实那份 [NaN:NaN.NaN] 文件） */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/lrctest2';
const UD = path.join(OUT, '_ud2');
fs.rmSync(UD, { recursive: true, force: true });
fs.mkdirSync(UD, { recursive: true });
process.env.TTPLAYER_USERDATA = UD;
app.setPath('userData', UD);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

require('../../main.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const find = (k) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=' + k));
  let w = null;
  for (let i = 0; i < 40; i++) { w = find('main'); if (w) break; await sleep(300); }
  await sleep(700);
  const js = (c) => w.webContents.executeJavaScript(c);

  await js(`window.tt.panel('lyric', true); 1`);
  await sleep(1000);
  const lw = find('lyric');
  await lw.setSize(322, 320);
  await sleep(300);

  const real = path.join(OUT, '阿果吉曲 - 海来阿木.mp3');
  await js(`window.TTActions.addFiles([${JSON.stringify(real)}]); 1`);
  await sleep(2200);

  const img = await lw.webContents.capturePage();
  fs.writeFileSync('/tmp/lrctest2/shot-static.png', img.toPNG());

  // 带时间轴的歌词（高亮状态）
  const std = path.join(OUT, '标准 - 歌手.wav');
  await js(`window.TTActions.addFiles([${JSON.stringify(std)}]); 1`);
  await sleep(200);
  await js(`window.TTActions.playAt(1); 1`);
  await sleep(2400);
  const img2 = await lw.webContents.capturePage();
  fs.writeFileSync('/tmp/lrctest2/shot-timed.png', img2.toPNG());

  console.log('[TEST] shots saved');
  app.exit(0);
});
