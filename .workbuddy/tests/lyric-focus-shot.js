process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/lrcfocus';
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
  console.log('LONG', JSON.stringify(await ljs('window.__TTDISC__()')));
  fs.writeFileSync(`${OUT}/01-long.png`, (await lw.capturePage()).toPNG());
  await sleep(2500);
  console.log('LONG2', JSON.stringify(await ljs('window.__TTDISC__()')));
  fs.writeFileSync(`${OUT}/02-long-b.png`, (await lw.capturePage()).toPNG());

  // 大窗
  const sz = lw.getContentSize();
  lw.setContentSize(sz[0] + 160, sz[1] + 130);
  await sleep(1200);
  console.log('BIG', JSON.stringify(await ljs('window.__TTDISC__()')));
  fs.writeFileSync(`${OUT}/03-big.png`, (await lw.capturePage()).toPNG());
  lw.setContentSize(sz[0], sz[1]);
  await sleep(500);

  // 稻香：看歌名/歌手/专辑信息与封面
  await js('window.TTActions.pause(); 1').catch(() => {});
  await js('window.TTActions.addFiles(["/tmp/tt-audio/稻香 - 周杰伦.wav"]); 1');
  await sleep(600);
  await js('window.TTActions.playAt(1); 1').catch(() => {});
  await sleep(6500);
  console.log('DAO', JSON.stringify(await ljs('window.__TTDISC__()')));
  console.log('DAODBG', JSON.stringify(await ljs(`(() => { const v=document.getElementById('lyric-view'); const a=v.querySelector('.lyric-line.active'); const vr=v.getBoundingClientRect(); const d=v.querySelector('.lrc-disc').getBoundingClientRect(); return { cls:v.className, st:v.scrollTop, ch:v.clientHeight, sh:v.scrollHeight, mid: a? Math.round(a.getBoundingClientRect().top+a.getBoundingClientRect().height/2-vr.top):-1, dmid: Math.round(d.top+d.height/2-vr.top), ph: getComputedStyle(v,'::before').height, pad: getComputedStyle(v).getPropertyValue('--lrc-pad') }; })()`)));
  fs.writeFileSync(`${OUT}/04-dao.png`, (await lw.capturePage()).toPNG());

  // 浅色主题
  await js('window.TTActions.setLyricTheme("paper", true); 1').catch(() => {});
  await sleep(800);
  fs.writeFileSync(`${OUT}/05-paper.png`, (await lw.capturePage()).toPNG());
  await js('window.TTActions.setLyricTheme("night", true); 1').catch(() => {});
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
