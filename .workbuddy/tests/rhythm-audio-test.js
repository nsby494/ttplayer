process.stdout.on('error', () => {});

/* 节奏感 + 配色 + 音效窗（移调 / 3D 环绕）验证
   1. 120BPM 鼓点驱动：重拍检测次数应≈2/秒，涟漪放圈、星云爆发
   2. 5 种波形在重拍下都有反应（截图目检）
   3. 配色：canvas 取像素验证实际色相变化 + 菜单项 + 写盘
   4. 移调：440Hz 纯音 → 1.5x 后主峰≈660Hz、0.75x 后≈330Hz（真测频谱）
   5. 3D 环绕：路由切换、声源在动、仍有输出电平
   6. 音效窗：文案与控件齐全、内容不溢出（截图） */

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/rhythm';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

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

  await js(`window.TTActions.addFiles([${JSON.stringify(BEAT)}]); 1`);
  await sleep(1400);
  // 循环播放：测试音频只有 8 秒，顺序播放会播完静音，后面的波形就全是"合成呼吸"了
  await js('window.TTActions.setMode(1); 1');
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0; a.play(); return 1; })()');
  await sleep(1200);

  /* ---------- 1. 重拍检测 ---------- */
  console.log('\n[TEST] 节奏检测（120BPM 鼓点，实测 5 秒）');
  await js(`window.TTActions.setWave('ripple', true); 1`);
  await sleep(500);
  const b0 = await js('window.__TTWAVEBEATS__()');
  const t0 = Date.now();
  let ringsSeen = 0;
  for (let i = 0; i < 10; i++) {
    await sleep(500);
    const st = await js('window.__TTWAVE__()');
    ringsSeen = Math.max(ringsSeen, st.rings || 0);
  }
  const b1 = await js('window.__TTWAVEBEATS__()');
  const secs = (Date.now() - t0) / 1000;
  const bpm = Math.round(((b1 - b0) / secs) * 60);
  console.log(`  重拍 ${b1 - b0} 次 / ${secs.toFixed(1)}s → 约 ${bpm} BPM（真值 120）· 涟漪圈峰值 ${ringsSeen}`);
  ok(b1 - b0 >= 5, '5 秒内检测到足够多的重拍（不是死画面）');
  ok(Math.abs(bpm - 120) <= 32, `实测节拍 ${bpm} BPM 与 120 相符（±32）`);
  ok(ringsSeen >= 1, '重拍会放出声浪圈');

  /* ---------- 2. 5 种波形 + 截图 ---------- */
  console.log('\n[TEST] 5 种波形在重拍下的表现');
  const MODES = ['bars', 'scope', 'leds', 'ripple', 'stars'];
  for (const m of MODES) {
    await js(`window.TTActions.setWave(${JSON.stringify(m)}, true); 1`);
    // 每换一种都从头播：保证截图里是"真在放歌"的反应，而不是放完之后的呼吸动画
    await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0.4; if (a.paused) a.play(); return 1; })()');
    const bStart = await js('window.__TTWAVEBEATS__()');
    await sleep(1600);
    const st = await js('window.__TTWAVE__()');
    st.newBeats = st.beats - bStart;
    const png = await w.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, m + '.png'), png.toPNG());
    console.log(`  ${m.padEnd(6)} level:${st.level} beat:${st.beat} 本段重拍:${st.newBeats} 粒子:${st.particles} 圈:${st.rings}`);
    ok(st.on && !st.hidden, `${m} 画布在跑且可见`);
    ok(st.newBeats >= 1, `${m} 切换后仍在检测重拍（有新拍）`);
    if (m === 'stars') ok(st.particles > 8, '粒子星云有粒子（含重拍爆发）');
    if (m === 'ripple') ok(st.rings >= 0, '涟漪圈数组可用');
  }

  /* ---------- 3. 配色 ---------- */
  console.log('\n[TEST] 波形配色');
  const stat = `(() => {
    const cv = document.getElementById('wave-canvas');
    const cx = cv.getContext('2d');
    const d = cx.getImageData(0, 0, cv.width, cv.height).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 8) continue; r += d[i]; g += d[i + 1]; b += d[i + 2]; n += 1; }
    n = Math.max(1, n);
    return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n), n };
  })()`;
  await js(`window.TTActions.setWave('bars', true); 1`);
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0.4; if (a.paused) a.play(); return 1; })()');
  await js(`window.TTActions.setWaveColor('cyan', true); 1`);
  await sleep(900);
  const cyan = await js(stat);
  await js(`window.TTActions.setWaveColor('lava', true); 1`);
  await sleep(900);
  const lava = await js(stat);
  await js(`window.TTActions.setWaveColor('emerald', true); 1`);
  await sleep(900);
  const emerald = await js(stat);
  console.log('  cyan   RGB', JSON.stringify(cyan));
  console.log('  lava   RGB', JSON.stringify(lava));
  console.log('  emerald RGB', JSON.stringify(emerald));
  ok(cyan.b > cyan.r, '冰蓝：蓝通道明显高于红');
  ok(lava.r > lava.b + 20, '熔岩：红通道明显高于蓝');
  ok(emerald.g > emerald.r && emerald.g > emerald.b, '翠绿：绿通道最高');

  const savedColor = await js('window.tt.playerLoad()');
  console.log('  存盘 waveColor =', savedColor && savedColor.waveColor);
  ok(savedColor && savedColor.waveColor === 'emerald', '配色已写盘（重开能读回）');

  const colorMenu = await js(`window.__TTMENU__('wavecolor')`);
  console.log('  子菜单:', JSON.stringify(colorMenu));
  ok(Array.isArray(colorMenu) && colorMenu.length === 6, '「波形颜色」有 6 个配色项');

  /* ---------- 4. 移调 ---------- */
  console.log('\n[TEST] 音调升降（440Hz 纯音 → 主峰频率）');
  await js(`window.TTActions.addFiles([${JSON.stringify(TONE)}]); 1`);
  await sleep(800);
  const nTrack = await js('document.querySelectorAll(".pl-item").length');
  await js(`window.TTActions.playAt(${nTrack - 1}); 1`);
  await sleep(1500);
  const p00 = await js('window.__TTPEAK__(420)');
  await js('window.tt.soundSet({ pitch: 1.5 })');
  await sleep(1100);
  const p15 = await js('window.__TTPEAK__(420)');
  const so15 = await js('window.__TTSOUND__()');
  await js('window.tt.soundSet({ pitch: 0.75 })');
  await sleep(1100);
  const p075 = await js('window.__TTPEAK__(420)');
  await js('window.tt.soundSet({ pitch: 1 })');
  await sleep(700);
  console.log(`  原调 ${p00}Hz · 1.50x → ${p15}Hz（比值 ${(p15 / p00).toFixed(2)}）· 0.75x → ${p075}Hz（比值 ${(p075 / p00).toFixed(2)}）`);
  console.log('  移调器内部比例:', so15.pitch, '目标:', so15.pitchTarget);
  ok(Math.abs(p00 - 440) < 40, `原调主峰 ≈440Hz（实测 ${p00}）`);
  ok(Math.abs(p15 / p00 - 1.5) < 0.10, '1.5x 后主峰上移约 1.5 倍');
  ok(Math.abs(p075 / p00 - 0.75) < 0.08, '0.75x 后主峰下移约 0.75 倍');
  ok(!!so15.pitch && Math.abs(so15.pitch - 1.5) < 0.06, '移调器比例已跟到目标值');

  /* ---------- 5. 3D 环绕 ---------- */
  console.log('\n[TEST] 3D 立体环绕');
  await js('window.tt.soundSet({ surOn: true, surSpeed: 70, surDist: 40 })');
  await sleep(600);
  const s1 = await js('window.__TTSOUND__()');
  await sleep(900);
  const s2 = await js('window.__TTSOUND__()');
  const lv3d = await js('window.__TTLEVEL__(300)');
  console.log('  第一次位置', JSON.stringify(s1.surPos), '→ 第二次', JSON.stringify(s2.surPos), '电平', lv3d);
  ok(s1.surOn && s1.surTimer, '3D 环绕已开启并起定时器');
  ok(s1.routed3d, '混音已改道进 HRTF 判位器');
  ok(s1.surPos && s2.surPos && (s1.surPos.x !== s2.surPos.x || s1.surPos.z !== s2.surPos.z), '声源位置在绕圈（前后左右会变）');
  ok(lv3d > 0.01, '进 HRTF 后仍有输出（没被绕没）');
  await js('window.tt.soundSet({ surOn: false })');
  await sleep(500);
  const s3 = await js('window.__TTSOUND__()');
  ok(!s3.surOn && !s3.surTimer && !s3.routed3d, '关闭后停表并恢复直连');
  await js('window.tt.soundSet({ surSpeed: 25, surDist: 5, pitch: 1 })');

  /* ---------- 6. 音效窗 ---------- */
  console.log('\n[TEST] 音效窗（按参考图补齐文案与控件）');
  await js('window.TTActions.showSound(); 1');
  await sleep(1600);
  const dlg = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('kind=sound'));
  ok(!!dlg, '音效窗已打开');
  if (dlg) {
    const djs = (c) => dlg.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
    const info = await djs(`(() => {
      const box = document.querySelector('.so-body');
      const txt = box ? box.innerText : '';
      return {
        txt: txt.replace(/\\n+/g, ' | '),
        need: box ? box.scrollHeight : 0,
        have: box ? box.clientHeight : 0,
        chips: document.querySelectorAll('.so-chip').length,
        winH: innerHeight, winW: innerWidth,
        hasPitch: !!document.querySelector('#so-pitch'),
        footBottom: Math.round(document.querySelector('.so-foot').getBoundingClientRect().bottom),
        bodyScroll: document.body.scrollHeight,
        hasSur: !!document.querySelector('#so-sur'),
      };
    })()`);
    console.log('  文案:', info.txt);
    console.log(`  内容高 ${info.need} / 可视 ${info.have} · 窗口 ${info.winW}x${info.winH} · 预设 ${info.chips} 个`);
    console.log(`  末行底部 y=${info.footBottom} · 文档高 ${info.bodyScroll}`);
    ok(info.footBottom <= info.winH - 4, '底部留白不过量（末行没贴边）');
    ok(info.footBottom >= info.winH - 40, '窗口高度贴合内容（不多出一大块空白）');
    ['原声音量（DRY）', '空间混响（WET）', '音调升降调节', '重置原调', '3D 立体环绕（需使用耳机）', '恢复默认', '环绕速度', '声音距离']
      .forEach((t) => ok(info.txt.includes(t), `有「${t}」`));
    ok(info.chips >= 14, '预设按钮齐全（14 个）');
    ok(info.need <= info.have + 2, '内容没有被窗口裁掉');
    // 真的去点那个开关：验证 UI → 主进程 → 主窗音频链这条路是通的
    await djs(`document.getElementById('so-sur').click(); 1`);
    await sleep(700);
    const t1 = await js('window.__TTSOUND__()');
    console.log('  点开关后:', JSON.stringify({ surOn: t1.surOn, timer: t1.surTimer, routed: t1.routed3d }));
    ok(t1.surOn && t1.surTimer && t1.routed3d, '点开关能真的把 3D 环绕接到音频链上');
    await djs(`document.getElementById('so-sur').click(); 1`);
    await sleep(600);
    const t2 = await js('window.__TTSOUND__()');
    ok(!t2.surOn && !t2.routed3d, '再点一次能关掉并恢复直连');
    // 重置原调：拖到 1.4x 再点回 1.00x
    await djs(`(() => { const el = document.getElementById('so-pitch'); el.value = 140; el.dispatchEvent(new Event('input')); return 1; })()`);
    await sleep(500);
    const px = await djs(`document.getElementById('so-pitch-val').textContent`);
    const mx = await js('window.__TTSOUND__().pitchTarget');
    console.log('  拖到 1.40x →', px, '主窗目标', mx);
    ok(px === '1.40x' && Math.abs(mx - 1.4) < 0.01, '拖动音调滑块能传到音频链');
    await djs(`document.getElementById('so-pitch-reset').click(); 1`);
    await sleep(500);
    const pr = await js('window.__TTSOUND__().pitchTarget');
    ok(Math.abs(pr - 1) < 0.01, '「重置原调」回到 1.00x');

    const png = await dlg.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'dialog.png'), png.toPNG());
  }

  console.log('\n[TEST] 重开后配色与波形是否保持');
  w.reload();
  await sleep(2800);
  const after = await js('window.__TTWAVE__()');
  console.log('  重载后:', JSON.stringify({ mode: after.mode, color: after.color, on: after.on }));
  ok(after.color === 'emerald', '重开后配色还是上次选的翠绿');

  console.log(`\n[RESULT] 通过 ${pass} · 失败 ${fail}`);
  app.exit(fail ? 1 : 0);
});
