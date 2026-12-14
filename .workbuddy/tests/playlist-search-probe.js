process.stdout.on('error', () => {});
// 验证：经典皮肤 / 皮肤模式下的播放列表搜索（真实输入、过滤、高亮、上下跳转、清空、Ctrl+F、主窗唤起）
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/plsearch';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

const SONGS = [
  ['晴天', '周杰伦', '04:29'],
  ['稻香', '周杰伦', '03:43'],
  ['大风在刮大雪在下', '六小乐', '03:31'],
  ['Hello', 'Adele', '04:55'],
  ['Someone Like You', 'Adele', '04:45'],
  ['夜曲', '周杰伦', '03:46'],
  ['七里香', '周杰伦', '04:59'],
  ['告白气球', '周杰伦', '03:35'],
  ['光年之外', 'G.E.M. 邓紫棋', '04:02'],
  ['泡沫', 'G.E.M. 邓紫棋', '04:18'],
];
const audioDir = path.join(OUT, 'audio');
fs.mkdirSync(audioDir, { recursive: true });
const playlist = SONGS.map(([title, artist, duration], i) => {
  const p = path.join(audioDir, `${String(i + 1).padStart(2, '0')} ${title}.mp3`);
  fs.writeFileSync(p, '');
  return { path: p, title, artist, duration, missing: false };
});
fs.writeFileSync(path.join(OUT, 'player-state.json'), JSON.stringify({
  playlist, current: -1, selected: -1, mode: 0, volume: 0.7, muted: false, position: 0,
}));

