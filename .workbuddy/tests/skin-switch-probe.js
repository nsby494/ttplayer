process.stdout.on('error', () => {});
// 复现：运行中切换皮肤，检查主窗与各面板窗是否一起切换
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/swprobe';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
const ROOT = path.join(__dirname, '..', '..');
require(path.join(ROOT, 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));

async function snap(tag) {
  console.log('=== ' + tag + ' ===');
  for (const role of ['main', 'playlist', 'eq', 'lyric', 'mini']) {
    const w = find('win=' + role);
    if (!w) { console.log(role, 'NO WINDOW'); continue; }
    let st;
    try {
      st = await w.webContents.executeJavaScript(`(() => {
        const h = document.documentElement;
        const cv = document.getElementById('skin-canvas');
        const scv = document.getElementById('skn-canvas');
        const sp = document.getElementById('skn-panel');
        const cl = document.getElementById('classic-ui');
        const sl = document.getElementById('skn-list');
        const b = window.__TTSKN__ ? window.__TTSKN__() : null;
        return {
          boot: h.classList.contains('booting'),
          sknCls: h.classList.contains('skn-mode'),
          classic: cl ? getComputedStyle(cl).display : null,
          sknPanel: sp ? getComputedStyle(sp).display : null,
          mainCanvas: cv ? cv.width + 'x' + cv.height : null,
          sknCanvas: scv ? scv.width + 'x' + scv.height : null,
          probe: b, view: window.__TTDBG__ ? window.__TTDBG__().view : null,
          skinId: window.__TTDBG__ ? window.__TTDBG__().skinId : null,
          listCls: sl ? sl.className : null,
        };
      })()`);
    } catch (e) { st = { err: e.message }; }
    const bb = w.getBounds();
    console.log(role, JSON.stringify({ bounds: [bb.width, bb.height], vis: w.isVisible(), ...st }));
  }
}

app.whenReady().then(async () => {
  await sleep(2600);
  const mw = find('win=main');
  const list = await mw.webContents.executeJavaScript('window.tt.skinList()');
  console.log('SKINS', list.map((s) => s.id.slice(0, 8) + ':' + s.name).join(' | '));
  await snap('after boot (classic)');

  // 打开皮肤对话框，选第一款皮肤
  async function pick(id) {
    await mw.webContents.executeJavaScript(`window.tt.dialogOpen('skin', ${JSON.stringify(id)})`);
    await sleep(700);
    const dw = find('win=dialog');
    if (!dw) { console.log('NO DIALOG'); return; }
    await dw.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(id)})`);
    await sleep(3000);
  }
  const f1 = list.find((s) => /F1/.test(s.name)) || list[0];
  const neutral = list.find((s) => /Neutral/.test(s.name)) || list[1];
  console.log('PICK F1', f1 && f1.name, f1 && f1.id);
  await pick(f1.id);
  await snap('after pick ' + f1.name);

  console.log('PICK NEXT', neutral && neutral.name, neutral && neutral.id);
  await pick(neutral.id);
  await snap('after pick ' + neutral.name);

  console.log('PICK CLASSIC');
  await pick('__classic__');
  await snap('after pick classic');

  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
