process.stdout.on('error', () => {});
/* 歌词加载回归测试：编码 / 脏时间轴 / 文件名差异 / 大写扩展名 / 找不到 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/lrctest';
const UD = path.join(OUT, '_ud');
fs.rmSync(UD, { recursive: true, force: true });
fs.mkdirSync(UD, { recursive: true });
process.env.TTPLAYER_USERDATA = UD;
app.setPath('userData', UD);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

require('../../main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CASES = [
  ['标准 - 歌手', 'UTF-8 + offset:+200', 3],
  ['GBK歌 - 甲', 'GBK 编码', 3],
  ['坏时间轴', '[NaN:NaN.NaN] + 纯文本行（作词/作曲行已过滤）', 3],
  ['带括号 (Live)', '空格/括号差异', 2],
  ['大写扩展名', '.LRC 大写扩展名', 2],
  ['老格式', '[00:01:23] 百分秒 + 三位毫秒', 2],
  ['没有歌词的歌', '同目录无 lrc', 0],
];

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) {
    w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=main'));
    if (w) break;
    await sleep(300);
  }
  if (!w) { console.log('[TEST] main window not found'); app.exit(1); return; }
  await sleep(600);
  const js = (c) => w.webContents.executeJavaScript(c);

  await js(`window.tt.panel('lyric', true); 1`);
  await sleep(900);
  const lw = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=lyric'));
  const ljs = (c) => (lw ? lw.webContents.executeJavaScript(c) : Promise.resolve(-1));

  let pass = 0;
  for (let i = 0; i < CASES.length; i++) {
    const [name, desc, want] = CASES[i];
    const f = path.join(OUT, name + '.wav');
    await js(`window.TTActions.addFiles([${JSON.stringify(f)}]); 1`);
    await sleep(150);
    await js(`window.TTActions.playAt(${i}); 1`);
    await sleep(700);
    const r = await js(`window.__TTLRC__()`);
    const lyrCount = await ljs(`document.querySelectorAll('#lyric-view .lyric-line').length`);
    const ok = r.count === want;
    if (ok) pass++;
    console.log(`[TEST] ${ok ? 'PASS' : 'FAIL'} ${desc} → 行数 ${r.count}/${want} 静态:${r.static} 命中:${r.file || '(无)'} 歌词窗行:${lyrCount} 首行:${r.first ? JSON.stringify(r.first.text) : '-'}`);
  }
  console.log(`[TEST] 合计 ${pass}/${CASES.length} 通过`);
  app.exit(pass === CASES.length ? 0 : 2);
});
