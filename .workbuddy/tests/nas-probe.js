process.stdout.on('error', () => {});
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/nas-probe-userdata';
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

const HOST = process.env.NAS_HOST || '10.0.0.200';
const SHARE = process.env.NAS_SHARE || '音乐';
const USER = process.env.NAS_USER || '';
const PASS = process.env.NAS_PASS || '';
let pass = 0, fail = 0;
const ok = (n, c, extra) => { if (c) { pass++; console.log('PASS', n); } else { fail++; console.log('FAIL', n, extra !== undefined ? JSON.stringify(extra).slice(0,200) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));

require(path.join(__dirname, '..', '..', 'main.js'));

app.whenReady().then(async () => {
  await sleep(2400);
  // 1) 直接通过 IPC 测 nas:connect（等价于对话框点连接）
  const na = require(path.join(__dirname, '..', '..', 'nas-module.js'));
  const { ipcRenderer } = require('electron'); // renderer 侧不可用，改从主窗调用 preload API

  const mw = find('win=main');
  ok('主窗存在', !!mw);
  // 通过主窗执行 preload 暴露的 nasConnect
  const r = await mw.webContents.executeJavaScript(`window.tt.nasConnect(${JSON.stringify({host:HOST,share:SHARE,user:USER,password:PASS,remember:false})})`);
  console.log('CONNECT_RESULT', JSON.stringify({ok:r.ok, error:r.error, count:r.count, reused:r.reused}));
  ok('NAS 连接成功', !!r.ok, r.error);
  if (!r.ok) { console.log('RESULT', pass, fail); app.exit(fail ? 2 : 0); return; }
  ok('扫描到音频文件', Array.isArray(r.list) && r.list.length > 0, r.list && r.list.length);
  ok('文件数为合理值(>100)', r.list.length > 100, r.list.length);
  const sample = r.list[0];
  ok('文件路径在临时只读挂载点下', sample && sample.path.includes('/ttplayer-nas/'), sample && sample.path);

  // 2) 验证挂载为只读（ro）
  const mountOut = require('child_process').execSync('/sbin/mount', { encoding: 'utf8' });
  const mountLine = mountOut.split('\n').find((l) => sample && l.includes(sample.path.split('/ttplayer-nas/')[0] + '/ttplayer-nas/'));
  const mpLine = mountOut.split('\n').find((l) => l.includes('ttplayer-nas') && l.includes('smbfs'));
  ok('挂载点为 smbfs 且带只读', !!mpLine && /\(smbfs/.test(mpLine) && /read.only|\bro\b/.test(mpLine), mpLine && mpLine.slice(0,160));

  // 3) 验证扫描过程没有写入 NAS：挂载点里没有新建任何标记文件由我们创建（只读挂载本身无法写）
  //    尝试在挂载点写文件应当失败
  let writeBlocked = false;
  try { fs.writeFileSync(path.join(path.dirname(sample.path), '__tt_write_test__.tmp'), 'x'); }
  catch (e) { writeBlocked = true; try { fs.unlinkSync(path.join(path.dirname(sample.path), '__tt_write_test__.tmp')); } catch (_e2) {} }
  ok('挂载点不可写（只读保障）', writeBlocked);

  // 4) 状态查询
  const st = await mw.webContents.executeJavaScript('window.tt.nasStatus()');
  ok('nas:status 报告已连接', st.connected === true, st);

  // 5) 断开
  const dis = await mw.webContents.executeJavaScript('window.tt.nasDisconnect()');
  ok('断开成功', dis.ok === true, dis);
  const st2 = await mw.webContents.executeJavaScript('window.tt.nasStatus()');
  ok('断开后状态为未连接', st2.connected === false, st2);

  console.log('RESULT', pass, fail);
  app.exit(fail ? 2 : 0);
}).catch((e) => { console.log('FATAL', e && e.stack); app.exit(3); });
