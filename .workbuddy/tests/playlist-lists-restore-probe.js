process.stdout.on('error', () => {});
// 验证：新版多列表存档启动恢复（收藏为当前列表、自定义列表、当前曲与高亮、收藏标记）
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/pllists2';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
const audioDir = path.join(OUT, 'audio');
fs.mkdirSync(audioDir, { recursive: true });
const mk = (title, artist, i) => {
  const p = path.join(audioDir, `${i} ${title}.mp3`);
  fs.writeFileSync(p, '');
  return { path: p, title, artist, duration: '03:00' };
};
const s = [mk('晴天', '周杰伦', 1), mk('稻香', '周杰伦', 2), mk('Hello', 'Adele', 3), mk('光年之外', 'G.E.M. 邓紫棋', 4)];
fs.writeFileSync(path.join(OUT, 'player-state.json'), JSON.stringify({
  version: 2,
  playlist: [s[0], s[1]],                       // 兼容字段（当前列表）
  lists: [
    { id: 'fav', name: '收藏', builtin: 'fav', items: [s[1], s[3], s[2]] },
    { id: 'default', name: '默认', builtin: 'default', items: [s[0], s[1], s[2]] },
    { id: 'l_road', name: '开车听', items: [s[3]] },
  ],
  activeList: 'fav',
  current: 1, mode: 1, volume: 0.55, muted: false, position: 0,
}));
require(path.join(__dirname, '..', '..', 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  PASS', name, extra === undefined ? '' : JSON.stringify(extra)); } else { fail++; console.log('  FAIL', name, extra === undefined ? '' : JSON.stringify(extra)); } };
app.whenReady().then(async () => {
  await sleep(2800);
  const pw = find('win=playlist');
  const pj = (code) => pw.webContents.executeJavaScript(code);
  const st = await pj('window.__TTLIST__()');
  ok('恢复三条列表且当前列表=收藏', st.activeList === 'fav' && st.lists.length === 3 && st.lists[0].count === 3 && st.lists[1].count === 3 && st.lists[2].name === '开车听' && st.lists[2].count === 1, st.lists);
  ok('当前曲在收藏第 2 首（光年之外）且 playingList=fav', st.current === 1 && st.playingList === 'fav' && st.song && st.song.title === '光年之外', { c: st.current, p: st.playingList, song: st.song });
  const ui = await pj(`({
    tree: [...document.querySelectorAll('#pl-tree .pl-tree-item')].map((x) => ({ id: x.dataset.list, name: x.querySelector('.pl-tree-name').textContent, cnt: x.querySelector('.pl-tree-cnt').textContent, active: x.classList.contains('active') })),
    items: [...document.querySelectorAll('#playlist .pl-item')].map((x) => ({ i: +x.dataset.i, cls: x.className, fav: !!x.querySelector('.pl-fav'), name: x.querySelector('.pl-name').textContent.trim() })),
    status: document.getElementById('pl-status').textContent,
  })`);
  ok('树显示 收藏(3 高亮)/默认(3)/开车听(1)', ui.tree.length === 3 && ui.tree[0].active && ui.tree[0].cnt === '3' && ui.tree[2].name === '开车听' && ui.tree[2].cnt === '1', ui.tree);
  ok('收藏列表 3 首全部带 ♥，第 2 行高亮 active', ui.items.length === 3 && ui.items.every((x) => x.fav) && ui.items[1].cls.includes('active') && ui.items[1].name.startsWith('光年之外'), ui.items);
  ok('状态栏：收藏 · 共 3 首 · 正在/当前曲目 2', /^收藏 · 共 3 首 · (正在播放|当前曲目) 2/.test(ui.status), ui.status);
  // 切到开车听，再切回收藏：高亮回到原处
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="l_road"]').click()`);
  await sleep(500);
  let st2 = await pj('window.__TTLIST__()');
  const ui1 = await pj(`({ active: document.querySelectorAll('#playlist .pl-item.active').length, song: (window.__TTLIST__().song || {}).title })`);
  ok('切到开车听：1 首、无 active 高亮、正在放的歌仍是光年之外', st2.activeList === 'l_road' && st2.items.length === 1 && st2.playingList === 'fav' && ui1.active === 0 && ui1.song === '光年之外', { st: { a: st2.activeList, p: st2.playingList, song: st2.song }, ui1 });
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="fav"]').click()`);
  await sleep(500);
  const ui2 = await pj(`({ active: [...document.querySelectorAll('#playlist .pl-item.active')].map((x) => +x.dataset.i) })`);
  ok('切回收藏：高亮回到第 2 行', JSON.stringify(ui2.active) === JSON.stringify([1]), ui2.active);
  console.log(`RESULT pass=${pass} fail=${fail}`);
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
