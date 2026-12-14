process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/sknlyric';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
const ROOT = path.join(__dirname, '..', '..');
require(path.join(ROOT, 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));

app.whenReady().then(async () => {
  let main = null;
  for (let i = 0; i < 50; i++) { main = find('win=main'); if (main) break; await sleep(300); }
  await sleep(1000);
  const js = (c) => main.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('window.TTActions.addFiles(["/tmp/lyrdemo/晴天 - 周杰伦.wav"]); 1');
  await sleep(1400);
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1600);
  const lw = find('win=lyric');
  const ljs = (c) => lw.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  await js('(() => { const a = document.getElementById("audio"); a.currentTime = 0; a.play(); return 1; })()');
  await sleep(2600);
  const skins = (await js('window.tt.skinList()')) || [];
  console.log('SKINS', skins.map((s) => s.name).join(' | '));
  const pickSkin = async (id) => {
    await js(`window.tt.dialogOpen('skin', ${JSON.stringify(id)}); 1`);
    await sleep(1200);
    const d = find('win=kind=skin') || find('win=dialog');
    if (d) await d.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(id)}); 1`).catch(() => {});
    await sleep(2400);
  };
  const probe = () => ljs(`(() => {
    const v = document.getElementById('skn-list');
    const a = v && v.querySelector('.lyric-line.active');
    const d = v && v.querySelector('.lrc-disc');
    const vr = v ? v.getBoundingClientRect() : null;
    const ar = a ? a.getBoundingClientRect() : null;
    const dr = d ? d.getBoundingClientRect() : null;
    return v ? {
      cls: v.className, hasLines: v.classList.contains('has-lines'),
      padVar: getComputedStyle(v).getPropertyValue('--lrc-pad'),
      scrollTop: Math.round(v.scrollTop),
      clientH: v.clientHeight, scrollH: v.scrollHeight,
      offsetW: v.offsetWidth, clientW: v.clientWidth,
      host: [Math.round(vr.left), Math.round(vr.top), Math.round(vr.width), Math.round(vr.height)],
      active: a ? { text: a.textContent.trim().slice(0, 10), cy: Math.round(ar.top + ar.height/2 - vr.top), cx: Math.round(ar.left + ar.width/2 - (vr.left + vr.width/2)), fs: getComputedStyle(a).fontSize } : null,
      disc: d ? { size: Math.round(dr.width), dx: Math.round(dr.left + dr.width/2 - (vr.left+vr.width/2)), dy: Math.round(dr.top + dr.height/2 - vr.top) } : null,
      op: a ? getComputedStyle(a).opacity : null,
    } : null;
  })()`);
  let i = 0;
  const picks = skins.filter((s) => s.id !== '__classic__');
  for (const s of picks) {
    await pickSkin(s.id);
    await sleep(900);
    const p = await probe();
    console.log('SKN', ++i, s.name, JSON.stringify(p));
    fs.writeFileSync(`${OUT}/skn-${String(i).padStart(2, '0')}.png`, (await lw.capturePage()).toPNG());
  }
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
