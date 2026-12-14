process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const OUT = '/tmp/soundtest';
fs.rmSync(OUT + '/userdata2', { recursive: true, force: true });
fs.mkdirSync(OUT + '/userdata2', { recursive: true });
process.env.TTPLAYER_USERDATA = OUT + '/userdata2';
app.setPath('userData', OUT + '/userdata2');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('mute-audio');   // 不真出声，但仍走完整音频图

const ROOT = '/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23';
require(path.join(ROOT, 'main.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[TEST]', ...a);

app.whenReady().then(async () => {
  let mainWin = null;
  for (let i = 0; i < 40; i++) {
    mainWin = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('win=main'));
    if (mainWin) break;
    await sleep(300);
  }
  if (!mainWin) { log('no main'); app.exit(2); return; }
  await sleep(600);

  const js = (code) => mainWin.webContents.executeJavaScript(code);

  // 注意：addFiles 遇到空列表会自动开播，这里绝不能再调 play()（那是播放/暂停切换）
  await js(`window.TTActions.addFiles(['/tmp/soundtest/tone.wav']); 1`);
  await sleep(1200);
  if (await js(`document.getElementById('audio').paused`)) await js(`window.TTActions.play(); 1`);
  await sleep(900);
  const st0 = await js(`({ t: document.getElementById('audio').currentTime, paused: document.getElementById('audio').paused })`);
  log('play state', JSON.stringify(st0));

  await js(`window.TTActions.setMode(1); 1`);   // 循环播放，保证每项测量都有声
  const setPreset = async (id) => {
    // 每条预设都从 0.5s 处开始量，避免长尾/静音段影响
    await js(`document.getElementById('audio').currentTime = 0.5; 1`);
    await js(`window.tt.soundSet({id:${JSON.stringify(id)}})`);
    await sleep(1100);                    // 等 IR decode + 增益平滑
  };

  // 逐预设量最终输出电平（analyser 在 destination 之前，干声+湿声都经过它）
  for (const id of ['none', 'church', 'hall', 'dining', 'spreader', 'stereo', 'telephone', 'matrix1', 'matrix2', 'cardiod', 'magnetic', 'spring', 'living']) {
    await setPreset(id);
    const st = await js(`window.__TTSOUND__()`);
    const lvl = await js(`window.__TTLEVEL__(160)`);
    log(id.padEnd(9), 'ir', (st.irDur ? st.irDur.toFixed(2) + 's' : '-').padEnd(7), 'ch', String(st.irCh).padEnd(2),
      'dry', String(st.dry).padEnd(5), 'wet', String(st.wet).padEnd(5), '→ 电平', lvl);
  }

  // EQ 开关与混响共用一条链路：开 EQ 后混响与声音都还在
  await js(`document.getElementById('eq-toggle').click(); 1`);
  await sleep(900);
  const st2 = await js(`window.__TTSOUND__()`);
  const lvl2 = await js(`window.__TTLEVEL__(160)`);
  log('EQ on：', JSON.stringify({ eqOn: st2.eqOn, ir: st2.irDur, dry: st2.dry, wet: st2.wet }), '电平', lvl2);

  await js(`document.getElementById('eq-toggle').click(); 1`);
  await sleep(700);
  const lvl3 = await js(`window.__TTLEVEL__(160)`);
  log('EQ off 电平', lvl3);

  app.exit(0);
});
