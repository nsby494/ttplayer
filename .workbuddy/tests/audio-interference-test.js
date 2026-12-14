process.stdout.on('error', () => {});

/* 波形动画 ↔ 音频 / 对话框抬窗 回归
   A. 移调旁路：pitch=1 时 ScriptProcessor 不该在链路里（pitchInGraph=false、blocks 不增长）
   B. 移调开启时开波形：音频回调间隔 gap 应仍接近块长（2048/48k≈42.7ms），
      说明主线程没被绘制拖住（以前 shadowBlur 一帧几十毫秒，gap 会飙到 100ms+）
   C. 5 种波形逐帧耗时 cost 都应 < 8ms，且不触发自动降帧
   D. 对话框内 mousedown 不发抬组信号；主窗内 mousedown 仍然发（功能没被改坏） */

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/audiox';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

// 必须在 main.js 之前挂：观察"谁在发抬组信号"
const raises = [];
ipcMain.on('win:raise', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const url = w ? w.webContents.getURL() : '';
  const m = /win=([a-z]+)/.exec(url);
  raises.push(m ? m[1] : 'unknown');
});

require('/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BEAT = '/tmp/tt-audio/beat120.wav';
const TONE = '/tmp/tt-audio/tone440.wav';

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

  await js(`window.TTActions.addFiles([${JSON.stringify(BEAT)}, ${JSON.stringify(TONE)}]); 1`);
  await sleep(1200);
  await js('window.TTActions.setMode(1); 1');
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0; a.play(); return 1; })()');
  await sleep(1200);

  /* ---------- A. 默认（原调）时移调节点不在链路 ---------- */
  console.log('\n[TEST] A 移调旁路（pitch=1）');
  await js('window.TTActions.setWave("ripple", true); 1');
  await sleep(800);
  const a0 = await js('window.__TTSOUND__()');
  ok(a0.pitchInGraph === false, 'pitchInGraph=false（ScriptProcessor 已摘出链路）');
  ok(Math.abs((a0.pitchTarget ?? 1) - 1) < 1e-6, '音调目标值 = 1.00x');
  const b0 = a0.pitchBlocks;
  await sleep(1500);
  const a1 = await js('window.__TTSOUND__()');
  ok(a1.pitchBlocks === b0, `旁路期间音频回调不执行（blocks ${b0} → ${a1.pitchBlocks}）`);
  ok((await js('window.__TTLEVEL__()')) > 0.01, '旁路后仍有输出电平（声音没断）');

  /* ---------- B. 开移调 + 开波形：回调间隔是否被拖垮 ---------- */
  console.log('\n[TEST] B 移调 1.5x + 波形（star 粒子，最重的一档）');
  await js('window.TTActions.setWave("stars", true); window.tt.soundSet({ pitch: 1.5 }); 1');
  await sleep(1600);
  const b1 = await js('window.__TTSOUND__()');
  ok(b1.pitchInGraph === true, 'pitch ≠ 1 时移调节点被串回链路');
  ok(Math.abs(b1.pitch - 1.5) < 0.06, `pitch 实际比例追到 1.5（${b1.pitch}）`);
  const gap = b1.pitchGap;
  const blockMs = await js('(async () => { const s = window.__TTSOUND__(); return s.pitchBlocks; })()');
  ok(blockMs > 10, `回调在持续执行（blocks=${blockMs}）`);
  ok(gap < 90, `回调最大间隔 ${gap}ms < 90ms（块长 42.7ms，超出说明主线程被堵）`);
  // 纯音 440Hz 检验真实移调倍数（鼓点没有稳定主峰，测不了）
  await js('window.TTActions.playAt(1); 1');
  await sleep(1400);
  const peak = await js('window.__TTPEAK__(500)');
  ok(Math.abs(peak - 660) < 60, `440Hz × 1.5 = ${peak}Hz`);
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0; return 1; })()');

  /* 回到原调：应立刻旁路，且不再有回调 */
  await js('window.tt.soundSet({ pitch: 1 }); 1');
  await sleep(900);
  const b2 = await js('window.__TTSOUND__()');
  ok(b2.pitchInGraph === false, '拖回 1.00x 后自动旁路');
  const b3 = b2.pitchBlocks;
  await sleep(900);
  ok((await js('window.__TTSOUND__()')).pitchBlocks === b3, '旁路后回调停止（不再占主线程）');

  /* ---------- C. 五种波形逐帧耗时 ---------- */
  console.log('\n[TEST] C 单帧绘制耗时');
  const modes = ['bars', 'scope', 'leds', 'ripple', 'stars'];
  for (const m of modes) {
    await js(`window.TTActions.setWave(${JSON.stringify(m)}, true); 1`);
    await sleep(2200);
    const st = await js('window.__TTWAVE__()');
    const okc = st.cost < 8 && !st.slow;
    ok(okc, `${m}: 平均 ${st.cost}ms / 峰值 ${st.costMax}ms / 降帧 ${st.slow ? '已降' : '未降'}`);
    if (st.level !== undefined && st.level < 0.005) console.log('    （注意：电平接近 0，可能没在播放）');
  }
  const stFinal = await js('window.__TTWAVE__()');
  ok(stFinal.dpr <= 1.5, `画布 dpr=${stFinal.dpr}（≤1.5，减少合成面积）`);

  /* ---------- D. 对话框内点击不再抬整组 ---------- */
  console.log('\n[TEST] D 抬窗范围');
  await js('window.TTActions.setWave("off", true); 1');
  raises.length = 0;
  await js(`window.tt.dialogOpen('sound'); 1`);
  await sleep(1400);
  const dlg = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=dialog'));
  ok(!!dlg, '音效对话框已打开');
  if (dlg) {
    await dlg.webContents.executeJavaScript(
      `['so-chips','so-off','so-pitch-reset','so-sur'].forEach((id)=>{const el=document.getElementById(id); if(el) el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));}); 1`
    ).catch(() => {});
    await sleep(700);
    ok(!raises.includes('dialog'), `对话框内 mousedown 不发抬组信号（收到：${JSON.stringify(raises)}）`);
    // 对话框里点一下真正的按钮，也不该让主窗变成焦点窗
    await dlg.webContents.executeJavaScript(`document.getElementById('so-close').click(); 1`).catch(() => {});
    await sleep(600);
  }
  raises.length = 0;
  await w.webContents.executeJavaScript(`document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})); 1`);
  await sleep(400);
  ok(raises.includes('main'), '主窗内 mousedown 仍然发抬组信号（原有功能保留）');

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.log('FATAL', e); app.exit(2); });
