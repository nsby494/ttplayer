const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');
process.env.TTPLAYER_USERDATA = '/tmp/skintest/userdata';
app.setPath('userData', '/tmp/skintest/userdata');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');

const ROOT = '/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23';
const FILES = (process.env.TEST_FILES || '/tmp/skintest/038 LCD.skn,/tmp/skintest/我的中性.skn').split(',').filter(Boolean);
let call = 0;
dialog.showOpenDialog = async () => { call++; return { canceled: false, filePaths: FILES }; };

require(path.join(ROOT, 'main.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const log = (...a) => console.log('[TEST]', ...a);
  let wins = [];
  for (let i = 0; i < 40; i++) {
    wins = BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL());
    if (wins.some((w) => w.webContents.getURL().includes('win=main'))) break;
    await sleep(300);
  }
  log('windows', wins.map((w) => w.webContents.getURL().split('?').pop()));
  const mainWin = wins.find((w) => w.webContents.getURL().includes('win=main'));
  if (!mainWin) { log('no main win'); app.exit(2); return; }

  await mainWin.webContents.executeJavaScript(`window.tt.dialogOpen('skin','__classic__')`);
  await sleep(1800);
  const dlg = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('kind=skin'));
  if (!dlg) { log('no dialog win'); app.exit(3); return; }
  log('dialog ready');

  const before = await dlg.webContents.executeJavaScript(`document.querySelectorAll('#sd-list .sd-skin-item').length`);
  log('list before', before);

  await dlg.webContents.executeJavaScript(`document.getElementById('sd-import').click()`);
  await sleep(2500);

  const after = await dlg.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('#sd-list .sd-skin-item')];
    const sel = document.querySelector('#sd-list .sd-skin-item.selected');
    return {
      count: items.length,
      items: items.map(i => i.querySelector('.si-name').textContent + (i.querySelector('.si-badge') ? '[导入]' : '')),
      selected: sel ? sel.querySelector('.si-name').textContent : null,
      info: document.getElementById('sd-info').textContent,
      scrollTop: document.getElementById('sd-list').scrollTop,
      flash: document.querySelectorAll('#sd-list .just-imported').length,
      previewHasImg: !!document.querySelector('#sd-preview img'),
    };
  })()`);
  log('list after', JSON.stringify(after, null, 1));

  const png = await dlg.webContents.capturePage();
  require('fs').writeFileSync('/tmp/skintest/after-import.png', png.toPNG());
  log('screenshot saved');

  // 点"确定"，验证导入的皮肤能真正应用到主窗
  await dlg.webContents.executeJavaScript(`document.getElementById('sd-ok').click()`);
  await sleep(4000);
  const applied = await mainWin.webContents.executeJavaScript(`(() => {
    const c = document.querySelector('canvas');
    return { w: c.width, h: c.height, lastId: null };
  })()`);
  const last = require('fs').readFileSync('/tmp/skintest/userdata/last-skin.txt', 'utf8').trim();
  log('applied canvas', JSON.stringify(applied), 'lastSkin', last);
  const mpng = await mainWin.webContents.capturePage();
  require('fs').writeFileSync('/tmp/skintest/main-after-apply.png', mpng.toPNG());
  app.exit(0);
});
