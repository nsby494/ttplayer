process.stdout.on('error', () => {});
// 全量回归：12 款内置皮肤依次切换（每款都检查 5 个窗口是否都进入皮肤），最后切回经典检查全部恢复
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/skinall';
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
const PANELS = ['playlist', 'eq', 'lyric', 'mini'];
async function check(mode) {
  const out = { ok: true, detail: {} };
  for (const role of ['main', ...PANELS]) {
    const w = find('win=' + role);
    if (!w) { out.ok = false; out.detail[role] = 'NO_WIN'; continue; }
    const st = await w.webContents.executeJavaScript(`(() => { const h = document.documentElement; const p = document.getElementById('skn-panel'); return { boot: h.classList.contains('booting'), skn: h.classList.contains('skn-mode'), view: window.__TTDBG__ ? window.__TTDBG__().view : null, panel: p ? getComputedStyle(p).display : null, probe: window.__TTSKN__ ? window.__TTSKN__() : null }; })()`).catch((e) => ({ err: e.message }));
    const b = w.getBounds();
    out.detail[role] = `${b.width}x${b.height}`;
    if (st.boot) { out.ok = false; out.detail[role] += ' BOOT_STUCK'; }
    if (role === 'main') { if (mode === 'skin' ? st.view !== 'skn' : st.view !== 'classic') { out.ok = false; out.detail[role] += ' VIEW=' + st.view; } }
    else if (mode === 'skin') {
      if (!st.skn || !st.probe || !st.probe.on) {
        // 少数皮肤（如 Half-Life 2）本身没有定义 mini_window：迷你条允许回退成 322x36 的经典迷你条
        if (role === 'mini' && !st.skn && `${b.width}x${b.height}` === '322x36') { out.detail[role] += '(classic fallback)'; }
        else { out.ok = false; out.detail[role] += ` SKN=${st.skn} ON=${st.probe && st.probe.on}`; }
      }
    }
    else if (st.skn || (st.panel !== 'none' && st.panel !== null)) { out.ok = false; out.detail[role] += ` SKN=${st.skn} PANEL=${st.panel}`; }
  }
  if (mode === 'classic') {
    const sizes = { main: '322x146', playlist: '322x308', eq: '322x198', lyric: '322x287', mini: '322x36' };
    for (const role of ['main', ...PANELS]) if (out.detail[role] !== sizes[role]) { out.ok = false; out.detail[role] += ' !=' + sizes[role]; }
  }
  return out;
}
app.whenReady().then(async () => {
  await sleep(2400);
  const mw = find('win=main');
  const list = await mw.webContents.executeJavaScript('window.tt.skinList()');
  let bad = 0;
  const base = await check('classic');
  if (!base.ok) { bad++; console.log('FAIL boot classic', JSON.stringify(base.detail)); }
  async function pick(id) {
    await mw.webContents.executeJavaScript(`window.tt.dialogOpen('skin', '__classic__')`);
    await sleep(550);
    const dw = find('win=dialog');
    if (!dw) return false;
    await dw.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(id)})`);
    await sleep(1900);
    return true;
  }
  for (const s of list) {
    const okPick = await pick(s.id);
    const r = await check('skin');
    if (!okPick || !r.ok) { bad++; console.log('FAIL', s.name, JSON.stringify(r.detail)); } else console.log('OK  ', s.name, r.detail.playlist, r.detail.lyric);
  }
  const okBack = await pick('__classic__');
  const back = await check('classic');
  if (!okBack || !back.ok) { bad++; console.log('FAIL classic back', JSON.stringify(back.detail)); } else console.log('OK   back to classic', JSON.stringify(back.detail));
  console.log('RESULT', bad === 0 ? 'ALL_SKINS_SYNC_OK' : 'FAILED_' + bad);
  app.exit(bad ? 1 : 0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
