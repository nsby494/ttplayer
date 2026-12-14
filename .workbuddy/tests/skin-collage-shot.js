process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/skin-collage';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

const SONGS = [
  ['晴天', '周杰伦', '04:29'], ['稻香', '周杰伦', '03:43'], ['大风在刮大雪在下', '六小乐', '03:31'],
  ['Hello', 'Adele', '04:55'], ['夜曲', '周杰伦', '03:46'], ['光年之外', 'G.E.M. 邓紫棋', '04:02'],
];
const audioDir = path.join(OUT, 'audio');
fs.mkdirSync(audioDir, { recursive: true });
const playlist = SONGS.map(([title, artist, duration], i) => {
  const p = path.join(audioDir, `${String(i + 1).padStart(2, '0')} ${title}.mp3`);
  fs.writeFileSync(p, '');
  return { path: p, title, artist, duration, missing: false };
});
fs.writeFileSync(path.join(OUT, 'player-state.json'), JSON.stringify({ playlist, current: 0, selected: 0, mode: 0, volume: 0.7, muted: false, position: 0 }));

require(path.join(__dirname, '..', '..', 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));

async function pick(mw, id) {
  await mw.webContents.executeJavaScript(`window.tt.dialogOpen('skin', '__classic__')`);
  await sleep(700);
  const dw = find('win=dialog');
  await dw.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(id)})`);
  await sleep(3200);
}

app.whenReady().then(async () => {
  await sleep(2400);
  const list = await find('win=main').webContents.executeJavaScript('window.tt.skinList()');
  console.log('SKINS', list.map((s) => s.name).join(' | '));
  // 6 款视觉差异大的皮肤
  const picks = [
    ['f1', /F1/i],
    ['hl2', /Half-Life/i],
    ['ipad', /ipad/i],
    ['itunes', /iTunes/i],
    ['lcd', /LCD/i],
    ['metal', /金属特质/],
  ];
  for (const [tag, re] of picks) {
    const s = list.find((x) => re.test(x.name));
    if (!s) { console.log('MISS', tag); continue; }
    let mw = find('win=main');
    await pick(mw, s.id);
    mw = find('win=main');
    const shot = (await mw.webContents.capturePage()).toPNG();
    fs.writeFileSync(path.join(OUT, `${tag}.png`), shot);
    const st = await mw.webContents.executeJavaScript(`(() => { const b=document.body.getBoundingClientRect(); return { w:innerWidth, h:innerHeight, skn:document.documentElement.classList.contains('skn-mode') }; })()`);
    console.log('SNAP', tag, s.name, JSON.stringify(st));
  }
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
