process.stdout.on('error', () => {});
// 多列表/收藏 界面截图（经典列表树、歌曲右键、列表管理菜单、命名弹窗、皮肤列表条与菜单）
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/plshot';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
const audioDir = path.join(OUT, 'audio');
fs.mkdirSync(audioDir, { recursive: true });
const mk = (t, a, d, i) => { const p = path.join(audioDir, `${String(i).padStart(2, '0')} ${t}.mp3`); fs.writeFileSync(p, ''); return { path: p, title: t, artist: a, duration: d }; };
const S = [
  mk('晴天', '周杰伦', '04:29', 1), mk('稻香', '周杰伦', '03:43', 2), mk('大风在刮大雪在下', '六小乐', '03:31', 3),
  mk('夜曲', '周杰伦', '03:46', 4), mk('七里香', '周杰伦', '04:59', 5), mk('光年之外', 'G.E.M. 邓紫棋', '04:02', 6),
  mk('泡沫', 'G.E.M. 邓紫棋', '04:18', 7), mk('Hello', 'Adele', '04:55', 8), mk('Rolling in the Deep', 'Adele', '03:48', 9),
];
fs.writeFileSync(path.join(OUT, 'player-state.json'), JSON.stringify({
  version: 2,
  playlist: S.slice(0, 8),
  lists: [
    { id: 'fav', name: '收藏', builtin: 'fav', items: [S[0], S[2], S[5]] },
    { id: 'default', name: '默认', builtin: 'default', items: S.slice(0, 8) },
    { id: 'l_run', name: '夜跑歌单', items: S.slice(2, 7) },
    { id: 'l_car', name: '开车听', items: [S[1], S[7]] },
  ],
  activeList: 'default',
  current: 1, mode: 0, volume: 0.7, muted: false, position: 0,
}));
require(path.join(__dirname, '..', '..', 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));
app.whenReady().then(async () => {
  await sleep(2600);
  const mw = find('win=main');
  const pw = find('win=playlist');
  const pj = (c) => pw.webContents.executeJavaScript(c);
  const mj = (c) => mw.webContents.executeJavaScript(c);
  const shot = async (name) => { await sleep(380); fs.writeFileSync(path.join(OUT, name), (await pw.webContents.capturePage()).toPNG()); };
  // 1 经典：默认列表 + 歌曲右键菜单
  await pj(`(() => { const it = document.querySelector('#playlist .pl-item[data-i="2"]'); const r = it.getBoundingClientRect(); it.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left + 34), clientY: Math.round(r.top + 9) })); })()`);
  await shot('classic-context.png');
  await pj(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  await sleep(200);
  // 2 经典：收藏列表（树高亮 + 行内 ♥）
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="fav"]').click()`);
  await sleep(400);
  await pj(`(() => { const it = document.querySelector('#playlist .pl-item[data-i="1"]'); it.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()`);
  await sleep(250);
  await shot('classic-fav.png');
  // 3 经典：夜跑歌单 + 工具条「列表」菜单
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="l_run"]').click()`);
  await sleep(400);
  await pj(`document.querySelector('.pl-toolbar button[data-pl="list"]').click()`);
  await shot('classic-listmenu.png');
  await pj(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  await sleep(200);
  // 4 经典：新建列表弹窗
  await pj(`document.querySelector('#pl-tree .pl-tree-add').click()`);
  await sleep(320);
  pw.webContents.insertText('清晨散步');
  await shot('classic-modal.png');
  await pj(`document.querySelector('.list-modal .lm-cancel').click()`);
  await sleep(250);
  // 5 皮肤 F1：列表条
  const skins = await mj('window.tt.skinList()');
  const f1 = skins.find((s) => /F1/.test(s.name)) || skins[0];
  await mj(`window.tt.dialogOpen('skin', '__classic__')`);
  await sleep(700);
  const dw = find('win=dialog');
  await dw.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(f1.id)})`);
  await sleep(3000);
  await shot('skin-listbar.png');
  // 6 皮肤：点列表条打开的菜单
  await pj(`document.getElementById('skn-listbar').click()`);
  await shot('skin-listmenu.png');
  await pj(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  await sleep(200);
  // 7 皮肤：切到收藏
  await pj(`document.getElementById('skn-listbar').click()`);
  await sleep(250);
  await pj(`(() => { const it = [...document.querySelectorAll('.panel-menu .pm-item')].find((x) => x.textContent.includes('♥ 收藏')); it.click(); })()`);
  await sleep(450);
  await shot('skin-fav.png');
  console.log('SHOT_DONE');
  app.exit(0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
