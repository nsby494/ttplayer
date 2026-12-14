process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/discshot2';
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
  await js('window.TTActions.addFiles(["/tmp/tt-audio/稻香 - 周杰伦.wav"]); 1');
  await sleep(1400);
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1500);
  const lw = find('win=lyric');
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('(() => { const a = document.getElementById("audio"); a.play(); return 1; })()');
  await sleep(4000);

  console.log('DISC', JSON.stringify(await ljs('window.__TTDISC__()')));
  fs.writeFileSync(`${OUT}/01-lyric.png`, (await lw.capturePage()).toPNG());

  // 两帧对比：谱线环是否真的在走
  await sleep(900);
  fs.writeFileSync(`${OUT}/02-lyric-b.png`, (await lw.capturePage()).toPNG());

  // 暂停后应停转
  await js('window.TTActions.pause(); 1').catch(() => {});
  await sleep(600);
  const p1 = await ljs('window.__TTDISC__()');
  await sleep(700);
  const p2 = await ljs('window.__TTDISC__()');
  console.log('PAUSED', p1.paused, p1.sweep, '|', p2.sweep);

  // 拉大歌词窗：封面与唱臂应等比放大
  const sz = lw.getContentSize();
  lw.setContentSize(sz[0] + 140, sz[1] + 120);
  await sleep(900);
  console.log('BIG', JSON.stringify(await ljs('window.__TTDISC__()')));
  fs.writeFileSync(`${OUT}/03-lyric-big.png`, (await lw.capturePage()).toPNG());

  // 浅色方案（米黄）看对比度
  await js('window.TTActions.setLyricTheme("paper", true); 1').catch(() => {});
  await sleep(700);
  fs.writeFileSync(`${OUT}/04-paper.png`, (await lw.capturePage()).toPNG());
  await js('window.TTActions.setLyricTheme("night", true); 1').catch(() => {});
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
