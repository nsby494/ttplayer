process.stdout.on('error', () => {});
// 验证：多播放列表 + 收藏（经典 / 皮肤两套界面）
// 涵盖：旧存档迁移、列表树切换、歌曲右键收藏/取消收藏、新建/重命名/删除/清空列表、
//       右键「添加到列表」、列表管理菜单、保存列表（导出 m3u8）、播放归属与切歌、
//       皮肤模式列表条与工具条入口、存档落盘。
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/pllists';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
process.env.TT_EXPORT_TO = path.join(OUT, 'exported.m3u8');
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

const SONGS = [
  ['晴天', '周杰伦', '04:29'],
  ['稻香', '周杰伦', '03:43'],
  ['大风在刮大雪在下', '六小乐', '03:31'],
  ['Hello', 'Adele', '04:55'],
  ['光年之外', 'G.E.M. 邓紫棋', '04:02'],
];
const audioDir = path.join(OUT, 'audio');
fs.mkdirSync(audioDir, { recursive: true });
const playlist = SONGS.map(([title, artist, duration], i) => {
  const p = path.join(audioDir, `${String(i + 1).padStart(2, '0')} ${title}.mp3`);
  fs.writeFileSync(p, '');
  return { path: p, title, artist, duration, missing: false };
});
// 故意写旧版存档（只有一份 playlist）：验证迁移成「默认」+ 自动补出「收藏」
fs.writeFileSync(path.join(OUT, 'player-state.json'), JSON.stringify({
  version: 1, playlist, current: -1, selected: -1, mode: 0, volume: 0.7, muted: false, position: 0,
}));
const STATE_FILE = path.join(OUT, 'player-state.json');
const readState = () => JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));

