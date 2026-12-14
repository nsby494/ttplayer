process.stdout.on('error', () => {});
// 截图 + 断言：运行中 经典 → F1 → Neutral → 切回经典，四个窗口（主/列表/均衡器/歌词）全部同步
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/skinshot';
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
fs.writeFileSync(path.join(OUT, 'player-state.json'), JSON.stringify({ playlist, current: -1, selected: 0, mode: 0, volume: 0.7, muted: false, position: 0 }));

require(path.join(__dirname, '..', '..', 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));

async function stateOf(w) {
  return w.webContents.executeJavaScript(`(() => { const h = document.documentElement; return { skn: h.classList.contains('skn-mode'), boot: h.classList.contains('booting'), w: innerWidth, h: innerHeight, cls: document.getElementById('skn-list') ? document.getElementById('skn-list').className : '' }; })()`).catch(() => null);
}
async function snap(tag) {
  const res = {};
  for (const role of ['main', 'playlist', 'eq', 'lyric']) {
    const w = find('win=' + role);
    if (!w) continue;
    const s = await stateOf(w);
    const b = w.getBounds();
    res[role] = { skn: s && s.skn, w: b.width, h: b.height, vis: w.isVisible() };
    fs.writeFileSync(path.join(OUT, `shot_${tag}_${role}.png`), (await w.webContents.capturePage()).toPNG());
  }
  console.log('SNAP', tag, JSON.stringify(res));
  return res;
}
async function pick(mw, id) {
  await mw.webContents.executeJavaScript(`window.tt.dialogOpen('skin', '__classic__')`);
  await sleep(700);
  const dw = find('win=dialog');
  await dw.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(id)})`);
  await sleep(3000);
}

app.whenReady().then(async () => {
  await sleep(2400);
  const mw = find('win=main');
  await mw.webContents.executeJavaScript(`window.tt.panel('eq', true); window.tt.panel('lyric', true);`);
  await sleep(1200);
  await snap('classic');
  const list = await mw.webContents.executeJavaScript('window.tt.skinList()');
  const f1 = list.find((s) => /F1/.test(s.name)) || list[0];
  const neutral = list.find((s) => /Neutral/.test(s.name)) || list[1];
  await pick(mw, f1.id);
  await sleep(600);
  await snap('f1');
  await pick(mw, neutral.id);
  await sleep(300);
  await snap('neutral');
  await pick(mw, '__classic__');
  await sleep(1400);
  await snap('back');
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
