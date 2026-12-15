process.stdout.on('error', () => {});
/* 验证：对话框预热 / 复用、按角色裁剪脚本后各窗口仍能正常初始化 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/ttplayer-dialog-probe';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
require(path.join(__dirname, '..', '..', 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));

app.whenReady().then(async () => {
  await sleep(2800);
  const mw = find('win=main');
  if (!mw) { console.log('FAIL 主窗未创建'); app.exit(2); return; }
  const mainOk = await mw.webContents.executeJavaScript(`(() => ({
    role: document.documentElement.getAttribute('data-role'),
    hasRenderer: typeof window.__WIN_ROLE__ !== 'undefined',
    dialogLoaded: !!document.querySelector('#sound-dialog'),
  }))()`);
  console.log('MAIN', JSON.stringify(mainOk));
  const warm = find('win=dialog');
  console.log('WARM', warm ? JSON.stringify({ url: warm.webContents.getURL(), visible: warm.isVisible() }) : 'none');

  const t0 = Date.now();
  await mw.webContents.executeJavaScript(`window.tt.dialogOpen('sound')`);
  let dw = find('win=dialog');
  for (let i = 0; i < 20 && (!dw || !dw.isVisible()); i++) { await sleep(50); dw = find('win=dialog'); }
  const first = Date.now() - t0;
  const sound = await dw.webContents.executeJavaScript(`(() => ({
    kind: document.documentElement.getAttribute('data-kind'),
    chips: document.querySelectorAll('#so-chips .so-chip').length,
    cur: (document.querySelector('#so-cur') || {}).textContent || '',
    hiddenBoxes: [...document.querySelectorAll('.modal')].filter(x => !x.classList.contains('hidden')).map(x => x.id),
  }))()`);
  console.log('SOUND firstOpenMs=' + first, JSON.stringify(sound));

  // 关闭再打开：应复用同一窗口且不再重载
  await dw.webContents.executeJavaScript(`window.tt.dialogClose()`);
  await sleep(150);
  const t1 = Date.now();
  await mw.webContents.executeJavaScript(`window.tt.dialogOpen('sound')`);
  for (let i = 0; i < 20 && !dw.isVisible(); i++) await sleep(50);
  console.log('SOUND reopenMs=' + (Date.now() - t1), 'reused=', dw === find('win=dialog'), 'visible=', dw.isVisible());

  // 切换到关于窗，确认其它 kind 仍能加载
  await mw.webContents.executeJavaScript(`window.tt.dialogOpen('about')`);
  await sleep(700);
  const about = await dw.webContents.executeJavaScript(`(() => ({
    kind: document.documentElement.getAttribute('data-kind'),
    box: [...document.querySelectorAll('.modal')].filter(x => !x.classList.contains('hidden')).map(x => x.id),
    version: (document.querySelector('#about-version') || {}).textContent || '',
  }))()`);
  console.log('ABOUT', JSON.stringify(about));
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
