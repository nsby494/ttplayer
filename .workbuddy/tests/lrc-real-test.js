process.stdout.on('error', () => {});
/* 用真实文件验证：用户那份 [NaN:NaN.NaN] 歌词 + 带时间轴歌词的逐行高亮 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/lrctest2';
const UD = path.join(OUT, '_ud');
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
  let w = null;
  for (let i = 0; i < 40; i++) {
    w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=main'));
    if (w) break;
    await sleep(300);
  }
  await sleep(600);
  const js = (c) => w.webContents.executeJavaScript(c);
  await js(`window.tt.panel('lyric', true); 1`);
  await sleep(900);
  const lw = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=lyric'));
  const ljs = (c) => (lw ? lw.webContents.executeJavaScript(c) : Promise.resolve(null));

  // ① 用户真实那份歌词：没有合法时间轴，应当整块显示成静态歌词
  const real = path.join(OUT, '阿果吉曲 - 海来阿木.mp3');
  await js(`window.TTActions.addFiles([${JSON.stringify(real)}]); 1`);
  await sleep(1500);
  let r = await js(`window.__TTLRC__()`);
  const lyrHtml = await ljs(`(()=>{const v=document.querySelector('#lyric-view');return {lines:v.querySelectorAll('.lyric-line').length, active:v.querySelectorAll('.lyric-line.active').length, text:(v.querySelector('.lyric-line')||{}).textContent||''}})()`);
  console.log(`[TEST] 真实脏歌词 → 行数 ${r.count} 静态:${r.static} 歌词窗行:${JSON.stringify(lyrHtml)}`);

  // ② 带时间轴的歌词：播放 3 秒后应当高亮到第 1 行（[00:01.00]，offset +200ms → 0.8s）
  const std = path.join(OUT, '标准 - 歌手.wav');
  await js(`window.TTActions.addFiles([${JSON.stringify(std)}]); 1`);
  await sleep(200);
  await js(`window.TTActions.playAt(1); 1`);
  await sleep(2600);
  r = await js(`window.__TTLRC__()`);
  const act = await ljs(`(()=>{const a=document.querySelectorAll('#lyric-view .lyric-line.active');return {n:a.length, txt:(a[0]||{}).textContent||'', t:(document.querySelector('#lyric-view .lyric-line')||{}).textContent||''}})()`);
  console.log(`[TEST] 时间轴高亮 → 行数 ${r.count} 首行时间:${r.first && r.first.time} 高亮:${JSON.stringify(act)}`);

  // ③ lrcMap 持久化：写盘后读回
  const saved = await js(`(async()=>{await window.tt.playerSave({playlist:[{path:${JSON.stringify(std)},title:'t',artist:'a',duration:'00:20'}],current:0,mode:0,volume:.7,muted:false,position:1,lrcMap:{${JSON.stringify(std)}:'/tmp/lrctest2/标准 - 歌手.lrc'}});const s=await window.tt.playerLoad();return s&&s.lrcMap;})()`);
  console.log(`[TEST] lrcMap 持久化 → ${JSON.stringify(saved)}`);

  app.exit(0);
});