const ROOT = path.join(__dirname, '..', '..');
require(path.join(ROOT, 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  PASS', name, extra === undefined ? '' : JSON.stringify(extra)); } else { fail++; console.log('  FAIL', name, extra === undefined ? '' : JSON.stringify(extra)); } };

app.whenReady().then(async () => {
  await sleep(2600);
  const mw = find('win=main');
  const pw = find('win=playlist');
  const pj = (code) => pw.webContents.executeJavaScript(code);
  const mj = (code) => mw.webContents.executeJavaScript(code);

  console.log('== 经典皮肤 ==');
  let st = await pj(`({ items: document.querySelectorAll('#playlist .pl-item').length, status: document.getElementById('pl-status').textContent, barHidden: document.getElementById('pl-search').classList.contains('hidden') })`);
  ok('初始 10 首 / 无搜索条', st.items === 10 && st.barHidden, st);

  // 点经典工具条「查找」
  await pj(`document.querySelector('.pl-toolbar button[data-pl="find"]').click()`);
  await sleep(250);
  st = await pj(`({ barHidden: document.getElementById('pl-search').classList.contains('hidden'), focus: document.activeElement && document.activeElement.id, items: document.querySelectorAll('#playlist .pl-item').length })`);
  ok('点查找展开搜索条并聚焦输入框', !st.barHidden && st.focus === 'pl-search-input' && st.items === 10, st);

  // 真实键入「周杰伦」
  pw.webContents.insertText('周杰伦');
  await sleep(350);
  st = await pj(`({ items: [...document.querySelectorAll('#playlist .pl-item')].map(x => +x.dataset.i), cnt: document.getElementById('pl-search-cnt').textContent, hl: document.querySelectorAll('#playlist .pl-hl').length, status: document.getElementById('pl-status').textContent })`);
  ok('键入「周杰伦」过滤出 5 首且索引正确', JSON.stringify(st.items) === JSON.stringify([0, 1, 5, 6, 7]), st.items);
  ok('命中计数与高亮', st.cnt === '5 首' && st.hl === 5 && /匹配 5 首 \/ 共 10 首/.test(st.status), { cnt: st.cnt, hl: st.hl, status: st.status });

  // 回车跳到下一处（自动选中并滚动可见）
  await pj(`document.getElementById('pl-search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  await sleep(350);
  st = await pj(`({ sel: [...document.querySelectorAll('#playlist .pl-item.selected')].map(x => +x.dataset.i) })`);
  ok('Enter 选中第 1 个命中（原始索引 0）', JSON.stringify(st.sel) === JSON.stringify([0]), st.sel);
  await pj(`document.getElementById('pl-search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  await sleep(350);
  st = await pj(`({ sel: [...document.querySelectorAll('#playlist .pl-item.selected')].map(x => +x.dataset.i) })`);
  ok('再按 Enter 跳到下一个命中（原始索引 1）', JSON.stringify(st.sel) === JSON.stringify([1]), st.sel);
  await pj(`document.getElementById('pl-search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }))`);
  await sleep(350);
  st = await pj(`({ sel: [...document.querySelectorAll('#playlist .pl-item.selected')].map(x => +x.dataset.i) })`);
  ok('Shift+Enter 回到上一个命中（原始索引 0）', JSON.stringify(st.sel) === JSON.stringify([0]), st.sel);

  // 多关键词（空格分隔 = 同时包含）
  async function setQuery(q) {
    await pj(`(() => { const i = document.getElementById('pl-search-input'); i.focus(); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    if (q) pw.webContents.insertText(q);
    await sleep(300);
    return pj(`({ items: [...document.querySelectorAll('#playlist .pl-item')].map(x => +x.dataset.i), cnt: document.getElementById('pl-search-cnt').textContent, nohit: !!document.querySelector('#playlist .pl-nohit'), status: document.getElementById('pl-status').textContent })`);
  }
  st = await setQuery('六小乐 大雪');
  ok('多关键词「六小乐 大雪」只命中 1 首（索引 2）', JSON.stringify(st.items) === JSON.stringify([2]) && st.cnt === '1 首', st);
  st = await setQuery('adele');
  ok('英文大小写不敏感「adele」命中 2 首', JSON.stringify(st.items) === JSON.stringify([3, 4]), st.items);
  st = await setQuery('不存在的歌');
  ok('无匹配显示空态与无匹配计数', st.items.length === 0 && st.nohit && st.cnt === '无匹配', { cnt: st.cnt, nohit: st.nohit, status: st.status });

  // 双击命中的行仍按原始索引
  st = await setQuery('光年');
  await pj(`(() => { const it = document.querySelector('#playlist .pl-item'); it.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()`);
  await sleep(250);
  st = await pj(`({ sel: [...document.querySelectorAll('#playlist .pl-item.selected')].map(x => +x.dataset.i), txt: document.querySelector('#playlist .pl-item').textContent.trim().replace(/\\s+/g, ' ') })`);
  ok('过滤后点击行选中原始索引 8', JSON.stringify(st.sel) === JSON.stringify([8]), st);

  // Esc 关闭并清空
  await pj(`document.getElementById('pl-search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);
  st = await pj(`({ barHidden: document.getElementById('pl-search').classList.contains('hidden'), items: document.querySelectorAll('#playlist .pl-item').length, val: document.getElementById('pl-search-input').value, status: document.getElementById('pl-status').textContent })`);
  ok('Esc 关闭搜索并恢复完整列表', st.barHidden && st.items === 10 && st.val === '' && /共 10 首/.test(st.status), st);

  // Ctrl+F 快捷键展开
  await pj(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }))`);
  await sleep(250);
  st = await pj(`({ barHidden: document.getElementById('pl-search').classList.contains('hidden'), focus: document.activeElement && document.activeElement.id })`);
  ok('Ctrl+F 展开搜索条并聚焦', !st.barHidden && st.focus === 'pl-search-input', st);
  await pj(`document.getElementById('pl-search-close').click()`);
  await sleep(200);

  // 主窗唤起（先隐藏列表窗）
  await pj(`window.tt.panel('playlist', false)`);
  await sleep(400);
  const visBefore = pw.isVisible();
  await mj(`window.tt.panelSearch()`);
  await sleep(700);
  st = await pj(`({ barHidden: document.getElementById('pl-search').classList.contains('hidden'), focus: document.activeElement && document.activeElement.id })`);
  ok('主窗「查找歌曲」唤起列表窗并展开搜索', visBefore === false && pw.isVisible() && !st.barHidden, { visBefore, visAfter: pw.isVisible(), ...st });
  await pj(`document.getElementById('pl-search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(200);

  // 截图：经典搜索状态
  await pj(`document.querySelector('.pl-toolbar button[data-pl="find"]').click()`);
  await sleep(250);
  await pj(`(() => { const i = document.getElementById('pl-search-input'); i.focus(); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  pw.webContents.insertText('周杰伦');
  await sleep(350);
  await pj(`document.getElementById('pl-search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  await sleep(400);
  fs.writeFileSync('/tmp/plsearch/classic-search.png', (await pw.webContents.capturePage()).toPNG());
  await pj(`document.getElementById('pl-search-close').click()`);
  await sleep(250);

  console.log('== 皮肤模式 ==');
  const list = await mj('window.tt.skinList()');
  const f1 = list.find((s) => /F1/.test(s.name)) || list[0];
  await mj(`window.tt.dialogOpen('skin', '__classic__')`);
  await sleep(700);
  const dw = find('win=dialog');
  await dw.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(f1.id)})`);
  await sleep(3000);
  st = await pj(`({ skn: document.documentElement.classList.contains('skn-mode'), hits: document.querySelectorAll('.skn-hit').length, searchHidden: document.getElementById('skn-search').classList.contains('hidden'), slot: window.__TTSKN__().slot, items: document.querySelectorAll('#skn-list .pl-item').length })`);
  ok('切到 F1 皮肤：列表窗进皮肤模式', st.skn && st.searchHidden && st.items === 10, { skn: st.skn, hits: st.hits, slot: st.slot, items: st.items });
  const slotBefore = st.slot;

  // 点皮肤工具条第 5 格「查找」
  const clicked = await pw.webContents.executeJavaScript(`(() => { const h = document.querySelector('.skn-hit[title="查找"]'); if (!h) return false; h.click(); return true; })()`);
  await sleep(350);
  st = await pj(`({ searchHidden: document.getElementById('skn-search').classList.contains('hidden'), focus: document.activeElement && document.activeElement.id, slot: window.__TTSKN__().slot, bar: (() => { const b = document.getElementById('skn-search').getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; })(), win: { w: innerWidth, h: innerHeight } })`);
  ok('皮肤工具条「查找」展开皮肤搜索条', clicked && !st.searchHidden && st.focus === 'skn-search-input', st);
  ok('列表槽给搜索条让位（下移且高度变小）', st.bar.y === slotBefore.y && st.slot.y === slotBefore.y + st.bar.h && st.slot.h + st.bar.h === slotBefore.h, { slotBefore, bar: st.bar, slot: st.slot });

  pw.webContents.insertText('周杰伦');
  await sleep(400);
  st = await pj(`({ items: [...document.querySelectorAll('#skn-list .pl-item')].map(x => +x.dataset.i), cnt: document.getElementById('skn-search-cnt').textContent, hl: document.querySelectorAll('#skn-list .pl-hl').length })`);
  ok('皮肤搜索过滤 5 首 + 高亮 + 计数', JSON.stringify(st.items) === JSON.stringify([0, 1, 5, 6, 7]) && st.cnt === '5 首' && st.hl === 5, st);
  await pj(`document.getElementById('skn-search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  await sleep(450);
  st = await pj(`({ sel: [...document.querySelectorAll('#skn-list .pl-item.selected')].map(x => +x.dataset.i) })`);
  // 经典搜索时已选中索引 0，Enter 从当前选中往下一个命中跳 → 索引 1
  ok('皮肤模式 Enter 从当前选中跳到下一命中（索引 1）', JSON.stringify(st.sel) === JSON.stringify([1]), st.sel);
  fs.writeFileSync('/tmp/plsearch/skin-search.png', (await pw.webContents.capturePage()).toPNG());

  // 关闭搜索恢复原槽位
  await pj(`document.getElementById('skn-search-close').click()`);
  await sleep(350);
  st = await pj(`({ searchHidden: document.getElementById('skn-search').classList.contains('hidden'), slot: window.__TTSKN__().slot, items: document.querySelectorAll('#skn-list .pl-item').length })`);
  ok('关闭后恢复原列表槽与完整 10 首', st.searchHidden && st.slot.y === slotBefore.y && st.slot.h === slotBefore.h && st.items === 10, { slot: st.slot, items: st.items });

  // 切回经典：皮肤搜索条不应残留，经典列表恢复
  await mj(`window.tt.dialogOpen('skin', ${JSON.stringify(f1.id)})`);
  await sleep(700);
  const dw2 = find('win=dialog');
  await dw2.webContents.executeJavaScript(`window.tt.dialogPick('__classic__')`);
  await sleep(2600);
  st = await pj(`({ skn: document.documentElement.classList.contains('skn-mode'), searchHidden: document.getElementById('skn-search').classList.contains('hidden'), plBarHidden: document.getElementById('pl-search').classList.contains('hidden'), items: document.querySelectorAll('#playlist .pl-item').length })`);
  ok('切回经典后列表窗恢复经典且无残留搜索条', !st.skn && st.searchHidden && st.plBarHidden && st.items === 10, st);

  console.log(`RESULT pass=${pass} fail=${fail}`);
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(2); });
