process.stdout.on('error', () => {});

/* 主窗口波形特效 + 窗口联动验证：
   1. 5 种波形都能出画面（__TTWAVE__ on/尺寸/电平，粒子模式还有粒子）
   2. 右键菜单里有「波形特效」子菜单，6 项状态互斥
   3. 选择写盘，重载能读回
   4. 点模块窗口后整组到前台（截真实桌面看层级） */

const { app, BrowserWindow } = require('electron');

/* 拦截 moveTop：这是"整组到前台"的唯一手段，macOS 没有 API 能读窗口层级，
   只能盯住"点 A 窗口时，其它窗口有没有被 moveTop 抬起来"这个可观测行为。 */
const moveTopCalls = [];
const _origMoveTop = BrowserWindow.prototype.moveTop;
BrowserWindow.prototype.moveTop = function patched() {
  try { moveTopCalls.push(this.webContents.getURL().split('win=')[1] || ''); } catch (_e) { /* ignore */ }
  return _origMoveTop.call(this);
};
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const OUT = '/tmp/wavetest';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

require('/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SONG = '/Users/dell_3390/Music/一剪梅 - 费玉清.mp3';
const MODES = ['bars', 'scope', 'leds', 'ripple', 'stars'];

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) {
    w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=main'));
    if (w) break;
    await sleep(300);
  }
  await sleep(900);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  let pass = 0, fail = 0;
  const ok = (c, m) => { if (c) { pass += 1; console.log('  ✓ ' + m); } else { fail += 1; console.log('  ✗ ' + m); } };

  // 先把窗口摆成"主窗 + 列表窗重叠"，方便看层级
  w.setPosition(220, 180);
  const pl = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=playlist'));
  if (pl) { pl.show(); pl.setPosition(280, 250); pl.setSize(340, 240); }

  await js(`window.TTActions.addFiles([${JSON.stringify(SONG)}]); 1`);
  await sleep(2600);
  await js('(() => { const a = document.getElementById("audio"); if (a.paused) a.play(); return 1; })()');
  await sleep(1600);
  const lv = await js('window.__TTLEVEL__(160)');
  console.log(`[TEST] 播放中峰值电平 ${lv}`);

  console.log('\n[TEST] 5 种波形');
  for (const m of MODES) {
    await js(`window.TTActions.setWave(${JSON.stringify(m)}, true); 1`);
    await sleep(1100);
    const st = await js('window.__TTWAVE__()');
    const png = await w.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, m + '.png'), png.toPNG());
    console.log(`  ${m.padEnd(7)} on:${st.on} ${st.w}x${st.h} level:${st.level} 粒子:${st.particles} hidden:${st.hidden}`);
    ok(st.mode === m, `${m} 模式已切换`);
    ok(st.on && st.w > 100 && st.h > 40, `${m} 画布在跑且尺寸合理`);
    ok(!st.hidden, `${m} 画布可见`);
    if (m === 'stars') ok(st.particles > 0, '粒子星云有粒子');
  }

  console.log('\n[TEST] 菜单');
  const mainMenu = await js(`window.__TTMENU__('main')`);
  const waveMenu = await js(`window.__TTMENU__('wave')`);
  console.log('  main:', JSON.stringify(mainMenu));
  console.log('  wave:', JSON.stringify(waveMenu));
  ok(mainMenu.includes('波形特效'), '右键菜单有「波形特效」子菜单');
  ok(Array.isArray(waveMenu) && waveMenu.length === 8, '子菜单 8 项（关闭 + 5 种 + 分隔 + 波形颜色）');
  ok(waveMenu[waveMenu.length - 1] === '波形颜色', '末尾是「波形颜色」子菜单');
  const colorMenu = await js(`window.__TTMENU__('wavecolor')`);
  console.log('  配色子菜单:', JSON.stringify(colorMenu));
  ok(Array.isArray(colorMenu) && colorMenu.length === 6, '配色子菜单 6 项');
  const checked = await js(`(() => {
    const list = ['off','bars','scope','leds','ripple','stars'].map((m) => {
      window.TTActions.setWave(m, true);
      return window.__TTMENU__('wave');
    });
    return list;
  })()`);
  console.log('  6 次切换后的菜单项:', JSON.stringify(checked));

  console.log('\n[TEST] 持久化');
  await js(`window.TTActions.setWave('leds', true); 1`);
  await sleep(600);
  const saved = await js('window.tt.playerLoad()');
  console.log('  存盘 wave =', saved && saved.wave);
  ok(saved && saved.wave === 'leds', '选择已写盘');

  // 关掉再开（重新载入渲染进程）验证恢复
  w.reload();
  await sleep(2600);
  const after = await js('window.__TTWAVE__()');
  console.log('  重载后', JSON.stringify(after));
  ok(after.mode === 'leds', '重开恢复上次选择的波形');
  ok(after.on, '重开后自动开始绘制');

  console.log('\n[TEST] 窗口联动（点模块窗口，整组到前台）');
  if (pl) {
    moveTopCalls.length = 0;
    // 模拟"真的用鼠标按了一下列表窗"：preload 的 mousedown 监听 → win:raise → raiseGroup
    await pl.webContents.executeJavaScript(
      "document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); 1",
    ).catch(() => null);
    await sleep(900);
    console.log('  moveTop 调用序列:', JSON.stringify(moveTopCalls));
    ok(moveTopCalls.length >= 2, '一次聚焦抬起了多个窗口（不是只抬自己）');
    ok(moveTopCalls.includes('main'), '主窗被一起抬到前台');
    ok(moveTopCalls[moveTopCalls.length - 1] === 'playlist', '被点的那扇窗最后抬（停在最上层）');
    const vis = (r) => {
      const x = BrowserWindow.getAllWindows().find((y) => y.webContents.getURL().includes(`win=${r}`));
      return x ? { vis: x.isVisible(), min: x.isMinimized() } : null;
    };
    console.log('  main:', JSON.stringify(vis('main')), ' playlist:', JSON.stringify(vis('playlist')));
    ok(vis('main') && vis('main').vis && !vis('main').min, '点列表窗后主窗仍然可见');
    try { execFileSync('/usr/sbin/screencapture', ['-x', path.join(OUT, 'desk-focus.png')]); console.log('  桌面截图已存（看层级）'); } catch (e) { console.log('  桌面截图失败', e.message); }
  }

  console.log('\n[TEST] 视图切换时画布重挂');
  await js(`window.TTActions.setWave('bars', true); 1`);
  await sleep(400);
  const inBody = await js(`(() => { const cv = document.getElementById('wave-canvas'); return { parent: cv.parentNode.className || cv.parentNode.id, overlay: cv.classList.contains('as-overlay'), w: cv.width, h: cv.height }; })()`);
  console.log('  经典视图:', JSON.stringify(inBody));
  ok(/tt-mainbody/.test(inBody.parent) && !inBody.overlay, '经典视图下画布在控制条内（按钮之下）');
  await js(`window.TTActions.switchView('skn'); 1`);
  await sleep(600);
  const inOverlay = await js(`(() => { const cv = document.getElementById('wave-canvas'); return { parent: cv.parentNode.tagName, overlay: cv.classList.contains('as-overlay'), w: cv.width, h: cv.height, winW: innerWidth, winH: innerHeight }; })()`);
  console.log('  皮肤视图:', JSON.stringify(inOverlay));
  ok(inOverlay.overlay && inOverlay.parent === 'BODY', '皮肤视图下退回 body 浮层');
  ok(inOverlay.w >= inOverlay.winW, '浮层铺满整窗');
  await js(`window.TTActions.switchView('classic'); 1`);
  await sleep(700);
  const backIn = await js(`(() => { const cv = document.getElementById('wave-canvas'); return { parent: cv.parentNode.className || '', overlay: cv.classList.contains('as-overlay'), w: cv.width }; })()`);
  console.log('  切回经典:', JSON.stringify(backIn));
  ok(/tt-mainbody/.test(backIn.parent) && !backIn.overlay, '切回经典后重新插回控制条');

  // 关掉波形：画布应隐藏
  await js(`window.TTActions.setWave('off', true); 1`);
  await sleep(400);
  const off = await js('window.__TTWAVE__()');
  console.log('  关闭后', JSON.stringify(off));
  ok(off.mode === 'off' && !off.on && off.hidden, '关闭后停止绘制且隐藏');

  console.log(`\n[TEST] 结果 ${pass} 通过 / ${fail} 失败`);
  app.exit(fail ? 1 : 0);
});
