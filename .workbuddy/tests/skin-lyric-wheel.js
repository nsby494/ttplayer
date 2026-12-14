process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/sknwheel';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
require(path.join(__dirname, '..', '..', 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));
app.whenReady().then(async () => {
  let main = null;
  for (let i = 0; i < 50; i++) { main = find('win=main'); if (main) break; await sleep(300); }
  await sleep(1000);
  const js = (c) => main.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('window.TTActions.addFiles(["/tmp/lyrdemo/晴天 - 周杰伦.wav"]); 1');
  await sleep(1400);
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1600);
  const lw = find('win=lyric');
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0; a.play(); return 1; })()');
  await sleep(2600);
  const skins = (await js('window.tt.skinList()')) || [];
  const pick = skins.find((s) => /F1/i.test(s.name));
  await js(`window.tt.dialogOpen('skin', ${JSON.stringify(pick.id)}); 1`);
  await sleep(1200);
  const d = find('win=kind=skin') || find('win=dialog');
  if (d) await d.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(pick.id)}); 1`).catch(() => {});
  await sleep(2600);
  await js('(() => { const a = document.getElementById("audio"); a.pause(); return 1; })()');
  await sleep(500);
  const g = () => ljs(`(() => {
    const v=document.getElementById('skn-list'); const a=v.querySelector('.lyric-line.active');
    const vr=v.getBoundingClientRect(); const ar=a?a.getBoundingClientRect():null;
    return {
      st: Math.round(v.scrollTop), sh: v.scrollHeight, ch: v.clientHeight,
      cw: v.clientWidth, ow: v.offsetWidth, has: v.classList.contains('has-lines'),
      pad: getComputedStyle(v).getPropertyValue('--lrc-pad'),
      dy: a?Math.round(ar.top+ar.height/2-(vr.top+vr.height/2)):null,
      dx: a?Math.round(ar.left+ar.width/2-(vr.left+vr.width/2)):null,
    };
  })()`);
  const before = await g();
  const rect = await ljs(`(() => { const r=document.getElementById('skn-list').getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
  const wheel = async (dy, n) => {
    for (let i = 0; i < n; i++) {
      lw.webContents.sendInputEvent({ type: 'mouseWheel', x: rect.x, y: rect.y, deltaX: 0, deltaY: dy, wheelTicksX: 0, wheelTicksY: dy < 0 ? 1 : -1, canScroll: true });
      await sleep(100);
    }
    await sleep(600);
  };
  await wheel(120, 3);          // 滚轮向上：查看前面的歌词
  const afterUp = await g();
  await wheel(-120, 2);         // 滚轮向下：滚回来
  const afterDown = await g();
  fs.writeFileSync(`${OUT}/scrolled.png`, (await lw.capturePage()).toPNG());
  console.log('WHEEL', JSON.stringify({ before, afterUp, afterDown }));
  const [w, h] = lw.getContentSize();
  lw.setContentSize(w + 70, h + 70);
  await sleep(1200);
  const afterBig = await g();
  console.log('RESIZE', JSON.stringify(afterBig));
  fs.writeFileSync(`${OUT}/big.png`, (await lw.capturePage()).toPNG());
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