const ROOT = path.join(__dirname, '..', '..');
require(path.join(ROOT, 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  PASS', name, extra === undefined ? '' : JSON.stringify(extra)); } else { fail++; console.log('  FAIL', name, extra === undefined ? '' : JSON.stringify(extra)); } };

app.whenReady().then(async () => {
  await sleep(2800);
  const mw = find('win=main');
  const pw = find('win=playlist');
  const pj = (code) => pw.webContents.executeJavaScript(code);
  const mj = (code) => mw.webContents.executeJavaScript(code);
  const list = () => pj('window.__TTLIST__()');
  const menuItems = () => pj(`[...document.querySelectorAll('.panel-menu .pm-item')].map((x) => x.textContent.trim())`);
  const clickMenu = async (label) => {
    const ok2 = await pj(`(() => { const it = [...document.querySelectorAll('.panel-menu .pm-item')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!it) return false; it.click(); return true; })()`);
    await sleep(320);
    return ok2;
  };
  const rightClickRow = async (sel, i) => {
    await pj(`(() => { const it = document.querySelector(${JSON.stringify(sel + ' .pl-item[data-i="' + i + '"]')}); const r = it.getBoundingClientRect(); it.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left + 30), clientY: Math.round(r.top + 8) })); })()`);
    await sleep(220);
  };
  const closeMenu = async () => { await pj(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`); await sleep(120); };

  console.log('== 经典：初始结构（旧存档迁移） ==');
  let st = await list();
  ok('旧存档迁移：默认 5 首 + 自动补出收藏(0)', st.activeList === 'default' && st.lists.length === 2
    && st.lists[0].id === 'fav' && st.lists[0].name === '收藏' && st.lists[0].count === 0 && st.lists[0].builtin === 'fav'
    && st.lists[1].id === 'default' && st.lists[1].name === '默认' && st.lists[1].count === 5, st.lists);
  let ui = await pj(`({ tree: [...document.querySelectorAll('#pl-tree .pl-tree-item')].map((x) => ({ id: x.dataset.list, name: x.querySelector('.pl-tree-name').textContent, cnt: x.querySelector('.pl-tree-cnt').textContent, active: x.classList.contains('active') })), add: !!document.querySelector('#pl-tree .pl-tree-add'), items: document.querySelectorAll('#playlist .pl-item').length, status: document.getElementById('pl-status').textContent })`);
  ok('列表树显示 收藏/默认 且默认高亮 + 新建按钮', ui.tree.length === 2 && ui.tree[0].name === '收藏' && ui.tree[1].name === '默认' && ui.tree[1].active && ui.add && ui.tree[1].cnt === '5', ui.tree);
  ok('默认列表 5 首、状态栏带列表名', ui.items === 5 && /^默认 · 共 5 首/.test(ui.status), ui.status);

  console.log('== 经典：切换到收藏（空态） ==');
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="fav"]').click()`);
  await sleep(350);
  st = await list();
  ui = await pj(`({ empty: (document.querySelector('#playlist .lyric-empty') || {}).textContent || '', status: document.getElementById('pl-status').textContent, active: document.querySelector('#pl-tree .pl-tree-item.active').dataset.list })`);
  ok('点收藏切到收藏列表，空态给出右键提示', st.activeList === 'fav' && ui.active === 'fav' && /收藏列表为空/.test(ui.empty) && /添加到收藏/.test(ui.empty), ui);
  ok('收藏状态栏：收藏 · 共 0 首', /^收藏 · 共 0 首/.test(ui.status), ui.status);

  console.log('== 经典：歌曲右键 → 添加到收藏 ==');
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="default"]').click()`);
  await sleep(350);
  await rightClickRow('#playlist', 0);
  let mi = await menuItems();
  ok('歌曲右键菜单含 播放/添加到收藏/删除（此时还没有其它列表可添加）', mi.includes('播放') && mi.includes('添加到收藏♥') && mi.some((x) => x.startsWith('从当前列表删除')) && !mi.some((x) => x.startsWith('默认')), mi);
  let clicked = await clickMenu('添加到收藏');
  await sleep(300);
  st = await list();
  ui = await pj(`({ favMark: document.querySelectorAll('#playlist .pl-fav').length, toast: (document.querySelector('.pl-toast') || {}).textContent || '', toastShow: !!document.querySelector('.pl-toast.show'), favCnt: document.querySelector('#pl-tree .pl-tree-item[data-list="fav"] .pl-tree-cnt').textContent })`);
  ok('右键添加到收藏成功：收藏 +1、行上出现 ♥、提示 toast', clicked && st.lists[0].count === 1 && st.items[0].fav === true && ui.favMark === 1 && ui.toastShow && /已添加到收藏/.test(ui.toast) && ui.favCnt === '1', ui);
  // 再加第二首（列表中间，验证按路径收藏而非按下标）
  await rightClickRow('#playlist', 2);
  await clickMenu('添加到收藏');
  await sleep(250);
  // 重复添加应切换为移除：再次右键第 0 首应显示「从收藏中移除」
  await rightClickRow('#playlist', 0);
  mi = await menuItems();
  ok('已收藏的歌右键显示「从收藏中移除」', mi.some((x) => x.startsWith('从收藏中移除')), mi);
  await closeMenu();

  console.log('== 经典：收藏列表内容与移除 ==');
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="fav"]').click()`);
  await sleep(350);
  st = await list();
  ui = await pj(`({ titles: [...document.querySelectorAll('#playlist .pl-item .pl-name')].map((x) => x.textContent.trim()), favMarks: document.querySelectorAll('#playlist .pl-fav').length, status: document.getElementById('pl-status').textContent })`);
  ok('收藏列表含 晴天 与 大风在刮大雪在下，行内都有 ♥', st.activeList === 'fav' && st.lists[0].count === 2 && ui.titles[0].startsWith('晴天') && ui.titles[1].startsWith('大风在刮大雪在下') && ui.favMarks === 2, ui.titles);
  await rightClickRow('#playlist', 0);
  mi = await menuItems();
  // 当前就在收藏列表：菜单里不应再有「添加到列表 → 收藏」；移除第一首
  await clickMenu('从收藏中移除');
  await sleep(300);
  st = await list();
  ui = await pj(`({ titles: [...document.querySelectorAll('#playlist .pl-item .pl-name')].map((x) => x.textContent.trim()) })`);
  ok('在收藏里右键移除：剩 1 首（大风在刮大雪在下）', st.lists[0].count === 1 && ui.titles.length === 1 && ui.titles[0].startsWith('大风在刮大雪在下'), ui.titles);

  console.log('== 经典：新建列表（弹窗） ==');
  await pj(`document.querySelector('#pl-tree .pl-tree-add').click()`);
  await sleep(300);
  let modal = await pj(`({ open: !!document.querySelector('.list-modal'), focus: document.activeElement && document.activeElement.className, title: (document.querySelector('.lm-title') || {}).textContent || '' })`);
  ok('点「＋ 新建列表」弹出命名框并聚焦输入框', modal.open && modal.focus === 'lm-input' && modal.title === '新建列表', modal);
  pw.webContents.insertText('跑步');
  await sleep(150);
  await pj(`document.querySelector('.list-modal .lm-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  await sleep(400);
  st = await list();
  ui = await pj(`({ modal: !!document.querySelector('.list-modal'), tree: [...document.querySelectorAll('#pl-tree .pl-tree-item')].map((x) => ({ id: x.dataset.list, name: x.querySelector('.pl-tree-name').textContent, active: x.classList.contains('active') })), empty: (document.querySelector('#playlist .lyric-empty') || {}).textContent || '', status: document.getElementById('pl-status').textContent })`);
  const runId = (st.lists.find((l) => l.name === '跑步') || {}).id;
  ok('新建列表「跑步」并自动切过去（空态提示带列表名）', !!runId && st.activeList === runId && st.lists.length === 3 && !ui.modal && ui.tree[2].name === '跑步' && ui.tree[2].active && /「跑步」还是空的/.test(ui.empty), ui);

  console.log('== 经典：重命名列表（双击树项） ==');
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="${runId}"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await sleep(300);
  modal = await pj(`({ open: !!document.querySelector('.list-modal'), title: (document.querySelector('.lm-title') || {}).textContent || '', val: (document.querySelector('.lm-input') || {}).value || '' })`);
  ok('双击树项弹出重命名框并带原名', modal.open && modal.title === '重命名列表' && modal.val === '跑步', modal);
  await pj(`(() => { const i = document.querySelector('.lm-input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  pw.webContents.insertText('夜跑歌单');
  await sleep(150);
  await pj(`document.querySelector('.list-modal .lm-ok').click()`);
  await sleep(400);
  st = await list();
  ui = await pj(`({ names: [...document.querySelectorAll('#pl-tree .pl-tree-name')].map((x) => x.textContent) })`);
  ok('重命名生效：树中显示「夜跑歌单」，活动列表不变', st.lists.find((l) => l.id === runId).name === '夜跑歌单' && st.activeList === runId && ui.names.includes('夜跑歌单') && !ui.names.includes('跑步'), ui.names);

  console.log('== 经典：歌曲右键 → 添加到列表 ==');
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="default"]').click()`);
  await sleep(350);
  await rightClickRow('#playlist', 3);
  mi = await menuItems();
  ok('默认列表里右键：可添加到「夜跑歌单」，不列自己与收藏', mi.includes('播放') && mi.some((x) => x.startsWith('夜跑歌单')) && !mi.includes('默认') && !mi.some((x) => x.startsWith('♥ 收藏')), mi);
  clicked = await clickMenu('夜跑歌单');
  await sleep(350);
  st = await list();
  ok('已添加到「夜跑歌单」：该列表 1 首', clicked && st.lists.find((l) => l.id === runId).count === 1, st.lists);
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="${runId}"]').click()`);
  await sleep(350);
  ui = await pj(`({ titles: [...document.querySelectorAll('#playlist .pl-item .pl-name')].map((x) => x.textContent.trim()) })`);
  ok('夜跑歌单里是 Hello - Adele', ui.titles.length === 1 && ui.titles[0] === 'Hello - Adele 04:55' || ui.titles[0].startsWith('Hello - Adele'), ui.titles);

  console.log('== 经典：列表管理菜单 + 保存列表（导出 m3u8） ==');
  await pj(`document.querySelector('.pl-toolbar button[data-pl="list"]').click()`);
  await sleep(280);
  mi = await menuItems();
  ok('工具条「列表」菜单含各列表与 新建/重命名/保存/清空/删除', mi.some((x) => x.includes('♥ 收藏 (1)')) && mi.some((x) => x.includes('默认 (5)')) && mi.some((x) => x.includes('夜跑歌单 (1)'))
    && mi.includes('新建列表…') && mi.includes('重命名当前列表…') && mi.some((x) => x.startsWith('保存当前列表…')) && mi.includes('清空当前列表') && mi.includes('删除当前列表'), mi);
  clicked = await clickMenu('保存当前列表…');
  await sleep(500);
  const exported = fs.existsSync(process.env.TT_EXPORT_TO) ? fs.readFileSync(process.env.TT_EXPORT_TO, 'utf8') : '';
  ok('导出 m3u8：含 EXTM3U/PLAYLIST/EXTINF 与歌曲绝对路径', clicked && /^#EXTM3U\n#PLAYLIST:夜跑歌单\n/.test(exported) && /#EXTINF:295,Adele - Hello\n/.test(exported) && exported.includes(playlist[3].path), exported.split('\n').slice(0, 7));

  console.log('== 经典：播放归属与切歌不串列表 ==');
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="default"]').click()`);
  await sleep(350);
  await pj(`(() => { const it = document.querySelector('#playlist .pl-item[data-i="1"]'); it.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); })()`);
  await sleep(1100);
  st = await list();
  ui = await pj(`({ active: document.querySelector('#playlist .pl-item.active') ? +document.querySelector('#playlist .pl-item.active').dataset.i : -1 })`);
  ok('默认列表双击第 2 首播放：playingList=default, current=1, 高亮第 2 行', st.playingList === 'default' && st.current === 1 && ui.active === 1 && st.song && st.song.title === '稻香', { st: { p: st.playingList, c: st.current, song: st.song }, active: ui.active });
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="fav"]').click()`);
  await sleep(350);
  st = await list();
  ok('切到收藏：不显示当前高亮(current=-1)，正在放的歌仍是稻香', st.activeList === 'fav' && st.current === -1 && st.playingList === 'default' && st.song && st.song.title === '稻香', { c: st.current, song: st.song });
  await pj(`window.tt.emitCmd({ type: 'next' })`);
  await sleep(1100);
  st = await list();
  ok('在收藏页按下一首：只在播放归属的默认列表里切到第 3 首（大风在刮大雪在下）', st.activeList === 'fav' && st.playingList === 'default' && st.current === -1 && st.song && st.song.title === '大风在刮大雪在下', st.song);
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="default"]').click()`);
  await sleep(350);
  st = await list();
  ui = await pj(`({ active: document.querySelector('#playlist .pl-item.active') ? +document.querySelector('#playlist .pl-item.active').dataset.i : -1 })`);
  ok('切回默认：高亮回到正在播放的第 3 行', st.current === 2 && ui.active === 2, { c: st.current, active: ui.active });

  console.log('== 经典：存档落盘（lists / activeList / 收藏） ==');
  await sleep(400);
  let saved = readState();
  ok('player-state.json 写入 lists（收藏1/默认5/夜跑歌单1）与 activeList=default', Array.isArray(saved.lists) && saved.lists.length === 3 && saved.lists[0].id === 'fav' && saved.lists[0].items.length === 1 && saved.lists[1].items.length === 5 && saved.lists[2].name === '夜跑歌单' && saved.lists[2].items.length === 1 && saved.activeList === 'default', { active: saved.activeList, lists: saved.lists.map((l) => [l.id, l.name, l.items.length]) });

  console.log('== 经典：删除列表（确认弹窗） ==');
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="${runId}"]').click()`);
  await sleep(350);
  await pj(`document.querySelector('.pl-toolbar button[data-pl="list"]').click()`);
  await sleep(260);
  await clickMenu('删除当前列表');
  await sleep(250);
  modal = await pj(`({ open: !!document.querySelector('.list-modal'), msg: (document.querySelector('.lm-msg') || {}).textContent || '', okTxt: (document.querySelector('.lm-ok') || {}).textContent || '' })`);
  ok('删除列表先弹确认框（说明不会删磁盘文件）', modal.open && /夜跑歌单/.test(modal.msg) && modal.okTxt === '删除', modal);
  await pj(`document.querySelector('.list-modal .lm-ok').click()`);
  await sleep(400);
  st = await list();
  ui = await pj(`({ tree: [...document.querySelectorAll('#pl-tree .pl-tree-name')].map((x) => x.textContent), items: document.querySelectorAll('#playlist .pl-item').length, empty: (document.querySelector('#playlist .lyric-empty') || {}).textContent || '' })`);
  ok('删除后列表回到 收藏/默认，自动切到默认（空列表 5 首恢复）', st.lists.length === 2 && st.activeList === 'default' && ui.tree.join(',') === '收藏,默认' && ui.items === 5, { lists: st.lists.map((l) => l.name), active: st.activeList, ui });
  await sleep(350);
  saved = readState();
  ok('删除后存档同步（只剩 收藏/默认）', saved.lists.length === 2 && saved.lists[0].id === 'fav' && saved.lists[1].id === 'default', saved.lists.map((l) => l.name));

  console.log('== 经典：清空当前列表 ==');
  // 在收藏里放一首（默认第 4 首）再清空
  await rightClickRow('#playlist', 3);
  await clickMenu('添加到收藏');
  await sleep(300);
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="fav"]').click()`);
  await sleep(300);
  await pj(`document.querySelector('.pl-toolbar button[data-pl="list"]').click()`);
  await sleep(240);
  await clickMenu('清空当前列表');
  await sleep(220);
  await pj(`document.querySelector('.list-modal .lm-ok').click()`);
  await sleep(400);
  st = await list();
  ok('清空收藏：收藏 0 首，默认仍 5 首', st.activeList === 'fav' && st.lists[0].count === 0 && st.lists[1].count === 5, st.lists);
  // 补回一首收藏，供皮肤模式验证
  await pj(`document.querySelector('#pl-tree .pl-tree-item[data-list="default"]').click()`);
  await sleep(320);
  await rightClickRow('#playlist', 4);
  await clickMenu('添加到收藏');
  await sleep(320);

  console.log('== 皮肤模式：列表条 / 工具条入口 / 右键收藏 ==');
  const skins = await mj('window.tt.skinList()');
  const f1 = skins.find((s) => /F1/.test(s.name)) || skins[0];
  await mj(`window.tt.dialogOpen('skin', '__classic__')`);
  await sleep(700);
  const dw = find('win=dialog');
  await dw.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(f1.id)})`);
  await sleep(3000);
  ui = await pj(`({ skn: document.documentElement.classList.contains('skn-mode'), barHidden: document.getElementById('skn-listbar').classList.contains('hidden'), bar: document.getElementById('skn-listbar').textContent.replace(/\\s+/g, ' ').trim(), slot: window.__TTSKN__().slot, barRect: (() => { const b = document.getElementById('skn-listbar').getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; })(), items: [...document.querySelectorAll('#skn-list .pl-name')].map((x) => x.textContent.trim()), fav: document.querySelectorAll('#skn-list .pl-fav').length })`);
  ok('F1 皮肤：顶部列表条显示「默认 5 首」且列表槽被下移让位', ui.skn && !ui.barHidden && /默认/.test(ui.bar) && /5 首/.test(ui.bar) && ui.barRect.y + ui.barRect.h <= ui.slot.y && ui.items.length === 5 && ui.fav === 1, { bar: ui.bar, barRect: ui.barRect, slot: ui.slot, items: ui.items.length });
  // 点列表条 → 列表管理菜单 → 切到收藏
  await pj(`document.getElementById('skn-listbar').click()`);
  await sleep(300);
  mi = await menuItems();
  ok('皮肤模式点列表条弹出列表管理菜单', mi.some((x) => x.includes('♥ 收藏 (1)')) && mi.some((x) => x.includes('默认 (5)')) && mi.includes('新建列表…'), mi);
  clicked = await clickMenu('♥ 收藏');
  await sleep(450);
  ui = await pj(`({ bar: document.getElementById('skn-listbar').textContent.replace(/\\s+/g, ' ').trim(), items: [...document.querySelectorAll('#skn-list .pl-name')].map((x) => x.textContent.trim()), fav: document.querySelectorAll('#skn-list .pl-fav').length })`);
  ok('切到收藏：列表条变「收藏 1 首」，列表显示光年之外', clicked && /收藏/.test(ui.bar) && /1 首/.test(ui.bar) && ui.items.length === 1 && ui.items[0].startsWith('光年之外') && ui.fav === 1, ui);
  // 皮肤列表里右键
  await rightClickRow('#skn-list', 0);
  mi = await menuItems();
  ok('皮肤列表右键菜单：从收藏中移除 + 可添加到默认列表', mi.includes('播放') && mi.some((x) => x.startsWith('从收藏中移除')) && mi.includes('默认') && mi.some((x) => x.startsWith('从当前列表删除')), mi);
  await closeMenu();
  // 皮肤工具条第 3 格「列表管理」
  clicked = await pj(`(() => { const h = document.querySelector('.skn-hit[title="列表管理"]'); if (!h) return false; h.click(); return true; })()`);
  await sleep(300);
  mi = await menuItems();
  ok('皮肤工具条「列表管理」格打开同一套列表菜单（收藏为内置：可保存/清空，不可改名/删除）', clicked && mi.includes('新建列表…') && mi.some((x) => x.startsWith('保存当前列表…')) && mi.includes('清空当前列表') && !mi.some((x) => x.startsWith('重命名当前列表')) && !mi.includes('删除当前列表'), mi);
  await closeMenu();
  // 皮肤弹窗新建列表
  await pj(`document.getElementById('skn-listbar').click()`);
  await sleep(260);
  await clickMenu('新建列表…');
  await sleep(250);
  modal = await pj(`({ open: !!document.querySelector('.list-modal'), focus: document.activeElement && document.activeElement.className })`);
  ok('皮肤模式新建列表弹窗可见并聚焦输入', modal.open && modal.focus === 'lm-input', modal);
  if (modal.open) {
    pw.webContents.insertText('通勤');
    await sleep(150);
    await pj(`document.querySelector('.list-modal .lm-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await sleep(450);
  }
  st = await list();
  ui = await pj(`({ bar: document.getElementById('skn-listbar').textContent.replace(/\\s+/g, ' ').trim(), empty: (document.querySelector('#skn-list .lyric-empty') || {}).textContent || '' })`);
  ok('皮肤模式新建「通勤」并切过去（列表条/空态同步）', st.activeList === (st.lists.find((l) => l.name === '通勤') || {}).id && /通勤/.test(ui.bar) && /0 首/.test(ui.bar) && /通勤/.test(ui.empty), { lists: st.lists.map((l) => l.name), bar: ui.bar, empty: ui.empty });
  // 切回经典：皮肤新列表也出现在经典树里
  await mj(`window.tt.dialogOpen('skin', ${JSON.stringify(f1.id)})`);
  await sleep(700);
  const dw2 = find('win=dialog');
  await dw2.webContents.executeJavaScript(`window.tt.dialogPick('__classic__')`);
  await sleep(2800);
  ui = await pj(`({ skn: document.documentElement.classList.contains('skn-mode'), barHidden: document.getElementById('skn-listbar').classList.contains('hidden'), tree: [...document.querySelectorAll('#pl-tree .pl-tree-name')].map((x) => x.textContent), active: (document.querySelector('#pl-tree .pl-tree-item.active .pl-tree-name') || {}).textContent || '' })`);
  ok('切回经典：列表条隐藏，树里含 收藏/默认/通勤 且通勤高亮', !ui.skn && ui.barHidden && ui.tree.join(',') === '收藏,默认,通勤' && ui.active === '通勤', ui);

  await sleep(400);
  saved = readState();
  ok('最终存档含新建的「通勤」列表', saved.lists.some((l) => l.name === '通勤') && saved.activeList === (saved.lists.find((l) => l.name === '通勤') || {}).id, { active: saved.activeList, lists: saved.lists.map((l) => [l.name, l.items.length]) });

  console.log(`RESULT pass=${pass} fail=${fail}`);
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
