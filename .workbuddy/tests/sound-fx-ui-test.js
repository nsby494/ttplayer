process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const OUT = '/tmp/soundtest';
fs.rmSync(OUT + '/ud6', { recursive: true, force: true });
fs.mkdirSync(OUT + '/ud6', { recursive: true });
process.env.TTPLAYER_USERDATA = OUT + '/ud6';
app.setPath('userData', OUT + '/ud6');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

require('/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23/main.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[TEST]', ...a);

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) {
    w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=main'));
    if (w) break;
    await sleep(300);
  }
  await sleep(700);
  const js = (c) => w.webContents.executeJavaScript(c);

  log('右键菜单项（main）', JSON.stringify(await js(`window.__TTMENU__('main')`)));
  log('选项子菜单', JSON.stringify(await js(`window.__TTMENU__('options')`)));

  await js(`window.tt.dialogOpen('sound')`);
  await sleep(1500);
  const dlg = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('kind=sound'));
  log('dialog size', JSON.stringify(dlg.getBounds()));
  let png = await dlg.webContents.capturePage();
  fs.writeFileSync(OUT + '/shot-closed.png', png.toPNG());

  await dlg.webContents.executeJavaScript(`[...document.querySelectorAll('#so-chips .so-chip')].find(x=>x.textContent==='教堂').click()`);
  await sleep(900);
  png = await dlg.webContents.capturePage();
  fs.writeFileSync(OUT + '/shot-active.png', png.toPNG());
  log('active shot ok');

  // 关闭混响后滑块应置灰
  await dlg.webContents.executeJavaScript(`document.getElementById('so-off').click()`);
  await sleep(700);
  log('off state', JSON.stringify(await dlg.webContents.executeJavaScript(`({dis:document.getElementById('so-dry').disabled, cur:document.getElementById('so-cur').textContent})`)));
  png = await dlg.webContents.capturePage();
  fs.writeFileSync(OUT + '/shot-off.png', png.toPNG());
  log('done');
  app.exit(0);
});
