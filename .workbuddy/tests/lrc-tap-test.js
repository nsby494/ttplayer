process.stdout.on('error', () => {});
/* 无时间轴歌词：估算配轴 + 打轴校正 端到端验证 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/flactap';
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
  await sleep(600);
  const js = (c) => w.webContents.executeJavaScript(c);
  await js(`window.tt.panel('lyric', true); 1`);
  await sleep(900);
  const lw = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=lyric'));
  const ljs = (c) => (lw ? lw.webContents.executeJavaScript(c) : Promise.resolve(null));

  const f = '/Users/dell_3390/Downloads/抖抖 - 五百年桑田沧海(国庆版).flac';

  // ① 估算配轴
  await js(`window.TTActions.addFiles([${JSON.stringify(f)}]); 1`);
  await sleep(1200);
  if (await js(`document.getElementById('audio').paused`)) await js(`window.TTActions.play(); 1`);
  await sleep(2600);
  let r = await js(`window.__TTLRC__()`);
  const lrcState = await js(`(()=>{const a=document.getElementById('audio');return {t:+a.currentTime.toFixed(1),dur:+a.duration.toFixed(1)}})()`);
  const act = await ljs(`(()=>{const a=document.querySelectorAll('#lyric-view .lyric-line.active');return a.length? a[0].textContent : null})()`);
  console.log(`[TEST] 估算配轴 → 行数 ${r.count} 静态:${r.static} 估算:${r.estimated} 首行 ${r.first && r.first.time}s 播放 ${lrcState.t}s/${lrcState.dur}s 歌词窗高亮: ${JSON.stringify(act)}`);

  // ② 打轴：进入模式，播到 30s 处点第 8 行
  await js(`window.TTActions.toggleTap(); 1`);
  await sleep(300);
  const barVisible = await ljs(`!document.getElementById('lrc-tap-bar').classList.contains('hidden')`);
  const barTxt = await ljs(`document.getElementById('lrc-tap-txt').textContent`);
  const bar0 = /已锁 (\d+)\//.exec(barTxt);
  await js(`document.getElementById('audio').currentTime = 30; 1`);
  await sleep(400);
  await ljs(`document.querySelectorAll('#lyric-view .lyric-line')[7].click()`);
  await sleep(500);
  const tapped = await ljs(`(()=>{const l=document.querySelectorAll('#lyric-view .lyric-line')[7];return {cls:l.className, txt:l.textContent}})()`);
  console.log(`[TEST] 打轴模式 → 条可见:${barVisible} 初始锁定:${bar0 ? bar0[1] : '?'} 第8行:${JSON.stringify(tapped)}`);

  // ③ 完成 → 保存时间轴
  await js(`window.TTActions.finishTap(); 1`);
  await sleep(600);
  const after = await js(`window.__TTLRC__()`);
  const saved = await js(`(async()=>{const s=await window.tt.playerLoad();const k=Object.keys(s.lrcTiming||{});return {keys:k.length, mode:k.length?s.lrcTiming[k[0]].mode:null, t8:k.length? s.lrcTiming[k[0]].times[7]:null, n:k.length? s.lrcTiming[k[0]].times.length:0}})()`);
  const barGone = await ljs(`document.getElementById('lrc-tap-bar').classList.contains('hidden')`);
  console.log(`[TEST] 完成打轴 → 静态:${after.static} 内存第8行:${after.t8} 存盘第8行:${saved.t8} 行数:${saved.n} mode:${saved.mode} 条隐藏:${barGone}`);

  // ④ 重新载入这首歌 → 应该直接用保存的时间轴
  await js(`window.TTActions.playAt(0); 1`);
  await sleep(1200);
  const again = await js(`window.__TTLRC__()`);
  console.log(`[TEST] 重载复用 → 静态:${again.static} 估算:${again.estimated} 第8行时间:${again.t8} 首行:${again.first && again.first.time}`);

  app.exit(0);
});
