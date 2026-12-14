process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/discrot';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
require('/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23/main.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes(kw));

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) { w = find('win=main'); if (w) break; await sleep(300); }
  await sleep(900);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('window.TTActions.addFiles(["/tmp/tt-audio/稻香 - 周杰伦.wav"]); 1');
  await sleep(1400);
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1500);
  const lw = find('win=lyric');
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('(() => { const a = document.getElementById("audio"); a.play(); return 1; })()');
  await sleep(4000);
  await js('window.TTActions.pause(); 1').catch(() => {});
  await sleep(500);

  // 读数：sweep 的 bbox / 屏幕矩形 / 计算出的 transform-origin / 每圈 dash
  console.log('GEO', JSON.stringify(await ljs(`(() => {
    const svg = document.querySelector('.lrc-staff');
    const sw = document.querySelector('.lrc-sweep');
    const rail = document.querySelector('.lrc-staff-rail');
    const cs = getComputedStyle(sw);
    const c0 = sw.querySelector('.lrc-bar');
    const r0 = rail.querySelector('circle');
    const rect = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left*10)/10, Math.round(r.top*10)/10, Math.round(r.width*10)/10, Math.round(r.height*10)/10]; };
    return {
      svg: rect(svg), sw: rect(sw), bar: rect(c0), rail: rect(r0),
      origin: cs.transformOrigin, tbox: cs.transformBox, anim: cs.animationName,
      bbox: (() => { const b = sw.getBBox(); return [b.x, b.y, b.width, b.height].map(v => Math.round(v*100)/100); })(),
      dash0: [c0.getAttribute('stroke-dasharray'), c0.getAttribute('stroke-dashoffset'), c0.getAttribute('r')],
      circles: [...rail.querySelectorAll('circle')].map(c => c.getAttribute('r')),
    };
  })()`)));

  // 冻结动画，手摇不同角度各截一张
  const discRect = await ljs(`(() => { const r = document.querySelector('.lrc-disc').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })()`);
  console.log('DISC', JSON.stringify(discRect));
  await ljs(`(() => { const sw = document.querySelector('.lrc-sweep'); sw.style.animation = 'none'; window.__setRot = (d) => { sw.style.transform = 'rotate(' + d + 'deg)'; }; return 1; })()`);
  for (const deg of [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]) {
    await ljs(`window.__setRot(${deg}); 1`);
    await sleep(200);
    const rr = await ljs(`(() => { const b = document.querySelectorAll('.lrc-staff .lrc-bar')[0].getBoundingClientRect(); const s = document.querySelector('.lrc-staff').getBoundingClientRect(); return [Math.round((b.left + b.width/2 - s.left - s.width/2)*100)/100, Math.round((b.top + b.height/2 - s.top - s.height/2)*100)/100, Math.round(b.width*10)/10]; })()`);
    console.log('ROT', deg, JSON.stringify(rr));
    fs.writeFileSync(`${OUT}/r${String(deg).padStart(3, '0')}.png`, (await lw.capturePage()).toPNG());
  }
  fs.writeFileSync(`${OUT}/meta.json`, JSON.stringify(discRect));
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.message); app.exit(2); });
