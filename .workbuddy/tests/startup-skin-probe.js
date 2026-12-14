process.stdout.on('error', () => {});
// 验证：启动时若上次用的是皮肤，窗口首次露出的就必须是皮肤，而不是先闪默认经典皮肤
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/startskin';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
// 预先写入“上次使用 F1 Racing 皮肤”
const F1_ID = 'c4dd6605c4d5e3d9e455050e9e9e1dba';
fs.writeFileSync(path.join(OUT, 'last-skin.txt'), F1_ID);
const ROOT = path.join(__dirname, '..', '..');
require(path.join(ROOT, 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));

app.whenReady().then(async () => {
  // 高频采样：只要出现 “booting 已揭掉 且 skn-mode 为 false” 就说明经典皮肤被露出来过
  const seen = {};
  let bad = 0;
  const t0 = Date.now();
  for (let i = 0; i < 160; i++) {
    for (const role of ['main', 'playlist', 'eq', 'lyric', 'mini']) {
      const w = find('win=' + role);
      if (!w) continue;
      let st;
      try {
        st = await w.webContents.executeJavaScript(`(() => { const h = document.documentElement; if (!h) return null; const c = document.getElementById('classic-ui'); const s = document.getElementById('skn-panel'); const cs = c ? getComputedStyle(c) : null; return { boot: h.classList.contains('booting'), skn: h.classList.contains('skn-mode'), cvis: cs ? cs.visibility + '/' + cs.display : '', svis: s ? getComputedStyle(s).visibility : '', view: (window.__TTDBG__ ? window.__TTDBG__().view : null) }; })()`);
      } catch (_e) { st = null; }
      if (!st) continue;
      const rec = seen[role] || (seen[role] = { first: null, badFrames: 0, final: null, n: 0 });
      rec.n++; rec.final = st;
      // 面板窗没有 skn-mode 类，以 skn-panel 是否显示为准：这里只对 main 做“经典暴露”判定
      // 主窗看 #classic-ui 是否真的露出来（classic-ui 没 hidden 且可见）
      const classicShown = role === 'main'
        ? (st.cvis === 'visible/block' && st.view === 'classic')
        : (st.cvis === 'visible/block' && !st.skn);
      if (!st.boot && classicShown) { rec.badFrames++; bad++; }
      if (role === 'main' && !st.boot && !rec.first) rec.first = { ms: Date.now() - t0, ...st };
    }
    await sleep(15);
  }
  await sleep(400);
  for (const role of Object.keys(seen)) console.log('ROLE', role, JSON.stringify({ firstUncovered: seen[role].first, badFrames: seen[role].badFrames, final: seen[role].final }));
  const mw = find('win=main');
  const dbg = await mw.webContents.executeJavaScript('window.__TTDBG__ ? window.__TTDBG__() : null').catch(() => null);
  console.log('MAIN_DBG', JSON.stringify({ view: dbg && dbg.view, skinId: dbg && dbg.skinId, boot: await mw.webContents.executeJavaScript("document.documentElement.classList.contains('booting')").catch(() => null) }));
  const lw = find('win=lyric');
  const ly = lw ? await lw.webContents.executeJavaScript(`(() => { const h=document.documentElement; const p=document.getElementById('skn-panel'); const l=document.getElementById('skn-list'); return { boot:h.classList.contains('booting'), panel: p?getComputedStyle(p).display:'', listCls: l?l.className:'', listW: l?Math.round(l.getBoundingClientRect().width):0 }; })()`).catch(() => null) : null;
  console.log('LYRIC', JSON.stringify(ly));
  console.log('RESULT', bad === 0 ? 'NO_CLASSIC_FLASH' : 'CLASSIC_FLASHED_' + bad);
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
