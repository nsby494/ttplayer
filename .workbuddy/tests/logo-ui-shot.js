process.stdout.on('error', () => {});
// 检查新 logo 在主窗标题栏 / 关于窗里的呈现与溢出
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/logoui';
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
  await sleep(2500);
  const mw = find('win=main');
  fs.writeFileSync('/tmp/logoui/main.png', (await mw.webContents.capturePage()).toPNG());
  await mw.webContents.executeJavaScript(`window.tt.dialogOpen('about')`);
  await sleep(900);
  const dw = find('win=dialog');
  const st = await dw.webContents.executeJavaScript(`(() => { const b = document.querySelector('#about-dialog .modal-box'); const f = b.querySelector('.modal-footer'); const body = b.querySelector('.about-body'); const last = body.lastElementChild; return { boxH: b.clientHeight, scrollH: b.scrollHeight, bodyBottom: Math.round(last.getBoundingClientRect().bottom), footerTop: Math.round(f.getBoundingClientRect().top), winH: innerHeight, logoLoaded: (() => { const im = document.querySelector('.about-logo img'); return im.complete && im.naturalWidth > 0; })() }; })()`);
  console.log('ABOUT', JSON.stringify(st));
  fs.writeFileSync('/tmp/logoui/about.png', (await dw.webContents.capturePage()).toPNG());
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
