process.stdout.on('error', () => {});
/* 验证自绘文件选择窗：出现耗时、目录浏览、结果回传、复用与不阻塞主循环 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/ttplayer-filepicker-probe';
const MUSIC = '/tmp/ttplayer-filepicker-music';
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(MUSIC, { recursive: true, force: true }); fs.mkdirSync(path.join(MUSIC, '子目录'), { recursive: true });
fs.writeFileSync(path.join(MUSIC, 'a.mp3'), 'x'); fs.writeFileSync(path.join(MUSIC, 'b.flac'), 'x');
fs.writeFileSync(path.join(MUSIC, 'note.txt'), 'x'); fs.writeFileSync(path.join(MUSIC, '子目录', 'c.wav'), 'x');
process.env.TTPLAYER_USERDATA = OUT; app.setPath('userData', OUT);
const origGetPath = app.getPath.bind(app);
app.getPath = (n) => (n === 'music' ? MUSIC : origGetPath(n));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox'); app.commandLine.appendSwitch('mute-audio');

let last = Date.now(), maxLag = 0;
setInterval(() => { const d = Date.now() - last; last = Date.now(); if (d > maxLag) maxLag = d; }, 20);
const resetLag = () => { last = Date.now(); maxLag = 0; };
require(path.join(__dirname, '..', '..', 'main.js'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const find = kw => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.webContents.getURL().includes(kw));
let fails = 0;
const ok = (n, c, extra) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n, extra !== undefined ? JSON.stringify(extra).slice(0, 220) : ''); };
const waitVisible = async () => {
  for (let i = 0; i < 100; i++) { const w = find('win=dialog'); if (w && w.isVisible()) return w; await sleep(15); }
  return null;
};

app.whenReady().then(async () => {
  await sleep(3200);
  const mw = find('win=main');
  ok('主窗存在', !!mw);

  // 第一次：从调用到面板可见
  resetLag();
  const t0 = Date.now();
  let res1 = null;
  mw.webContents.executeJavaScript('window.tt.openAudio()').then(r => { res1 = r; });
  const dw = await waitVisible();
  const tShow = Date.now() - t0;
  ok('文件窗可见', !!dw);
  ok('首次出现 < 400ms', tShow < 400, tShow + 'ms');
  ok('未冻结主进程', maxLag < 400, 'maxLag=' + maxLag + 'ms');
  console.log('FIRST_SHOW_MS', tShow, '| maxLag', maxLag);
  if (!dw) { app.exit(2); return; }
  await sleep(250);
  const info = await dw.webContents.executeJavaScript(`(() => ({
    kind: document.documentElement.getAttribute('data-kind'),
    title: document.getElementById('file-title').textContent,
    path: document.getElementById('file-path').textContent,
    items: [...document.querySelectorAll('#file-list .file-item')].map(el => el.querySelector('.fi-name').textContent),
    roots: [...document.querySelectorAll('#file-roots button')].map(b => b.textContent),
  }))()`);
  console.log('WINDOW', JSON.stringify(info));
  ok('kind=file', info.kind === 'file');
  ok('显示音频与目录、过滤 txt', info.items.includes('a.mp3') && info.items.includes('b.flac') && info.items.includes('子目录') && !info.items.includes('note.txt'), info.items);
  ok('常用位置已列', info.roots.length >= 3, info.roots);

  // 单击音频 + 打开 → 结果回传
  await dw.webContents.executeJavaScript(`(() => {
    const el = [...document.querySelectorAll('#file-list .file-item')].find(x => x.querySelector('.fi-name').textContent === 'a.mp3');
    el.click(); document.getElementById('file-ok').click();
  })()`);
  for (let i = 0; i < 60 && res1 === null; i++) await sleep(20);
  ok('选文件结果回传', Array.isArray(res1) && res1.length === 1 && res1[0].endsWith('a.mp3'), res1);


  // Ctrl 多选
  let resM = null;
  mw.webContents.executeJavaScript('window.tt.openAudio()').then(r => { resM = r; });
  await waitVisible(); await sleep(160);
  await dw.webContents.executeJavaScript(`(() => {
    const its = [...document.querySelectorAll('#file-list .file-item')];
    const a = its.find(x => x.querySelector('.fi-name').textContent === 'a.mp3');
    const b = its.find(x => x.querySelector('.fi-name').textContent === 'b.flac');
    a.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    b.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    document.getElementById('file-ok').click();
  })()`);
  for (let i = 0; i < 60 && resM === null; i++) await sleep(20);
  ok('Ctrl 多选回传两首', Array.isArray(resM) && resM.length === 2, resM);

  // 第二次：复用窗口纯 show
  resetLag();
  const t1 = Date.now();
  let res2 = null;
  mw.webContents.executeJavaScript('window.tt.openAudio()').then(r => { res2 = r; });
  const dw2 = await waitVisible();
  const t2 = Date.now() - t1;
  console.log('REUSE_SHOW_MS', t2, '| maxLag', maxLag);
  ok('复用同一窗口', dw2 === dw);
  ok('二次出现 < 200ms', t2 < 200, t2 + 'ms');
  ok('复用未冻结主进程', maxLag < 300, maxLag + 'ms');
  // 取消（空结果）
  await dw.webContents.executeJavaScript(`document.getElementById('file-cancel').click()`);
  for (let i = 0; i < 60 && res2 === null; i++) await sleep(20);
  ok('取消返回空数组', Array.isArray(res2) && res2.length === 0, res2);

  // 文件夹模式：file:init 应重置标题/按钮
  const t3 = Date.now();
  let res3 = null;
  mw.webContents.executeJavaScript('window.tt.openFolder()').then(r => { res3 = r; });
  const dw3 = await waitVisible();
  console.log('FOLDER_SHOW_MS', Date.now() - t3);
  await sleep(180);
  const fi = await dw3.webContents.executeJavaScript(`(() => ({
    title: document.getElementById('file-title').textContent,
    folderBtn: !document.getElementById('file-folder').classList.contains('hidden'),
    okText: document.getElementById('file-ok').textContent,
  }))()`);
  console.log('FOLDER_MODE', JSON.stringify(fi));
  ok('文件夹模式 UI 正确', fi.title.includes('文件夹') && fi.folderBtn, fi);
  await dw3.webContents.executeJavaScript(`document.getElementById('file-folder').click()`);
  for (let i = 0; i < 60 && res3 === null; i++) await sleep(20);
  ok('选文件夹结果回传', Array.isArray(res3) && res3.length === 1 && res3[0] === MUSIC, res3);

  // 进入子目录 & 上层
  let res4 = null;
  mw.webContents.executeJavaScript('window.tt.openAudio()').then(r => { res4 = r; });
  await waitVisible(); await sleep(160);
  await dw.webContents.executeJavaScript(`(() => {
    const el = [...document.querySelectorAll('#file-list .file-item')].find(x => x.querySelector('.fi-name').textContent === '子目录');
    el.click();
  })()`);
  await sleep(220);
  const sub = await dw.webContents.executeJavaScript(`document.getElementById('file-path').textContent`);
  ok('可进入子目录', sub.endsWith('子目录'), sub);
  await dw.webContents.executeJavaScript(`document.getElementById('file-up').click()`);
  await sleep(220);
  const back = await dw.webContents.executeJavaScript(`document.getElementById('file-path').textContent`);
  ok('可返回上层', back === MUSIC, back);
  // Esc 关闭 → 兜底 resolve
  await dw.webContents.executeJavaScript(`document.getElementById('file-close').click()`);
  for (let i = 0; i < 60 && res4 === null; i++) await sleep(20);
  ok('直接关闭也能收尾', Array.isArray(res4) && res4.length === 0, res4);

  // 其它对话框仍正常
  await mw.webContents.executeJavaScript(`window.tt.dialogOpen('about')`);
  await sleep(600);
  const about = await dw.webContents.executeJavaScript(`(() => ({
    kind: document.documentElement.getAttribute('data-kind'),
    version: (document.getElementById('about-version') || {}).textContent || '',
  }))()`);
  console.log('ABOUT', JSON.stringify(about));
  ok('关于窗未回归', about.kind === 'about' && about.version.includes('1.0'), about);


  // 皮肤窗回归（dialog:open 参数扩展不应影响原有 kind）
  await mw.webContents.executeJavaScript(`window.tt.dialogOpen('skin')`);
  await sleep(650);
  const sk = await dw.webContents.executeJavaScript(`(() => ({
    kind: document.documentElement.getAttribute('data-kind'),
    box: [...document.querySelectorAll('.modal')].filter(x => !x.classList.contains('hidden')).map(x => x.id),
  }))()`);
  console.log('SKIN', JSON.stringify(sk));
  ok('皮肤窗未回归', sk.kind === 'skin' && sk.box.includes('skin-dialog'), sk);

  console.log('RESULT', fails === 0 ? 'ALL PASS' : fails + ' FAILED');
  app.exit(fails ? 2 : 0);
}).catch(e => { console.log('FATAL', e && e.stack); app.exit(3); });
