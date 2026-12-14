process.stdout.on('error', () => {});
/* 探针：这首 flac 到底能不能播、歌词进了什么状态 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/flacprobe';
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

  const f = '/Users/dell_3390/Downloads/抖抖 - 五百年桑田沧海(国庆版).flac';
  await js(`(()=>{const a=document.getElementById('audio');
    window.__EV=[];['play','pause','error','loadedmetadata','ended','waiting','stalled'].forEach(e=>a.addEventListener(e,()=>window.__EV.push(e+':'+a.currentTime.toFixed(1))));return 1})()`);
  await js(`window.TTActions.addFiles([${JSON.stringify(f)}]); 1`);
  await sleep(300);
  if (await js(`document.getElementById('audio').paused`)) await js(`window.TTActions.play(); 1`);
  await sleep(2500);

  const st = await js(`(()=>{const a=document.getElementById('audio');return {
    paused:a.paused, t:+a.currentTime.toFixed(2), dur:+((a.duration||0).toFixed(2)), rs:a.readyState,
    err:a.error&&a.error.code, ev:window.__EV.slice(-5)}})()`);
  const lrc = await js(`window.__TTLRC__()`);
  console.log('[P] audio', JSON.stringify(st));
  console.log('[P] lrc', JSON.stringify({ file: lrc.file, count: lrc.count, static: lrc.static, first: lrc.first }));
  app.exit(0);
});
