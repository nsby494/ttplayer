process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/discshot';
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
const TRACK = '/tmp/tt-audio/稻香 - 周杰伦.wav';

app.whenReady().then(async () => {
  let main = null;
  for (let i = 0; i < 50; i++) { main = find('win=main'); if (main) break; await sleep(300); }
  await sleep(1200);
  const js = (c) => main.webContents.executeJavaScript(c).catch(() => null);
  await js(`window.TTActions.addFiles([${JSON.stringify(TRACK)}]); 1`);
  await sleep(900);
  await js('(() => { const a = document.getElementById("audio"); a.loop = true; a.play(); return 1; })()');
  await js('window.tt.panel("lyric", true); window.tt.panel("playlist", true); 1');
  for (let i = 0; i < 30; i++) {
    const c = await js('window.__TTCOVER__()');
    if (c && c.len > 1000) break;
    await sleep(700);
  }
  await sleep(1600);
  const lyr = find('win=lyric');
  const pl = find('win=playlist');
  fs.writeFileSync(`${OUT}/01-classic-lyric.png`, (await lyr.capturePage()).toPNG());

  // 换 F1 皮肤，把列表窗拉大
  const skins = await js('window.tt.skinList()');
  const f1 = (skins || []).find((s) => /F1/i.test(s.name || s.id || ''));
  const pickSkin = async (id) => {
    await js(`window.tt.dialogOpen('skin', ${JSON.stringify(id)}); 1`);
    await sleep(1300);
    const d = find('win=dialog');
    if (d) await d.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(id)}); 1`).catch(() => {});
    await sleep(2400);
  };
  await pickSkin(f1.id);
  await sleep(600);
  fs.writeFileSync(`${OUT}/02-f1-playlist.png`, (await pl.capturePage()).toPNG());
  const [w0, h0] = pl.getContentSize();
  pl.setContentSize(w0 + 100, h0 + 90);
  await sleep(900);
  fs.writeFileSync(`${OUT}/03-f1-playlist-big.png`, (await pl.capturePage()).toPNG());
  const [lw, lh] = lyr.getContentSize();
  lyr.setContentSize(lw + 70, lh + 80);
  await sleep(900);
  fs.writeFileSync(`${OUT}/04-f1-lyric-big.png`, (await lyr.capturePage()).toPNG());

  const ipad = (skins || []).find((s) => /ipad/i.test(s.name || s.id || ''));
  if (ipad) {
    await pickSkin(ipad.id);
    await sleep(600);
    const [w2, h2] = pl.getContentSize();
    pl.setContentSize(w2 + 80, h2 + 70);
    await sleep(900);
    fs.writeFileSync(`${OUT}/05-ipad-playlist-big.png`, (await pl.capturePage()).toPNG());
    fs.writeFileSync(`${OUT}/06-ipad-lyric.png`, (await lyr.capturePage()).toPNG());
  }
  console.log('done');
  app.exit(0);
}).catch((e) => { console.log('FATAL', e); app.exit(2); });
