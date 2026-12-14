process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const OUT = '/tmp/soundtest';
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(OUT + '/userdata', { recursive: true });
process.env.TTPLAYER_USERDATA = OUT + '/userdata';
app.setPath('userData', OUT + '/userdata');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('mute-audio');

const ROOT = '/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23';
require(path.join(ROOT, 'main.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[TEST]', ...a);

app.whenReady().then(async () => {
  let mainWin = null;
  for (let i = 0; i < 40; i++) {
    const ws = BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL());
    mainWin = ws.find((w) => w.webContents.getURL().includes('win=main'));
    if (mainWin) break;
    await sleep(300);
  }
  if (!mainWin) { log('no main window'); app.exit(2); return; }
  await sleep(800);

  // 1) 右键菜单里能看到入口（模型里含“环境混响音效...”）
  const menuHas = await mainWin.webContents.executeJavaScript(`(() => {
    const els = [...document.querySelectorAll('#main-menubar .mm-item')];
    return els.map(e => e.dataset.menu);
  })()`);
  log('menubar', JSON.stringify(menuHas));

  // 2) 建音频图（相当于点了播放），再打开音效窗
  await mainWin.webContents.executeJavaScript(`window.TTActions.ensureGraph(); 1`);
  await sleep(400);
  await mainWin.webContents.executeJavaScript(`window.tt.dialogOpen('sound')`);
  await sleep(1600);
  const dlg = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('kind=sound'));
  if (!dlg) { log('no sound dialog'); app.exit(3); return; }
  log('dialog opened');

  const info = await dlg.webContents.executeJavaScript(`(() => {
    const chips = [...document.querySelectorAll('#so-chips .so-chip')];
    return {
      count: chips.length,
      names: chips.map(c => c.textContent),
      active: (document.querySelector('.so-chip.on')||{}).textContent,
      dry: document.getElementById('so-dry').value,
      wet: document.getElementById('so-wet').value,
      hint: document.getElementById('so-hint').textContent,
      cur: document.getElementById('so-cur').textContent,
      offDisabled: document.getElementById('so-off').disabled,
    };
  })()`);
  log('chips', info.count, JSON.stringify(info.names));
  log('initial', JSON.stringify({ active: info.active, dry: info.dry, wet: info.wet, cur: info.cur, offDisabled: info.offDisabled }));

  const pick = async (name) => {
    await dlg.webContents.executeJavaScript(`(() => {
      const b = [...document.querySelectorAll('#so-chips .so-chip')].find(x => x.textContent === ${JSON.stringify(name)});
      b.click(); return 1;
    })()`);
    await sleep(1200);
    const st = await mainWin.webContents.executeJavaScript(`window.__TTSOUND__()`);
    const dlgState = await dlg.webContents.executeJavaScript(`({
      active: (document.querySelector('.so-chip.on')||{}).textContent,
      dry: document.getElementById('so-dry').value,
      wet: document.getElementById('so-wet').value,
      cur: document.getElementById('so-cur').textContent,
    })`);
    log(name, '→ main', JSON.stringify(st), '| dlg', JSON.stringify(dlgState));
    return { st, dlgState };
  };

  await pick('教堂');
  await pick('电话');
  await pick('矩阵混响（1）');

  // 3) 干湿比滑块
  await dlg.webContents.executeJavaScript(`(() => {
    const el = document.getElementById('so-wet'); el.value = 150;
    el.dispatchEvent(new Event('input', { bubbles: true })); return 1;
  })()`);
  await sleep(500);
  log('wet slider 150% → main', JSON.stringify(await mainWin.webContents.executeJavaScript(`window.__TTSOUND__()`)));

  // 4) 关闭混响
  await dlg.webContents.executeJavaScript(`document.getElementById('so-off').click()`);
  await sleep(700);
  log('off → main', JSON.stringify(await mainWin.webContents.executeJavaScript(`window.__TTSOUND__()`)));

  // 5) 存盘文件
  const f = OUT + '/userdata/sound-effects.json';
  log('state file', fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : 'MISSING');

  // 6) 截图（先回到“教堂”看选中态）
  await pick('教堂');
  const png = await dlg.webContents.capturePage();
  fs.writeFileSync(OUT + '/dialog.png', png.toPNG());
  log('screenshot saved');

  app.exit(0);
});
